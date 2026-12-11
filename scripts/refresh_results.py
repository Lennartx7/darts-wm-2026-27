#!/usr/bin/env python3
"""Fetch the Darts1 WM result table and convert it into a small JSON feed.

Only the Python standard library is used. If the source page changes structure or is
temporarily unreachable, the previous known-good JSON is kept untouched.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.request import Request, urlopen

SOURCE_URL = "https://www.darts1.de/dart-wm/dart-wm-ergebnisse.php"
EXPECTED_PLAYERS = 128
PLAYER_TEXT = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿ]")


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", value.replace("\xa0", " ").strip())


def parse_integer(value: str) -> int | None:
    match = re.fullmatch(r"\s*(\d+)\s*", value or "")
    return int(match.group(1)) if match else None


class TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.tables: list[list[list[str]]] = []
        self.depth = 0
        self.table: list[list[str]] | None = None
        self.row: list[str] | None = None
        self.cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        if tag == "table":
            if self.depth == 0:
                self.table = []
            self.depth += 1
        elif self.depth and tag == "tr":
            self.row = []
        elif self.depth and tag in ("td", "th"):
            self.cell = []
        elif self.depth and self.cell is not None and tag in ("br", "p", "div"):
            self.cell.append(" ")

    def handle_data(self, data: str) -> None:
        if self.cell is not None:
            self.cell.append(data)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in ("td", "th") and self.cell is not None:
            if self.row is not None:
                self.row.append(clean_text("".join(self.cell)))
            self.cell = None
        elif tag == "tr" and self.row is not None:
            if self.table is not None:
                self.table.append(self.row)
            self.row = None
        elif tag == "table" and self.depth:
            self.depth -= 1
            if self.depth == 0 and self.table is not None:
                self.tables.append(self.table)
                self.table = None


def extract_player_rows(document: str) -> list[tuple[int, str]]:
    parser = TableParser()
    parser.feed(document)
    best: list[tuple[int, str]] = []
    for table in parser.tables:
        candidates: list[tuple[int, str]] = []
        for cells in table:
            if len(cells) < 2:
                continue
            score = parse_integer(cells[0])
            name = clean_text(cells[1])
            if score is not None and name and PLAYER_TEXT.search(name) and len(name) <= 80:
                candidates.append((score, name))
        if len(candidates) > len(best):
            best = candidates
    if len(best) < EXPECTED_PLAYERS:
        raise ValueError(
            f"Expected at least {EXPECTED_PLAYERS} player rows in the result table, found {len(best)}."
        )
    rows = best[:EXPECTED_PLAYERS]
    names = [name for _, name in rows]
    if len(set(names)) != EXPECTED_PLAYERS:
        raise ValueError(
            f"Expected {EXPECTED_PLAYERS} unique player names in the result table, found {len(set(names))}; refusing to publish."
        )
    return rows


def make_matches(rows: list[tuple[int, str]]) -> list[dict[str, object]]:
    if len(rows) != EXPECTED_PLAYERS:
        raise ValueError(f"Expected {EXPECTED_PLAYERS} player rows, found {len(rows)}.")
    matches: list[dict[str, object]] = []
    for index in range(0, EXPECTED_PLAYERS, 2):
        score1, player1 = rows[index]
        score2, player2 = rows[index + 1]
        if min(score1, score2) < 0 or max(score1, score2) > 3 or (score1 >= 3 and score2 >= 3):
            raise ValueError(f"Invalid Best-of-5 set score: {player1} {score1} – {player2} {score2}.")
        if max(score1, score2) >= 3:
            status = "finished"
        elif score1 > 0 or score2 > 0:
            status = "in_progress"
        else:
            status = "not_started"
        matches.append({
            "matchNumber": index // 2 + 1,
            "player1": player1,
            "player2": player2,
            "score1": score1,
            "score2": score2,
            "status": status,
        })
    return matches


def fetch_document() -> str:
    request = Request(
        SOURCE_URL,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; DartsWMResultsBot/1.0; +https://github.com/Lennartx7/darts-wm-2026-27)",
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "de-DE,de;q=0.9,en;q=0.7",
        },
    )
    with urlopen(request, timeout=25) as response:
        if response.status != 200:
            raise RuntimeError(f"Darts1 returned HTTP {response.status}")
        raw = response.read()
    return raw.decode("utf-8", errors="replace")


def write_payload(output: Path, matches: list[dict[str, object]]) -> None:
    old_payload: dict[str, object] = {}
    if output.exists():
        try:
            old_payload = json.loads(output.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            old_payload = {}
    timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    unchanged = old_payload.get("matches") == matches
    updated_at = old_payload.get("updatedAt") if unchanged else timestamp
    payload = {
        "status": "ok",
        "source": SOURCE_URL,
        "checkedAt": timestamp,
        "updatedAt": updated_at or timestamp,
        "matches": matches,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default="live-results.json")
    args = parser.parse_args()
    output = Path(args.output)
    try:
        document = fetch_document()
        rows = extract_player_rows(document)
        matches = make_matches(rows)
        write_payload(output, matches)
        print(f"Parsed {len(matches)} first-round matches from Darts1.")
        return 0
    except Exception as exc:  # Keep the last known-good snapshot if the source is unavailable.
        message = f"Could not refresh Darts1 results: {exc}"
        print(f"::warning::{message}", file=sys.stderr)
        if output.exists():
            print("Keeping the previous live-results.json; deployment can continue.")
            return 0
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
