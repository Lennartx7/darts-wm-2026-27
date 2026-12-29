#!/usr/bin/env python3
# Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
"""Fetch the WM bracket from Darts1 and write site/data/results.json.

If Darts1 cannot be read safely, the draw on the English Wikipedia article
(official MediaWiki API) is used instead. Only the standard library is used. The script never writes a partial or
inconsistent feed: on any error it exits non-zero and leaves the previous
file untouched.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
SOURCE_URL = "https://www.darts1.de/dart-wm/dart-wm-ergebnisse.php"
WIKI_URL = "https://en.wikipedia.org/wiki/2027_PDC_World_Darts_Championship"
WIKI_API = ("https://en.wikipedia.org/w/api.php?action=parse&page=2027_PDC_World_Darts_Championship"
            "&prop=wikitext&redirects=1&format=json&formatversion=2")
WIKI_RAW = "https://en.wikipedia.org/w/index.php?title=2027_PDC_World_Darts_Championship&action=raw"
USER_AGENT = "DartsWMResults/2.0 (+https://github.com/Lennartx7/darts-wm-2026-27)"
SCHEDULE = ROOT / "site" / "data" / "schedule.json"
OUTPUT = ROOT / "site" / "data" / "results.json"
SLOTS_PER_ROUND = (128, 64, 32, 16, 8, 4, 2)


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("\xa0", " ")).strip()


def fold(value: str) -> str:
    # ł, ø and đ do not decompose, so "Białecki" would never meet "Bialecki".
    value = unicodedata.normalize("NFKD", str(value or "").translate(str.maketrans("łŁøØđĐ", "lLoOdD")))
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]", "", value.lower())


class TableParser(HTMLParser):
    """Collects every top-level <table> as a list of rows of cell texts."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[list[list[str]]] = []
        self.depth = 0
        self.table: list[list[str]] | None = None
        self.row: list[str] | None = None
        self.cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "table":
            if self.depth == 0:
                self.table = []
            self.depth += 1
        elif self.depth == 1 and tag == "tr":
            self.row = []
        elif self.depth == 1 and tag in ("td", "th"):
            self.cell = []
        elif self.cell is not None and tag in ("br", "p", "div"):
            self.cell.append(" ")

    def handle_data(self, data: str) -> None:
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag in ("td", "th") and self.cell is not None:
            if self.row is not None:
                self.row.append(clean_text("".join(self.cell)))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if self.table is not None and self.depth == 1:
                self.table.append(self.row)
            self.row = None
        elif tag == "table" and self.depth:
            self.depth -= 1
            if self.depth == 0 and self.table is not None:
                self.tables.append(self.table)
                self.table = None


def parse_score(value: str) -> int | None:
    match = re.fullmatch(r"\d{1,2}", value)
    return int(match.group()) if match else None


def column_slots(rows: list[list[str]], column: int) -> list[tuple[int, str]]:
    """Return (score, name) for every row that has a score in the given column pair."""
    slots = []
    for cells in rows:
        if len(cells) <= column:
            continue
        score = parse_score(cells[column])
        if score is None:
            continue
        name = cells[column + 1] if len(cells) > column + 1 else ""
        slots.append((score, name))
    return slots


def find_table(tables: list[list[list[str]]], header: str) -> list[list[str]]:
    for table in tables:
        if table and any(header in cell for cell in table[0]):
            return table
    raise ValueError(f"Darts1 table with header '{header}' not found.")


def extract_bracket(document: str) -> list[list[tuple[int, str]]]:
    """Return the seven bracket rounds as slot lists, in bracket order."""
    parser = TableParser()
    parser.feed(document)
    upper = find_table(parser.tables, "1. Runde")
    lower = find_table(parser.tables, "Viertelfinal")
    rounds = [column_slots(upper, column) for column in (0, 2, 4, 6)]
    rounds += [column_slots(lower, column) for column in (2, 4, 6)]
    for index, (slots, expected) in enumerate(zip(rounds, SLOTS_PER_ROUND), start=1):
        if len(slots) != expected:
            raise ValueError(f"Round {index}: expected {expected} bracket slots, found {len(slots)}.")
    return rounds


def template_params(block: str) -> dict[str, str]:
    """Named parameters of the template that opens `block`, split at its own top-level pipes."""
    params, part, depth, i = [], [], 0, 0
    while i < len(block):
        pair = block[i:i + 2]
        if pair in ("{{", "[["):
            depth += 1
            part.append(pair)
            i += 2
            continue
        if pair in ("}}", "]]"):
            depth -= 1
            if depth == 0:
                break
            part.append(pair)
            i += 2
            continue
        if block[i] == "|" and depth == 1:
            params.append("".join(part))
            part = []
        else:
            part.append(block[i])
        i += 1
    params.append("".join(part))
    named = {}
    for param in params[1:]:
        key, sep, value = param.partition("=")
        if sep:
            named[key.strip()] = value.strip()
    return named


def wiki_name(value: str) -> str:
    """Player name from a cell like {{PDCFlag|Luke Littler|avg=}}, {{PDCFlag|txt=X|flag=POL}}
    or {{flagicon|IRL}} [[Brendan Dolan]]."""
    value = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", value)  # [[Target|Text]] -> Text
    flag = re.search(r"\{\{\s*PDCFlag\s*\|(.*?)\}\}", value, re.S)
    if flag:
        parts = flag.group(1).split("|")
        named = dict(p.split("=", 1) for p in parts if "=" in p)
        positional = [p for p in parts if "=" not in p]
        value = named.get("txt") or (positional[0] if positional else "")
    else:
        value = re.sub(r"\{\{[^{}]*\}\}", "", value)
    return clean_text(value.replace("\'\'\'", ""))


def bracket_slots(cells: dict[str, str], round_number: int, count: int) -> list[tuple[int, str]]:
    def cell(kind: str, index: int) -> str | None:
        return cells.get(f"RD{round_number}-{kind}{index:02d}", cells.get(f"RD{round_number}-{kind}{index}"))

    slots = []
    for index in range(1, count + 1):
        team = cell("team", index)
        if team is None:
            raise ValueError(f"Wikipedia bracket lacks RD{round_number}-team{index}.")
        score = re.match(r"\s*(?:'+)?(\d+)", cell("score", index) or "")
        slots.append((int(score.group(1)) if score else 0, wiki_name(team)))
    return slots


def extract_wikipedia_bracket(wikitext: str) -> list[list[tuple[int, str]]]:
    """Seven rounds from the article's draw: eight 16TeamBracket sections (rounds 1 to 4)
    in draw order, then the 8TeamBracket finals (quarter-finals to final)."""
    starts = [m.start() for m in re.finditer(r"\{\{\s*(?:#invoke:bracket\s*\|\s*)?(?:16|8)TeamBracket", wikitext)]
    blocks = [wikitext[a:b] for a, b in zip(starts, starts[1:] + [len(wikitext)])]
    sections = [b for b in blocks if "16TeamBracket" in b[:40]]
    finals = [b for b in blocks if "8TeamBracket" in b[:40] and "16TeamBracket" not in b[:40]]
    if len(sections) != 8 or len(finals) != 1:
        raise ValueError(f"Wikipedia draw: expected 8 16TeamBracket sections and 1 finals bracket, found {len(sections)} and {len(finals)}.")
    sections = [template_params(b) for b in sections]
    final = template_params(finals[0])
    rounds = [sum((bracket_slots(c, r, n) for c in sections), []) for r, n in ((1, 16), (2, 8), (3, 4), (4, 2))]
    rounds += [bracket_slots(final, r, n) for r, n in ((1, 8), (2, 4), (3, 2))]
    for index, (slots, expected) in enumerate(zip(rounds, SLOTS_PER_ROUND), start=1):
        if len(slots) != expected:
            raise ValueError(f"Round {index}: expected {expected} bracket slots, found {len(slots)}.")
    return rounds


MONTHS = {m: i for i, m in enumerate(("January", "February", "March", "April", "May", "June", "July",
                                      "August", "September", "October", "November", "December"), start=1)}


def extract_wikipedia_order(wikitext: str) -> list[tuple[str, list[tuple[str, str] | None]]]:
    """Order of play from the article's Schedule section: (ISO date, [(player, player), ...]) per day.
    A row whose players are not known yet is None, so the other rows keep their place in the day."""
    start, end = wikitext.find("==Schedule=="), wikitext.find("==Draw==")
    if start < 0 or end < start:
        raise ValueError("Wikipedia: no Schedule section.")
    section = wikitext[start:end]
    heads = list(re.finditer(r"title=\w+, (\d{1,2}) (\w+) (\d{4})\}\}", section))
    days = []
    for head, following in zip(heads, heads[1:] + [None]):
        block = section[head.end():following.start() if following else len(section)]
        day, month, year = int(head.group(1)), MONTHS[head.group(2)], int(head.group(3))
        pairs = []
        # Split at the match numbers: the separators between rows can carry a style.
        for row in re.split(r"\n(?=\|\s*'''\d+''')", block):
            if not re.match(r"\s*\|\s*'''\d+'''", row):
                continue
            names = [wiki_name(flag) for flag in re.findall(r"\{\{\s*PDCFlag\s*\|[^{}]*\}\}", row)]
            pairs.append((names[0], names[1]) if len(names) >= 2 and all(names[:2]) else None)
        days.append((f"{year:04d}-{month:02d}-{day:02d}", pairs))
    return days


def match_times(order: list[tuple[str, list[tuple[str, str] | None]]], rounds: list[list[dict]], schedule: dict) -> list[dict]:
    """Start times per match as actually drawn up, matched by players.

    schedule.json knows each day's timetable (13:45, 14:45, ...), but which bracket
    slot plays when is only known once the order of play is out. A day is used only
    if every timetable slot has a listed row. In rounds one and two every row must
    also be found in the bracket; later the known matches count on their own, because
    a day can end with matches whose players are decided earlier that same day.
    """
    timetable: dict[str, list[str]] = {}
    round_days: dict[int, set[str]] = {}
    for m in schedule["matches"]:
        timetable.setdefault(m["date"], []).append(m["time"])
        round_days.setdefault(m["round"], set()).add(m["date"])
    # Keyed by surnames: sources spell first names differently ("Rob" / "Robert Owen").
    def key(pair) -> frozenset:
        return frozenset(fold(name.split()[-1]) for name in pair)

    where: dict[frozenset, tuple[int, int] | None] = {}
    for r, matches in enumerate(rounds, start=1):
        for s, m in enumerate(matches):
            if m["a"] and m["b"]:
                k = key((m["a"], m["b"]))
                where[k] = None if k in where else (r, s)  # ambiguous surnames: never guess
    times = []
    for date, pairs in order:
        slots = sorted(timetable.get(date, []))
        found = [where.get(key(pair)) if pair else None for pair in pairs]
        if len(pairs) != len(slots):
            print(f"::warning::Order of play {date}: {len(pairs)} rows for {len(slots)} time slots, day skipped.", file=sys.stderr)
            continue
        if None in found and date in round_days[1] | round_days[2]:
            continue
        times += [{"round": f[0], "slot": f[1], "date": date, "time": t}
                  for f, t in zip(found, slots) if f and date in round_days[f[0]]]
    return sorted(times, key=lambda x: (x["round"], x["slot"]))


def merge_times(previous: list[dict], found: list[dict]) -> list[dict]:
    """Newly read start times win over earlier ones for the same match and for the same time slot."""
    matches = {(t["round"], t["slot"]) for t in found}
    slots = {(t["date"], t["time"]) for t in found}
    kept = [t for t in previous if (t["round"], t["slot"]) not in matches and (t["date"], t["time"]) not in slots]
    return sorted(kept + found, key=lambda t: (t["round"], t["slot"]))


def load_schedule(path: Path = SCHEDULE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def first_round_names(schedule: dict) -> list[tuple[str, str]]:
    first = sorted((m for m in schedule["matches"] if m["round"] == 1), key=lambda m: m["slot"])
    if [m["slot"] for m in first] != list(range(64)):
        raise ValueError("Schedule must contain first-round slots 0 to 63.")
    return [(m["a"], m["b"]) for m in first]


def alias_matches(alias: str, full_name: str) -> bool:
    """Darts1 aliases look like 'L.Littler', 'J.d.Zwaan' or 'Vandenbogaerde'."""
    surname = fold(alias.split(".")[-1])
    return bool(surname) and fold(full_name).endswith(surname)


def build_rounds(bracket: list[list[tuple[int, str]]], schedule: dict) -> list[list[dict]]:
    best_of = {r["round"]: r["bestOf"] for r in schedule["rounds"]}
    names: dict[str, str] = {}
    for index, (a, b) in enumerate(first_round_names(schedule)):
        for alias, full in ((bracket[0][2 * index][1], a), (bracket[0][2 * index + 1][1], b)):
            if not alias_matches(alias, full):
                raise ValueError(f"Slot {index}: the source lists '{alias}' where the schedule has '{full}'.")
            names[alias] = full

    rounds: list[list[dict]] = []
    for round_index, slots in enumerate(bracket):
        round_number = round_index + 1
        wins = (best_of[round_number] + 1) // 2
        matches = []
        for slot in range(len(slots) // 2):
            (sa, alias_a), (sb, alias_b) = slots[2 * slot], slots[2 * slot + 1]
            players = []
            for side, alias in enumerate((alias_a, alias_b)):
                if not alias:
                    players.append(None)
                    continue
                if alias not in names:
                    raise ValueError(f"Round {round_number}: unknown player alias '{alias}'.")
                name = names[alias]
                if round_number > 1:
                    feeder = rounds[-1][2 * slot + side]
                    if name not in (feeder["a"], feeder["b"]):
                        raise ValueError(f"Round {round_number}: {name} did not play in the feeding match.")
                    if feeder["status"] == "finished" and feeder["winner"] != name:
                        raise ValueError(f"Round {round_number}: {name} lost the feeding match.")
                players.append(name)
            a, b = players
            if max(sa, sb) > wins or (sa == wins and sb == wins):
                raise ValueError(f"Round {round_number}: impossible score {sa}:{sb} (first to {wins}).")
            if (sa or sb) and not (a and b):
                raise ValueError(f"Round {round_number}: score without both players.")
            if max(sa, sb) == wins:
                status, winner = "finished", a if sa > sb else b
            elif sa or sb:
                status, winner = "live", None
            else:
                status, winner = "open", None
            matches.append({"a": a, "b": b, "sa": sa, "sb": sb, "status": status, "winner": winner})
        rounds.append(matches)

    # A finished match must have sent its winner on, except the final.
    for round_index in range(len(rounds) - 1):
        for slot, match in enumerate(rounds[round_index]):
            if match["status"] != "finished":
                continue
            following = rounds[round_index + 1][slot // 2]
            advanced = following["a"] if slot % 2 == 0 else following["b"]
            if advanced not in (None, match["winner"]):
                raise ValueError(f"Round {round_index + 2}: wrong player advanced from slot {slot}.")
    return rounds


def fetch(url: str, accept: str) -> str:
    request = Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept, "Accept-Language": "de-DE,de;q=0.9"})
    with urlopen(request, timeout=25) as response:
        if response.status != 200:
            raise RuntimeError(f"{url} returned HTTP {response.status}")
        return response.read().decode("utf-8", errors="replace")


def fetch_document() -> str:
    return fetch(SOURCE_URL, "text/html,application/xhtml+xml")


def fetch_wikitext() -> str:
    return json.loads(fetch(WIKI_API, "application/json"))["parse"]["wikitext"]


SOURCES = (
    (SOURCE_URL, lambda: extract_bracket(fetch_document())),
    (WIKI_URL, lambda: extract_wikipedia_bracket(fetch_wikitext())),
)


def collect(schedule: dict, sources=SOURCES) -> tuple[str, list[list[dict]]]:
    """First source whose bracket passes every check wins; Darts1 comes first."""
    errors = []
    for source, read in sources:
        try:
            return source, build_rounds(read(), schedule)
        except Exception as exc:  # Try the next source; report all reasons if none works.
            errors.append(f"{source}: {exc}")
    raise ValueError(" | ".join(errors))


HEARTBEAT = timedelta(hours=1)


def parse_stamp(value: object) -> datetime | None:
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def format_feed(payload: dict) -> str:
    """JSON with one match per line, so result commits show readable diffs."""
    head = {key: value for key, value in payload.items() if key not in ("rounds", "times")}
    lines = [json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ","]
    if "times" in payload:
        body = ",\n".join("  " + json.dumps(t, ensure_ascii=False) for t in payload["times"])
        lines.append(' "times": [\n' + body + "\n ]," if body else ' "times": [],')
    lines.append(' "rounds": [')
    for index, matches in enumerate(payload["rounds"]):
        body = ",\n".join("   " + json.dumps(m, ensure_ascii=False) for m in matches)
        lines.append("  [\n" + body + "\n  ]" + ("," if index < len(payload["rounds"]) - 1 else ""))
    lines.append(" ]\n}\n")
    return "\n".join(lines)


def previous_times(output: Path) -> list[dict]:
    try:
        times = json.loads(output.read_text(encoding="utf-8")).get("times")
    except (OSError, json.JSONDecodeError):
        return []
    return times if isinstance(times, list) else []


def write_feed(output: Path, rounds: list[list[dict]], now: datetime | None = None, source: str = SOURCE_URL,
               times: list[dict] | None = None) -> str:
    """Write the feed and return "changed", "heartbeat" or "unchanged".

    An unchanged feed is rewritten at most once per hour, so checkedAt stays
    meaningful without a commit on every run.
    """
    try:
        previous = json.loads(output.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        previous = {}
    now = now or datetime.now(timezone.utc)
    stamp = now.isoformat(timespec="seconds").replace("+00:00", "Z")
    times = times or []
    changed = previous.get("rounds") != rounds or previous.get("times", []) != times
    last_check = parse_stamp(previous.get("checkedAt"))
    # A source switch is written at once, so the app names the source it really shows.
    if not changed and previous.get("source") == source and last_check and now - last_check < HEARTBEAT:
        return "unchanged"
    payload = {
        "status": "ok",
        "source": source,
        "checkedAt": stamp,
        "updatedAt": stamp if changed else previous.get("updatedAt", stamp),
        "times": times,
        "rounds": rounds,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(format_feed(payload), encoding="utf-8")
    return "changed" if changed else "heartbeat"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--html", type=Path, help="Parse a saved Darts1 page instead of fetching.")
    parser.add_argument("--wikitext", type=Path, help="Parse saved Wikipedia wikitext instead of fetching.")
    args = parser.parse_args()
    read_order = lambda: fetch(WIKI_RAW, "text/plain")  # noqa: E731
    sources = SOURCES
    if args.html:
        sources = ((SOURCE_URL, lambda: extract_bracket(args.html.read_text(encoding="utf-8"))),)
    elif args.wikitext:
        sources = ((WIKI_URL, lambda: extract_wikipedia_bracket(args.wikitext.read_text(encoding="utf-8"))),)
        read_order = lambda: args.wikitext.read_text(encoding="utf-8")  # noqa: E731
    try:
        source, rounds = collect(load_schedule(), sources)
    except Exception as exc:  # The previous feed stays untouched.
        print(f"::error::Could not refresh results: {exc}", file=sys.stderr)
        return 1
    schedule = load_schedule()
    times = previous_times(args.output)
    try:
        times = merge_times(times, match_times(extract_wikipedia_order(read_order()), rounds, schedule))
    except Exception as exc:  # The order of play is extra; the last known times stay.
        print(f"::warning::Order of play not updated: {exc}", file=sys.stderr)
    outcome = write_feed(args.output, rounds, source=source, times=times)
    finished = sum(m["status"] == "finished" for r in rounds for m in r)
    print(f"Parsed {source}: {finished} of 127 matches finished, {len(times)} start times, feed {outcome}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
