import copy
import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "scripts"))
sys.path.insert(0, str(HERE))

import darts1_fixture  # noqa: E402
import refresh_results  # noqa: E402

SCHEDULE = refresh_results.load_schedule()


def bracket(tables=None):
    return refresh_results.extract_bracket(darts1_fixture.to_html(tables or darts1_fixture.grid()))


def set_cell(tables, table, row, column, value):
    tables[table][row + 2][column] = value  # two header rows


class BracketParsingTests(unittest.TestCase):
    def test_real_darts1_page_yields_all_seven_rounds(self):
        rounds = refresh_results.build_rounds(bracket(), SCHEDULE)
        self.assertEqual([len(r) for r in rounds], [64, 32, 16, 8, 4, 2, 1])

    def test_first_round_results_use_full_schedule_names(self):
        rounds = refresh_results.build_rounds(bracket(), SCHEDULE)
        self.assertEqual(rounds[0][0], {
            "a": "Luke Littler", "b": "Christian Kist", "sa": 3, "sb": 0,
            "status": "finished", "winner": "Luke Littler",
        })
        finished = [m["winner"] for m in rounds[0] if m["status"] == "finished"]
        self.assertEqual(finished, ["Luke Littler", "Joe Cullen", "Jeffrey de Graaf", "Max Hopp"])

    def test_winners_appear_in_the_next_round(self):
        rounds = refresh_results.build_rounds(bracket(), SCHEDULE)
        self.assertEqual(rounds[1][0]["a"], "Luke Littler")
        self.assertEqual(rounds[1][30]["b"], "Max Hopp")
        self.assertIsNone(rounds[1][30]["a"])

    def test_live_score_is_reported_as_live(self):
        tables = darts1_fixture.grid()
        set_cell(tables, 0, 2, 0, "1")  # Kuivenhoven leads Sevada 1:0
        rounds = refresh_results.build_rounds(bracket(tables), SCHEDULE)
        self.assertEqual(rounds[0][1]["status"], "live")
        self.assertIsNone(rounds[0][1]["winner"])

    def test_rejects_missing_table(self):
        with self.assertRaisesRegex(ValueError, "Viertelfinal"):
            refresh_results.extract_bracket(darts1_fixture.to_html(darts1_fixture.grid()[:1]))

    def test_rejects_incomplete_first_round(self):
        tables = darts1_fixture.grid()
        del tables[0][5]
        with self.assertRaisesRegex(ValueError, "Round 1"):
            bracket(tables)

    def test_rejects_impossible_score(self):
        tables = darts1_fixture.grid()
        set_cell(tables, 0, 1, 0, "4")
        with self.assertRaisesRegex(ValueError, "impossible score"):
            refresh_results.build_rounds(bracket(tables), SCHEDULE)

    def test_rejects_player_who_does_not_match_schedule(self):
        tables = darts1_fixture.grid()
        set_cell(tables, 0, 0, 1, "X.Unknown")
        with self.assertRaisesRegex(ValueError, "schedule has 'Luke Littler'"):
            refresh_results.build_rounds(bracket(tables), SCHEDULE)

    def test_rejects_loser_advancing(self):
        tables = darts1_fixture.grid()
        set_cell(tables, 0, 1, 3, "C.Kist")
        with self.assertRaisesRegex(ValueError, "lost the feeding match"):
            refresh_results.build_rounds(bracket(tables), SCHEDULE)

    def test_rejects_player_from_another_branch(self):
        tables = darts1_fixture.grid()
        set_cell(tables, 0, 1, 3, "J.Cullen")
        with self.assertRaisesRegex(ValueError, "did not play"):
            refresh_results.build_rounds(bracket(tables), SCHEDULE)


class FeedWritingTests(unittest.TestCase):
    def setUp(self):
        self.rounds = refresh_results.build_rounds(bracket(), SCHEDULE)
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "results.json"
        self.start = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)

    def tearDown(self):
        self.tmp.cleanup()

    def test_unchanged_results_are_rewritten_only_once_per_hour(self):
        self.assertEqual(refresh_results.write_feed(self.path, self.rounds, self.start), "changed")
        later = self.start + timedelta(minutes=10)
        self.assertEqual(refresh_results.write_feed(self.path, self.rounds, later), "unchanged")
        much_later = self.start + timedelta(minutes=61)
        self.assertEqual(refresh_results.write_feed(self.path, self.rounds, much_later), "heartbeat")
        feed = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(feed["checkedAt"], "2026-12-12T13:01:00Z")
        self.assertEqual(feed["updatedAt"], "2026-12-12T12:00:00Z")

    def test_changed_results_update_both_timestamps(self):
        refresh_results.write_feed(self.path, self.rounds, self.start)
        changed = copy.deepcopy(self.rounds)
        changed[0][1].update(sa=1, status="live")
        later = self.start + timedelta(minutes=5)
        self.assertEqual(refresh_results.write_feed(self.path, changed, later), "changed")
        feed = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual(feed["updatedAt"], "2026-12-12T12:05:00Z")
        self.assertEqual(feed["rounds"], changed)

    def test_failed_parse_keeps_previous_feed(self):
        self.path.write_text('{"status": "ok"}', encoding="utf-8")
        broken = Path(self.tmp.name) / "broken.html"
        broken.write_text("<html><table><tr><td>1. Runde</td></tr></table></html>", encoding="utf-8")
        argv = sys.argv
        sys.argv = ["refresh_results.py", "--html", str(broken), "--output", str(self.path)]
        try:
            self.assertEqual(refresh_results.main(), 1)
        finally:
            sys.argv = argv
        self.assertEqual(self.path.read_text(encoding="utf-8"), '{"status": "ok"}')


if __name__ == "__main__":
    unittest.main()
