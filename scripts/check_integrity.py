#!/usr/bin/env python3
# Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
"""Integrity checks for the schedule, the results feed and the published files."""
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "site"
SCHEDULE = SITE / "data" / "schedule.json"
RESULTS = SITE / "data" / "results.json"
SIZES = {1: 64, 2: 32, 3: 16, 4: 8, 5: 4, 6: 2, 7: 1}
BEST_OF = {1: 5, 2: 5, 3: 7, 4: 7, 5: 9, 6: 11, 7: 13}


def fail(message: str) -> None:
    print(f"INTEGRITY CHECK FAILED: {message}", file=sys.stderr)
    raise SystemExit(1)


def start(match: dict) -> datetime:
    try:
        return datetime.strptime(f"{match['date']} {match['time']}", "%Y-%m-%d %H:%M")
    except (KeyError, ValueError):
        fail(f"Invalid date or time in {match.get('id')}.")
        raise


def check_schedule(schedule: dict) -> dict[tuple[int, int], dict]:
    rounds = {r["round"]: r for r in schedule["rounds"]}
    if {n: r["bestOf"] for n, r in rounds.items()} != BEST_OF:
        fail("Round formats differ from the 2026/27 rules (Best of 5/5/7/7/9/11/13).")

    matches = schedule["matches"]
    ids = [m["id"] for m in matches]
    if len(ids) != len(set(ids)):
        fail("Match IDs are not unique.")
    grid = {(m["round"], m["slot"]): m for m in matches}
    if len(grid) != len(matches):
        fail("Two matches share the same round and slot.")
    for number, size in SIZES.items():
        slots = sorted(slot for (r, slot) in grid if r == number)
        if slots != list(range(size)):
            fail(f"Round {number} must have slots 0 to {size - 1}.")

    first = [grid[(1, slot)] for slot in range(64)]
    players = [name for m in first for name in (m.get("a"), m.get("b"))]
    if any(not isinstance(p, str) or not p.strip() for p in players):
        fail("Every first-round match needs two player names.")
    if len(set(players)) != 128:
        duplicates = [name for name, count in Counter(players).items() if count > 1]
        fail(f"Expected 128 different players, duplicates: {duplicates}")
    if any("a" in m or "b" in m for m in matches if m["round"] > 1):
        fail("Later rounds must not hard-code players; they come from the results feed.")

    for (number, slot), match in grid.items():
        if number == 1:
            continue
        for feeder_slot in (slot * 2, slot * 2 + 1):
            feeder = grid[(number - 1, feeder_slot)]
            if start(feeder) >= start(match):
                fail(f"{match['id']} starts before its feeding match {feeder['id']} is played.")

    unknown = sorted(set(schedule["defaultFavorites"]) - set(players))
    if unknown:
        fail(f"Default favorites missing from the schedule: {unknown}")
    # The draw spreads the 32 seeds so that no two can meet before round three.
    seeds = schedule["seeds"]
    eighths = [set(players[i:i + 4]) for i in range(0, 128, 4)]
    if len(seeds) != 32 or any(len(four & set(seeds)) != 1 for four in eighths):
        fail("Expected 32 seeds, one in every group of four first-round players.")
    for match in matches:
        note = match.get("note", "")
        if "–" in note or "—" in note:
            fail(f"{match['id']}: use commas or full stops instead of dashes in notes.")
    return grid


def check_results(feed: dict, grid: dict[tuple[int, int], dict]) -> None:
    if feed.get("status") != "ok" or not isinstance(feed.get("rounds"), list):
        fail("results.json must have status 'ok' and a rounds list.")
    for key in ("checkedAt", "updatedAt"):
        try:
            datetime.fromisoformat(str(feed.get(key)).replace("Z", "+00:00"))
        except ValueError:
            fail(f"results.json has an invalid {key}.")
    rounds = feed["rounds"]
    if [len(r) for r in rounds] != list(SIZES.values()):
        fail(f"results.json must hold {list(SIZES.values())} matches per round.")

    for index, matches in enumerate(rounds):
        number = index + 1
        wins = (BEST_OF[number] + 1) // 2
        for slot, m in enumerate(matches):
            where = f"round {number}, slot {slot}"
            if number == 1:
                expected = grid[(1, slot)]
                if (m["a"], m["b"]) != (expected["a"], expected["b"]):
                    fail(f"{where}: feed lists {m['a']} / {m['b']}, schedule has {expected['a']} / {expected['b']}.")
            else:
                for side, name in ((0, m["a"]), (1, m["b"])):
                    feeder = rounds[index - 1][slot * 2 + side]
                    if name is not None and name not in (feeder["a"], feeder["b"]):
                        fail(f"{where}: {name} did not play the feeding match.")
                    if feeder["status"] == "finished" and name not in (None, feeder["winner"]):
                        fail(f"{where}: {name} advanced although {feeder['winner']} won.")
            sa, sb = m["sa"], m["sb"]
            if not all(isinstance(v, int) and 0 <= v <= wins for v in (sa, sb)) or (sa == wins and sb == wins):
                fail(f"{where}: impossible score {sa}:{sb}.")
            status = "finished" if max(sa, sb) == wins else "live" if sa or sb else "open"
            if m["status"] != status:
                fail(f"{where}: status {m['status']} does not fit {sa}:{sb}.")
            winner = (m["a"] if sa > sb else m["b"]) if status == "finished" else None
            if m["winner"] != winner:
                fail(f"{where}: winner {m['winner']} does not fit {sa}:{sb}.")


def check_times(feed: dict, grid: dict[tuple[int, int], dict]) -> None:
    """Start times from the order of play may only reorder slots within the schedule's timetable.
    From round three on the app shows a time only once the feed has it, so missing ones are fine there."""
    times = feed.get("times", [])
    if not isinstance(times, list):
        fail("results.json: times must be a list.")
    days: dict[int, set[str]] = {}
    for (number, _), m in grid.items():
        days.setdefault(number, set()).add(m["date"])
    effective = {key: (m["date"], m["time"]) for key, m in grid.items() if key[0] <= 2}
    for t in times:
        key = (t.get("round"), t.get("slot"))
        if key not in grid:
            fail(f"results.json times: unknown match {key}.")
        start({"id": f"times {key}", **t})
        if t["date"] not in days[key[0]]:
            fail(f"results.json times: {key} is on a day without matches of its round.")
        effective[key] = (t["date"], t["time"])
    timetable = Counter((m["date"], m["time"]) for m in grid.values())
    if Counter(effective.values()) - timetable:
        fail("results.json times: start times must fit the schedule's timetable, one match per time slot.")
    for (number, slot), when in effective.items():
        for side in (0, 1):
            feeder = effective.get((number - 1, slot * 2 + side))
            if feeder and feeder >= when:
                fail(f"results.json times: round {number}, slot {slot} starts before its feeding match.")


def check_site() -> None:
    manifest = json.loads((SITE / "manifest.webmanifest").read_text(encoding="utf-8"))
    for key in ("name", "short_name", "start_url", "display", "icons"):
        if not manifest.get(key):
            fail(f"manifest.webmanifest lacks {key}.")
    for icon in manifest["icons"]:
        if not (SITE / icon["src"]).is_file():
            fail(f"Manifest icon missing: {icon['src']}")
    # Android needs 192 and 512 PNGs and a maskable icon, or it pads the icon onto a white disc.
    pngs = {i["sizes"] for i in manifest["icons"] if i.get("type") == "image/png"}
    if not {"192x192", "512x512"} <= pngs or not any("maskable" in i.get("purpose", "") for i in manifest["icons"]):
        fail("manifest.webmanifest needs 192x192 and 512x512 PNG icons and a maskable icon.")

    worker = (SITE / "sw.js").read_text(encoding="utf-8")
    core = re.search(r"const CORE = \[([\s\S]*?)\];", worker)
    if not core:
        fail("sw.js has no CORE asset list.")
    for path in re.findall(r'"\./([^"]*)"', core.group(1)):
        if path and not (SITE / path).is_file():
            fail(f"sw.js precaches a missing file: {path}")
    if 'const BUILD = "dev";' not in worker:
        fail("sw.js must keep the BUILD placeholder; the deploy workflow fills it in.")

    html = (SITE / "index.html").read_text(encoding="utf-8")
    ids = re.findall(r'\bid="([^"]+)"', html)
    if len(ids) != len(set(ids)):
        fail("index.html has duplicate element IDs.")
    script = "".join(p.read_text(encoding="utf-8") for p in (SITE / "js").glob("*.js"))
    missing = sorted(set(re.findall(r"\$\('#([A-Za-z][\w-]*)'\)", script)) - set(ids))
    if missing:
        fail(f"JavaScript refers to missing element IDs: {missing}")
    for asset in re.findall(r'(?:href|src)="((?!https?:|#)[^"]+)"', html):
        if not (SITE / asset.split("#")[0]).is_file():
            fail(f"index.html links a missing file: {asset}")


def main() -> None:
    schedule = json.loads(SCHEDULE.read_text(encoding="utf-8"))
    grid = check_schedule(schedule)
    feed = json.loads(RESULTS.read_text(encoding="utf-8"))
    check_results(feed, grid)
    check_times(feed, grid)
    check_site()
    finished = sum(m["status"] == "finished" for r in feed["rounds"] for m in r)
    print(f"Integrity OK: 127 matches in 7 rounds, 128 players, feed consistent ({finished} finished), site files present.")


if __name__ == "__main__":
    main()
