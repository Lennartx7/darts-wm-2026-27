# Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
import contextlib
import io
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

    def test_mixed_day_keeps_the_known_third_round_matches(self):
        # 29.12.: four third-round matches, then two last-16 matches whose players are not known yet.
        rounds = json.loads(json.dumps(ROUNDS))
        order = []
        for i in range(4):
            a, b = f"Heim H{i}", f"Gast G{i}"
            rounds[2][15 - i].update(a=a, b=b)
            order.append((a, b))
        found = refresh_results.match_times([("2026-12-29", order + [None, None])], rounds, SCHEDULE)
        self.assertEqual([(t["slot"], t["time"]) for t in found],
                         [(12, "20:15"), (13, "16:45"), (14, "15:15"), (15, "13:45")])

    def test_match_listed_outside_its_rounds_days_is_ignored(self):
        rounds = json.loads(json.dumps(ROUNDS))
        rounds[2][0].update(a="Heim H", b="Gast G")
        order = [("2026-12-30", [("Heim H", "Gast G")] + [None] * 5)]
        self.assertEqual(refresh_results.match_times(order, rounds, SCHEDULE), [])

    def test_rows_without_players_keep_their_place_in_the_day(self):
        row = "\n|-\n| '''{}''' || 3 || {} ||  || {}"
        flag = "{{{{PDCFlag|{}|avg=}}}}".format
        text = ("==Schedule==\ntitle=Sunday, 27 December 2026}}" + row.format(97, "", "")
                + row.format(98, flag("Luke Littler"), flag("Gerwyn Price")) + "\n==Draw==")
        self.assertEqual(refresh_results.extract_wikipedia_order(text),
                         [("2026-12-27", [None, ("Luke Littler", "Gerwyn Price")])])

    def test_styled_row_separator_does_not_hide_a_match(self):
        # 29.12.: the article marks the change from round three to four with a styled separator.
        flag = "{{{{PDCFlag|{}|avg=}}}}".format
        text = ("==Schedule==\ntitle=Tuesday, 29 December 2026}}\n|-\n| '''112''' || 3 || "
                + flag("Michael van Gerwen") + " ||  || " + flag("Ryan Joyce")
                + "\n|- style=\"border-top:2px solid #a2a9b1;\"\n| '''113''' || rowspan=\"2\" | 4 || "
                + flag("Beau Greaves") + " ||  || " + flag("Rob Cross") + "\n|}\n==Draw==")
        self.assertEqual(refresh_results.extract_wikipedia_order(text),
                         [("2026-12-29", [("Michael van Gerwen", "Ryan Joyce"), ("Beau Greaves", "Rob Cross")])])

    def test_day_with_a_missing_row_is_reported(self):
        with contextlib.redirect_stderr(io.StringIO()) as err:
            found = refresh_results.match_times([("2026-12-29", [None] * 5)], ROUNDS, SCHEDULE)
        self.assertEqual(found, [])
        self.assertIn("2026-12-29: 5 rows for 6 time slots", err.getvalue())

    def test_new_times_replace_whatever_held_their_slot(self):
        old = [{"round": 3, "slot": 0, "date": "2026-12-27", "time": "13:45"},
               {"round": 3, "slot": 1, "date": "2026-12-27", "time": "15:15"}]
        new = [{"round": 3, "slot": 2, "date": "2026-12-27", "time": "13:45"}]
        self.assertEqual(refresh_results.merge_times(old, new), [old[1], new[0]])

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
