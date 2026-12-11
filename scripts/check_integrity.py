#!/usr/bin/env python3
"""Fail-safe integrity checks for fixtures, results, and bracket aliases."""
from __future__ import annotations

import json
import re
import sys
import unicodedata
from collections import Counter
from datetime import datetime
from pathlib import Path

INDEX = Path("index.html")
FEED = Path("live-results.json")
SOURCE_NAME_OVERRIDES = {"L.Wen": "Lihao Wen"}
ROUND_SLOT_OVERRIDES = {"Connor": "William O'Connor", "Wen": "Lihao Wen"}


def fail(message: str) -> None:
    print(f"INTEGRITY CHECK FAILED: {message}", file=sys.stderr)
    raise SystemExit(1)


def fold(value: str) -> str:
    value = unicodedata.normalize("NFKD", str(value or ""))
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]", "", value.lower())


def pair_key(a: str, b: str) -> tuple[str, str]:
    return tuple(sorted((fold(a), fold(b))))


def parse_fixtures(source: str) -> list[dict[str, str]]:
    match = re.search(r"const RAW=\`([\s\S]*?)\`;", source)
    if not match:
        fail("Could not find the fixture table in index.html.")
    rows: list[dict[str, str]] = []
    for line in match.group(1).strip().splitlines():
        fields = line.split("|")
        if len(fields) < 7:
            fail(f"Malformed fixture row: {line}")
        rows.append({
            "id": fields[0],
            "date": fields[1],
            "time": fields[2],
            "a": fields[3],
            "b": fields[4],
            "round": fields[5],
            "extra": fields[6],
        })
    return rows


def resolve_source_player(alias: str, players: list[str]) -> str | None:
    if alias in SOURCE_NAME_OVERRIDES:
        return SOURCE_NAME_OVERRIDES[alias]
    parts = [part for part in str(alias).split(".") if part]
    if not parts:
        return None
    surname = fold(parts[-1])
    first_prefix = fold(parts[0]) if len(parts) > 1 else ""
    candidates = []
    for full_name in players:
        tokens = full_name.split()
        if (
            fold(tokens[-1]) == surname
            and (not first_prefix or fold(tokens[0]).startswith(first_prefix))
        ):
            candidates.append(full_name)
    return candidates[0] if len(candidates) == 1 else None


def resolve_round_slot(alias: str, players: list[str]) -> str | None:
    alias = str(alias or "").strip()
    if alias in ROUND_SLOT_OVERRIDES:
        return ROUND_SLOT_OVERRIDES[alias]
    target = fold(alias)
    single_word = not re.search(r"\s", alias)
    candidates = []
    for full_name in players:
        tokens = full_name.split()
        if (
            (fold(tokens[-1]) == target if single_word else fold(full_name).endswith(target))
        ):
            candidates.append(full_name)
    if single_word and not candidates:
        candidates = [
            full_name for full_name in players
            if fold(full_name.split()[0]).startswith(target)
        ]
    return candidates[0] if len(candidates) == 1 else None


def main() -> None:
    source = INDEX.read_text(encoding="utf-8")
    rows = parse_fixtures(source)
    if len({row["id"] for row in rows}) != len(rows):
        fail("Fixture IDs are not unique.")

    html_ids = re.findall(r'\bid="([^"]+)"', source)
    if len(html_ids) != len(set(html_ids)):
        fail("Duplicate HTML element IDs detected.")
    referenced_ids = set(re.findall(r"""\$\(['"]#([A-Za-z][A-Za-z0-9_-]*)['"]\)""", source))
    missing_ids = sorted(referenced_ids - set(html_ids))
    if missing_ids:
        fail(f"JavaScript refers to missing HTML element IDs: {missing_ids}")
    if len(re.findall(r"""\$\(['"]#refresh['"]\)\.onclick""", source)) != 1:
        fail("The result refresh button must have exactly one click handler.")

    if re.search(r"\${3,}\s*\(", source):
        fail("Malformed multi-selector helper call detected.")
    if re.search(r"(?<!\$)\$\([^();\n]{0,180}\)\.forEach", source):
        fail("A single-element querySelector result is incorrectly used with .forEach().")
    required_collection_handlers = (
        "$$('[data-view]').forEach(b=>b.addEventListener",
        "$$('#filters button').forEach(b=>b.onclick=()=>{$$('#filters button').forEach(x=>{",
    )
    for required in required_collection_handlers:
        if required not in source:
            fail(f"Missing collection-based navigation or filter handler: {required}")
    source_overrides = re.search(r"const SOURCE_NAME_OVERRIDES=\{([^}]*)\};", source)
    if not source_overrides or not re.search(r"""['"]L\.Wen['"]\s*:\s*['"]Lihao Wen['"]""", source_overrides.group(1)):
        fail("The live-results alias L.Wen must map to Lihao Wen in the app.")
    slot_overrides = re.search(r"const ROUND_SLOT_NAME_OVERRIDES=\{([^}]*)\};", source)
    if (
        not slot_overrides
        or not re.search(r"""['"]Connor['"]\s*:\s*["']William O'Connor["']""", slot_overrides.group(1))
        or not re.search(r"""['"]Wen['"]\s*:\s*['"]Lihao Wen['"]""", slot_overrides.group(1))
    ):
        fail("The Connor/Wen bracket aliases must resolve to William O'Connor and Lihao Wen.")
    if "if(ROUND_SLOT_NAME_OVERRIDES[cleaned])return ROUND_SLOT_NAME_OVERRIDES[cleaned];" not in source:
        fail("The app does not apply its round-slot name overrides.")
    first = [row for row in rows if row["round"] == "1"]
    second = [row for row in rows if row["round"] == "2"]
    if len(first) != 64 or len(second) != 32:
        fail(f"Expected 64 first-round and 32 second-round fixtures; found {len(first)} and {len(second)}.")

    # Player profiles must remain grounded in the official fixture/result data.
    for required in (
        'id="playerModal"', 'id="playerTitle"', 'id="playerStats"',
        'id="playerMatches"', 'function playerMarkup(value)',
        'function playerMatchesFor(name)', 'function playerMatchInfo(m,name)',
        "button.dataset.player", "toggleProfileFavorite",
        "Darts1 zuletzt geprüft:", "Feed zuletzt auf diesem Gerät abgerufen:", "darts-wm-last-results-fetch-v1",
        "Gespeicherte Ergebnisdaten · Darts1 zuletzt geprüft:",
        "Ergebnisdaten momentan nicht erreichbar · letzter erfolgreicher Feed-Abruf auf diesem Gerät:",
        "const loadedFromCache=response.headers.get('X-Darts-Data-Source')==='cache'",
        "darts-wm-published-app-version-v1",
        "aria-pressed",
        ".search:focus-visible,.filter:focus-visible",
        "document.querySelector('.shell').inert=true",
        "Android:</strong>"
    ):
        if required not in source:
            fail(f"Missing player-profile or status-refresh feature: {required}")
    if '<button data-view="bracket" aria-pressed="false">Turnierverlauf</button>' not in source:
        fail("The navigation must not label the current round overview as a full bracket.")

    if "fetch('./app-version.json',{cache:'no-store'})" not in source:
        fail("The app must poll a network-fresh app-version marker.")
    if "window.__dartsVersionCheck=window.setInterval(checkPublishedVersion,2*60*1000)" not in source:
        fail("The app version must be checked every two minutes.")
    sw_source = Path("sw.js").read_text(encoding="utf-8")
    if 'url.pathname.endsWith("/app-version.json")' not in sw_source:
        fail("The service worker must fetch the app-version marker network-first.")
    if 'headers.set("X-Darts-Data-Source", "network")' not in sw_source:
        fail("Online result responses must be labelled as network data.")
    if 'headers.set("X-Darts-Data-Source", "cache")' not in sw_source:
        fail("Offline result responses must be labelled as cached data.")

    # Keep the displayed set formats aligned with the official 2026/27 tournament rules.
    required_formats = (
        "BEST OF 5 SETS · 3 ZUM SIEG",
        "Best of 5 Sets · 3 zum Sieg",
        "Best of 7 Sets · 4 zum Sieg",
        "Best of 9 Sets · 5 zum Sieg",
        "Best of 11 Sets · 6 zum Sieg",
        "Best of 13 Sets · 7 zum Sieg",
    )
    for label in required_formats:
        if label not in source:
            fail(f"Missing tournament format label: {label}")

    occurrences = Counter(name for row in first for name in (row["a"], row["b"]))
    players = sorted(occurrences)
    if len(players) != 128 or any(count != 1 for count in occurrences.values()):
        fail("The first-round fixtures must contain exactly 128 unique players, each appearing once.")

    for row in rows:
        try:
            datetime.strptime(row["date"], "%Y-%m-%d")
            datetime.strptime(row["time"], "%H:%M")
        except ValueError:
            fail(f"Invalid date or time in fixture {row['id']}.")

    favorite_block = re.search(r"const DEFAULT_FAVORITES=\[([\s\S]*?)\];", source)
    if not favorite_block:
        fail("Could not find DEFAULT_FAVORITES.")
    favorites = re.findall(r"'([^']+)'", favorite_block.group(1))
    unknown_favorites = sorted(set(favorites) - set(players))
    if unknown_favorites:
        fail(f"Favorite names are absent from the schedule: {unknown_favorites}")

    # Every second-round slot must resolve to one of the actual first-round pairings,
    # and every first-round pairing must feed exactly one second-round slot.
    bracket_pairs: list[tuple[str, str]] = []
    for row in second:
        for side in (row["a"], row["b"]):
            aliases = [part.strip() for part in side.split("/")]
            if len(aliases) != 2:
                fail(f"Malformed second-round slot '{side}' in {row['id']}.")
            resolved = [resolve_round_slot(alias, players) for alias in aliases]
            if any(name is None for name in resolved):
                fail(f"Unresolved second-round slot '{side}' in {row['id']}.")
            bracket_pairs.append(pair_key(resolved[0], resolved[1]))  # type: ignore[arg-type]
    expected_pairs = [pair_key(row["a"], row["b"]) for row in first]
    if Counter(bracket_pairs) != Counter(expected_pairs):
        fail("Second-round bracket slots do not map one-to-one to all 64 first-round fixtures.")

    try:
        feed = json.loads(FEED.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        fail(f"Could not read live-results.json: {exc}")
    feed_rows = feed.get("matches")
    if feed.get("status") != "ok" or not isinstance(feed_rows, list) or len(feed_rows) != 64:
        fail("live-results.json must contain exactly 64 valid first-round results.")
    if feed.get("checkedAt"):
        try:
            datetime.fromisoformat(str(feed["checkedAt"]).replace("Z", "+00:00"))
        except ValueError:
            fail("The Darts1 source-check timestamp in live-results.json is invalid.")

    result_pairs: list[tuple[str, str]] = []
    for row in feed_rows:
        a = resolve_source_player(str(row.get("player1", "")), players)
        b = resolve_source_player(str(row.get("player2", "")), players)
        if not a or not b:
            fail(f"Could not map result source players: {row.get('player1')} / {row.get('player2')}.")
        result_pairs.append(pair_key(a, b))
        score1, score2 = row.get("score1"), row.get("score2")
        if (
            not isinstance(score1, int) or not isinstance(score2, int)
            or min(score1, score2) < 0 or max(score1, score2) > 3
            or (score1 >= 3 and score2 >= 3)
        ):
            fail(f"Invalid Best-of-5 set score for {row.get('player1')} / {row.get('player2')}.")
        expected_status = (
            "finished" if max(score1, score2) >= 3
            else "in_progress" if score1 > 0 or score2 > 0
            else "not_started"
        )
        if row.get("status") != expected_status:
            fail(f"Inconsistent result status for {row.get('player1')} / {row.get('player2')}.")

    if Counter(result_pairs) != Counter(expected_pairs):
        fail("The live results do not map one-to-one to the 64 scheduled first-round fixtures.")

    print("Integrity OK: 64 first-round fixtures, 128 unique players, 32 second-round matches, "
          "all bracket slots mapped, and all 64 live results matched exactly.")


if __name__ == "__main__":
    main()
