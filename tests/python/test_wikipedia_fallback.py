import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "scripts"))
sys.path.insert(0, str(HERE))

import darts1_fixture  # noqa: E402
import refresh_results  # noqa: E402

SCHEDULE = refresh_results.load_schedule()
WIKITEXT = (HERE.parents[0] / "fixtures" / "wikipedia-draw-2026-12-12.txt").read_text(encoding="utf-8")


def wiki_rounds(text=WIKITEXT):
    return refresh_results.build_rounds(refresh_results.extract_wikipedia_bracket(text), SCHEDULE)


class WikipediaParsingTests(unittest.TestCase):
    def test_draw_yields_all_seven_rounds_with_schedule_names(self):
        rounds = wiki_rounds()
        self.assertEqual([len(r) for r in rounds], [64, 32, 16, 8, 4, 2, 1])
        self.assertEqual(rounds[0][0], {
            "a": "Luke Littler", "b": "Christian Kist", "sa": 3, "sb": 0,
            "status": "finished", "winner": "Luke Littler",
        })
        self.assertEqual(rounds[1][0]["a"], "Luke Littler")

    def test_agrees_with_darts1_on_matches_both_have_finished(self):
        darts1 = refresh_results.build_rounds(
            refresh_results.extract_bracket(darts1_fixture.to_html(darts1_fixture.grid())), SCHEDULE)
        wiki = wiki_rounds()
        both = [(d, w) for d, w in zip(darts1[0], wiki[0]) if d["status"] == w["status"] == "finished"]
        self.assertGreaterEqual(len(both), 4)
        for d, w in both:
            self.assertEqual(d, w)

    def test_reads_linked_and_txt_names(self):
        rounds = wiki_rounds()
        names = {name for m in rounds[0] for name in (m["a"], m["b"])}
        self.assertIn("Dawid Herberg", names)
        self.assertIn("Archie Self", names)

    def test_cell_extras_do_not_leak_into_name_or_score(self):
        self.assertEqual(refresh_results.wiki_name("{{PDCFlag|Luke Littler|avg=}}{{efn|note}}"), "Luke Littler")
        cells = {"RD1-team01": "{{PDCFlag|Luke Littler|avg=}}", "RD1-score01": "3 (2)"}
        self.assertEqual(refresh_results.bracket_slots(cells, 1, 1), [(3, "Luke Littler")])

    def test_rejects_a_missing_section(self):
        start = WIKITEXT.index("====Section 8====")
        with self.assertRaisesRegex(ValueError, "16TeamBracket"):
            refresh_results.extract_wikipedia_bracket(WIKITEXT[:start])


class FallbackTests(unittest.TestCase):
    def test_wikipedia_steps_in_when_darts1_fails(self):
        def darts1():
            raise OSError("Darts1 down")
        sources = ((refresh_results.SOURCE_URL, darts1),
                   (refresh_results.WIKI_URL, lambda: refresh_results.extract_wikipedia_bracket(WIKITEXT)))
        source, rounds = refresh_results.collect(SCHEDULE, sources)
        self.assertEqual(source, refresh_results.WIKI_URL)
        self.assertEqual(rounds[0][0]["winner"], "Luke Littler")

    def test_darts1_wins_when_it_works(self):
        html = darts1_fixture.to_html(darts1_fixture.grid())
        sources = ((refresh_results.SOURCE_URL, lambda: refresh_results.extract_bracket(html)),
                   (refresh_results.WIKI_URL, lambda: self.fail("Wikipedia must not be asked")))
        source, _ = refresh_results.collect(SCHEDULE, sources)
        self.assertEqual(source, refresh_results.SOURCE_URL)

    def test_both_failing_raises_with_both_reasons(self):
        def broken(name):
            def run():
                raise ValueError(f"{name} broken")
            return run
        sources = (("a", broken("Darts1")), ("b", broken("Wikipedia")))
        with self.assertRaisesRegex(ValueError, "Darts1 broken.*Wikipedia broken"):
            refresh_results.collect(SCHEDULE, sources)

    def test_source_switch_rewrites_feed_and_keeps_update_time(self):
        rounds = wiki_rounds()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "results.json"
            from datetime import datetime, timedelta, timezone
            start = datetime(2026, 12, 12, 12, 0, tzinfo=timezone.utc)
            refresh_results.write_feed(path, rounds, start)
            later = start + timedelta(minutes=5)
            self.assertEqual(refresh_results.write_feed(path, rounds, later, source=refresh_results.WIKI_URL), "heartbeat")
            feed = json.loads(path.read_text(encoding="utf-8"))
            self.assertEqual(feed["source"], refresh_results.WIKI_URL)
            self.assertEqual(feed["updatedAt"], "2026-12-12T12:00:00Z")


if __name__ == "__main__":
    unittest.main()
