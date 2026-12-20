# Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
FIXTURES = HERE.parents[0] / "fixtures"
sys.path.insert(0, str(HERE.parents[1] / "scripts"))

import refresh_results  # noqa: E402

SCHEDULE = refresh_results.load_schedule()
WIKITEXT = (FIXTURES / "wikipedia-schedule-2026-12-20.txt").read_text(encoding="utf-8")
ROUNDS = json.loads((FIXTURES / "results-2026-12-20.json").read_text(encoding="utf-8"))["rounds"]


def times(text=WIKITEXT, rounds=ROUNDS):
    found = refresh_results.match_times(refresh_results.extract_wikipedia_order(text), rounds, SCHEDULE)
    return {(t["round"], t["slot"]): (t["date"], t["time"]) for t in found}


class OrderOfPlayTests(unittest.TestCase):
    def test_second_round_follows_the_order_of_play_not_the_slot(self):
        found = times()
        # 20.12.: Dekker/White open, Littler/Sevada is the third evening match.
        self.assertEqual(found[(2, 2)], ("2026-12-20", "13:45"))
        self.assertEqual(found[(2, 0)], ("2026-12-20", "22:15"))
        self.assertEqual(len([k for k in found if k[0] == 2]), 32)

    def test_first_round_matches_the_hand_checked_schedule(self):
        found = times()
        for m in SCHEDULE["matches"]:
            if m["round"] == 1:
                self.assertEqual(found[(1, m["slot"])], (m["date"], m["time"]), m["id"])

    def test_spelling_variants_still_match(self):
        # Wikipedia writes "Suljovic" in one row and "Suljović" in another, Darts1 feeds "Mensur Suljovic".
        text = WIKITEXT.replace("Cor Dekker", "Cornelis Dekker")
        self.assertEqual(times(text)[(2, 2)], ("2026-12-20", "13:45"))

    def test_incomplete_day_is_left_to_the_schedule(self):
        text = WIKITEXT.replace("{{PDCFlag|Luke Littler|avg=}}", "Winner of match 3", 1)
        found = times(text)
        self.assertNotIn(("2026-12-20", "22:15"), found.values())
        self.assertIn(("2026-12-21", "13:45"), found.values())

    def test_missing_section_raises(self):
        with self.assertRaises(ValueError):
            refresh_results.extract_wikipedia_order("no schedule here")

    def test_times_are_written_and_count_as_a_change(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "results.json"
            refresh_results.write_feed(out, ROUNDS, source=refresh_results.SOURCE_URL)
            self.assertEqual(refresh_results.write_feed(out, ROUNDS, source=refresh_results.SOURCE_URL,
                                                        times=[{"round": 2, "slot": 0, "date": "2026-12-20", "time": "22:15"}]),
                             "changed")
            self.assertEqual(refresh_results.previous_times(out)[0]["time"], "22:15")


if __name__ == "__main__":
    unittest.main()
