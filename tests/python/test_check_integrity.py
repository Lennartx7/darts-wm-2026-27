# Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))

import check_integrity  # noqa: E402
import refresh_results  # noqa: E402

GRID = {(m["round"], m["slot"]): m for m in refresh_results.load_schedule()["matches"]}


def entry(round_, slot, date, time):
    return {"round": round_, "slot": slot, "date": date, "time": time}


class CheckScheduleTests(unittest.TestCase):
    def test_two_seeds_who_could_meet_in_round_two_are_rejected(self):
        schedule = refresh_results.load_schedule()
        check_integrity.check_schedule(schedule)
        schedule["seeds"] = [*schedule["seeds"][:-1], "Christian Kist"]  # Littler's first opponent
        with self.assertRaises(SystemExit):
            check_integrity.check_schedule(schedule)


class CheckTimesTests(unittest.TestCase):
    def assertRejected(self, *times):
        with self.assertRaises(SystemExit):
            check_integrity.check_times({"times": list(times)}, GRID)

    def test_partly_published_third_round_passes(self):
        # Slot 9 opens the day; its planned slot and the other matches are simply not known yet.
        check_integrity.check_times({"times": [entry(3, 9, "2026-12-27", "13:45")]}, GRID)

    def test_two_matches_in_one_slot_are_rejected(self):
        self.assertRejected(entry(3, 9, "2026-12-27", "13:45"), entry(3, 4, "2026-12-27", "13:45"))

    def test_time_outside_the_timetable_is_rejected(self):
        self.assertRejected(entry(3, 9, "2026-12-27", "14:00"))

    def test_day_of_another_round_is_rejected(self):
        self.assertRejected(entry(3, 9, "2026-12-30", "13:45"))

    def test_second_round_must_still_fill_its_timetable(self):
        other = GRID[(2, 5)]
        self.assertRejected(entry(2, 0, other["date"], other["time"]))

    def test_match_before_its_feeder_is_rejected(self):
        self.assertRejected(entry(3, 14, "2026-12-29", "20:15"), entry(4, 7, "2026-12-29", "13:45"))


if __name__ == "__main__":
    unittest.main()
