import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import refresh_results  # noqa: E402


def make_html(names):
    rows = []
    for index, name in enumerate(names):
        rows.append(f"<tr><td>{index}</td><td>{name}</td></tr>")
    return "<html><table>" + "".join(rows) + "</table></html>"


class ResultScraperTests(unittest.TestCase):
    def test_extracts_exactly_128_unique_players(self):
        names = [f"Player {index:03d}" for index in range(128)]
        rows = refresh_results.extract_player_rows(make_html(names))
        self.assertEqual(len(rows), 128)
        self.assertEqual(rows[0], (0, "Player 000"))
        self.assertEqual(rows[-1], (127, "Player 127"))

    def test_rejects_incomplete_player_table(self):
        names = [f"Player {index:03d}" for index in range(127)]
        with self.assertRaisesRegex(ValueError, "at least 128"):
            refresh_results.extract_player_rows(make_html(names))

    def test_rejects_duplicate_player_names(self):
        names = [f"Player {index:03d}" for index in range(128)]
        names[-1] = names[0]
        with self.assertRaisesRegex(ValueError, "128 unique player names"):
            refresh_results.extract_player_rows(make_html(names))

    def test_classifies_finished_in_progress_and_not_started_matches(self):
        rows = [(0, f"Player {index:03d}") for index in range(128)]
        rows[0], rows[1] = (3, "Player 000"), (2, "Player 001")
        rows[2], rows[3] = (2, "Player 002"), (1, "Player 003")
        matches = refresh_results.make_matches(rows)
        self.assertEqual(len(matches), 64)
        self.assertEqual(matches[0]["status"], "finished")
        self.assertEqual(matches[1]["status"], "in_progress")
        self.assertEqual(matches[2]["status"], "not_started")

    def test_rejects_impossible_best_of_five_scorelines(self):
        rows = [(0, f"Player {index:03d}") for index in range(128)]
        rows[0], rows[1] = (3, "Player 000"), (3, "Player 001")
        with self.assertRaisesRegex(ValueError, "Invalid Best-of-5"):
            refresh_results.make_matches(rows)

    def test_rejects_more_than_128_player_rows(self):
        rows = [(0, f"Player {index:03d}") for index in range(130)]
        with self.assertRaisesRegex(ValueError, "Expected 128 player rows"):
            refresh_results.make_matches(rows)

    def test_preserves_last_change_timestamp_when_results_are_unchanged(self):
        matches = [{"player1": "A", "player2": "B", "score1": 0, "score2": 0}]
        old_timestamp = "2026-12-11T12:00:00Z"
        old_checked_at = "2026-12-11T11:45:00Z"
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "live-results.json"
            output.write_text(
                json.dumps({
                    "matches": matches,
                    "updatedAt": old_timestamp,
                    "checkedAt": old_checked_at,
                }),
                encoding="utf-8",
            )
            refresh_results.write_payload(output, matches)
            payload = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(payload["updatedAt"], old_timestamp)
        self.assertNotEqual(payload["checkedAt"], old_checked_at)
        self.assertIsNotNone(refresh_results.datetime.fromisoformat(payload["checkedAt"].replace("Z", "+00:00")))
        self.assertEqual(payload["matches"], matches)


if __name__ == "__main__":
    unittest.main()
