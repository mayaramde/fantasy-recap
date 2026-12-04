"""season_payload's points-vs-projection numbers behind the Season story's projection ticks."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "site"))
import build  # noqa: E402


def facts(week, rows):
    ids = [t["team_id"] for t in build.LEAGUE["teams"]]
    teams = []
    for i, tid in enumerate(ids):
        pts, proj = rows.get(tid, (100.0, 100.0))
        opp = ids[i ^ 1]
        teams.append({"team_id": tid, "points": pts, "projected": proj, "opponent_id": opp,
                      "opponent_points": 90.0, "result": "W", "score_rank": 1, "points_left_on_bench": 0.0})
    return {"week": week, "teams": teams, "standings": [{"team_id": t, "wins": 1, "ties": 0} for t in ids]}


class SeasonProjection(unittest.TestCase):
    def setUp(self):
        self.tid = build.LEAGUE["teams"][0]["team_id"]

    def team(self, weeks):
        out = build.season_payload([facts(w, {self.tid: r}) for w, r in weeks], [])
        return next(t for t in out["standings"] if t["team_id"] == self.tid)

    def test_average_and_beats(self):
        t = self.team([(1, (130.0, 120.0)), (2, (100.0, 110.0)), (3, (125.0, 115.0))])
        self.assertEqual(t["weekly"][0]["projected"], 120.0)
        self.assertEqual(t["vs_proj"], 3.33)
        self.assertEqual((t["beat_proj"], t["proj_weeks"]), (2, 3))

    def test_zero_or_missing_projection_is_skipped(self):
        t = self.team([(1, (130.0, 0.0)), (2, (100.0, None)), (3, (125.0, 115.0))])
        self.assertEqual((t["vs_proj"], t["beat_proj"], t["proj_weeks"]), (10.0, 1, 1))

    def test_no_projections_at_all(self):
        t = self.team([(1, (130.0, None))])
        self.assertIsNone(t["vs_proj"])
        self.assertEqual(t["proj_weeks"], 0)

    def test_a_fraction_over_is_not_a_beat(self):
        t = self.team([(1, (120.3, 120.0))])
        self.assertEqual(t["beat_proj"], 0)


if __name__ == "__main__":
    unittest.main()
