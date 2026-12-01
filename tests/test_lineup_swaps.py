#!/usr/bin/env python3
"""lineup_swaps: only moves that set the captured week's lineup may be scored against it.

ESPN files a transaction under the week it was made in, not the week whose lineup it changes
(`scoring_period`): a FUTURE_ROSTER move edits a later week, and the Tuesday rollover is a ROSTER
move with period 0 that sets the next one. The synthetic cases are
adapted from Week 12 of 2026, team 5, with made-up points and edge cases."""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import analyze  # noqa: E402
import espn_fetch  # noqa: E402

TEAM = 5
LAWRENCE, STROUD, COLEMAN, BURDEN = 1, 2, 3, 4
NAMES = {LAWRENCE: "Trevor Lawrence", STROUD: "C.J. Stroud", COLEMAN: "Jonah Coleman", BURDEN: "Luther Burden III"}
ROSTER = [{"player_id": pid, "name": NAMES[pid], "pos": pos, "slot": slot, "points": pts}
          for pid, pos, slot, pts in ((LAWRENCE, "QB", "QB", 20.0), (STROUD, "QB", "BENCH", 15.0),
                                      (COLEMAN, "RB", "FLEX", 12.7), (BURDEN, "WR", "BENCH", 5.0))]


def move(type_, date, started, benched, slot, period=None, team=TEAM):
    """One swap. No period means a capture from before the field was recorded."""
    items = [{"type": "LINEUP", "player_id": pid, "name": NAMES[pid], "from_slot": a, "to_slot": b}
             for pid, a, b in ((started, "BENCH", slot), (benched, slot, "BENCH"))]
    t = {"type": type_, "team_id": team, "date": date, "items": items}
    return t if period is None else {**t, "scoring_period": period}


def swaps(*moves, week=12):
    w = {"week": week, "transactions": sorted(moves, key=lambda t: t["date"])}
    return analyze.lineup_swaps(w, TEAM, ROSTER)


REAL = ("ROSTER", "2026-11-27T00:46:10.000Z", LAWRENCE, STROUD, "QB")
LATER = ("FUTURE_ROSTER", "2026-11-29T21:04:23.000Z", LAWRENCE, STROUD, "QB")


class LineupSwaps(unittest.TestCase):
    def test_a_later_weeks_edit_is_not_a_swap(self):
        self.assertEqual(swaps(move("FUTURE_ROSTER", "2026-11-29T21:02:11.000Z", COLEMAN, BURDEN, "FLEX", 13)), [])

    def test_a_later_weeks_edit_does_not_redate_the_real_swap(self):
        got = swaps(move(*REAL, 12), move(*LATER, 15))
        self.assertEqual([(s["started"], s["benched"], s["gain"], s["date"]) for s in got],
                         [("Trevor Lawrence", "C.J. Stroud", 5.0, REAL[1])])

    def test_a_later_weeks_edit_made_before_kickoff_is_still_not_a_swap(self):
        self.assertEqual(swaps(move("FUTURE_ROSTER", "2026-11-24T16:00:00.000Z", COLEMAN, BURDEN, "FLEX", 14)), [])

    def test_the_tuesday_rollover_is_not_this_weeks_swap(self):
        self.assertEqual(swaps(move("ROSTER", "2026-12-01T08:26:01.000Z", COLEMAN, BURDEN, "FLEX", 0)), [])

    def test_older_captures_without_a_period_fall_back_to_the_type(self):
        self.assertEqual([s["date"] for s in swaps(move(*REAL), move(*LATER))], [REAL[1]])

    def test_another_teams_moves_do_not_count(self):
        self.assertEqual(swaps(move(*REAL, 12, team=1)), [])


class CommittedWeeks(unittest.TestCase):
    """Real weeks where a later week's edit repeated a swap, or invented one."""

    def pairs(self, week_n, team_id):
        week = json.loads((ROOT / f"data/2026/week-{week_n:02d}/espn.json").read_text())
        roster = next(m[s]["lineup"] for m in week["matchups"] for s in ("home", "away")
                      if m[s]["team_id"] == team_id)
        return {(s["started"], s["benched"]): s["date"][:16] for s in analyze.lineup_swaps(week, team_id, roster)}

    def test_week_8_keeps_the_real_swap_and_its_date_but_not_the_later_weeks_edit(self):
        got = self.pairs(8, 1)
        self.assertEqual(got[("Josh Jacobs", "George Pickens")], "2026-10-27T14:55")
        self.assertNotIn(("Lamar Jackson", "Jared Goff"), got)

    def test_week_8_keeps_the_date_of_a_swap_repeated_for_a_later_week(self):
        # The same swap was set again on 2026-10-30, for Week 11
        self.assertEqual(self.pairs(8, 4)[("Jayden Daniels", "Brock Purdy")], "2026-10-29T03:47")


class CaptureShape(unittest.TestCase):
    def test_scoring_period_is_optional_so_older_captures_still_pass(self):
        shape = espn_fetch.SHAPE["transactions"]
        t = {"type": "ROSTER", "team_id": 5, "date": "2026-11-27T00:46:10.000Z", "bid": 0, "items": []}
        self.assertEqual(espn_fetch.shape_problems([t], shape), [])
        self.assertEqual(espn_fetch.shape_problems([{**t, "scoring_period": 12}], shape), [])
        self.assertTrue(espn_fetch.shape_problems([{**t, "scoring_period": "12"}], shape))


if __name__ == "__main__":
    unittest.main()
