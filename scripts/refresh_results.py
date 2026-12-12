#!/usr/bin/env python3
"""Fetch the Darts1 WM bracket and write site/data/results.json.

Only the standard library is used. The script never writes a partial or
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
SCHEDULE = ROOT / "site" / "data" / "schedule.json"
OUTPUT = ROOT / "site" / "data" / "results.json"
SLOTS_PER_ROUND = (128, 64, 32, 16, 8, 4, 2)


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("\xa0", " ")).strip()


def fold(value: str) -> str:
    value = unicodedata.normalize("NFKD", str(value or ""))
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
                raise ValueError(f"Slot {index}: Darts1 lists '{alias}' where the schedule has '{full}'.")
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


def fetch_document() -> str:
    request = Request(
        SOURCE_URL,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; DartsWMResults/2.0; +https://github.com/Lennartx7/darts-wm-2026-27)",
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "de-DE,de;q=0.9",
        },
    )
    with urlopen(request, timeout=25) as response:
        if response.status != 200:
            raise RuntimeError(f"Darts1 returned HTTP {response.status}")
        return response.read().decode("utf-8", errors="replace")


HEARTBEAT = timedelta(hours=1)


def parse_stamp(value: object) -> datetime | None:
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def format_feed(payload: dict) -> str:
    """JSON with one match per line, so result commits show readable diffs."""
    head = {key: value for key, value in payload.items() if key != "rounds"}
    lines = [json.dumps(head, ensure_ascii=False, indent=1)[:-2] + ',\n "rounds": [']
    for index, matches in enumerate(payload["rounds"]):
        body = ",\n".join("   " + json.dumps(m, ensure_ascii=False) for m in matches)
        lines.append("  [\n" + body + "\n  ]" + ("," if index < len(payload["rounds"]) - 1 else ""))
    lines.append(" ]\n}\n")
    return "\n".join(lines)


def write_feed(output: Path, rounds: list[list[dict]], now: datetime | None = None) -> str:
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
    changed = previous.get("rounds") != rounds
    last_check = parse_stamp(previous.get("checkedAt"))
    if not changed and last_check and now - last_check < HEARTBEAT:
        return "unchanged"
    payload = {
        "status": "ok",
        "source": SOURCE_URL,
        "checkedAt": stamp,
        "updatedAt": stamp if changed else previous.get("updatedAt", stamp),
        "rounds": rounds,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(format_feed(payload), encoding="utf-8")
    return "changed" if changed else "heartbeat"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--html", type=Path, help="Parse a saved Darts1 page instead of fetching it.")
    args = parser.parse_args()
    try:
        document = args.html.read_text(encoding="utf-8") if args.html else fetch_document()
        rounds = build_rounds(extract_bracket(document), load_schedule())
    except Exception as exc:  # The previous feed stays untouched.
        print(f"::error::Could not refresh Darts1 results: {exc}", file=sys.stderr)
        return 1
    outcome = write_feed(args.output, rounds)
    finished = sum(m["status"] == "finished" for r in rounds for m in r)
    print(f"Darts1 parsed: {finished} of 127 matches finished, feed {outcome}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
