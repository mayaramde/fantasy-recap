"""The two-week final: ESPN keeps it as one matchup period (16) over scoring periods 16 and 17.

Both captures must pick the week from ESPN's scoring period, find that week's games through
scheduleSettings.matchupPeriods, report this week's points with Week 16's banked as `carry`, and
call Week 16 done once ESPN moves past it. scripts/espn_fetch.py and scripts/capture.js are twins,
so every case here runs through both.
"""

import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "site"))
import analyze  # noqa: E402
import build  # noqa: E402
import espn_fetch  # noqa: E402

SETTINGS = {"scheduleSettings": {"matchupPeriods": {str(w): [w] for w in range(1, 16)} | {"16": [16, 17]}}}
STATUS_17 = {"currentMatchupPeriod": 16, "latestScoringPeriod": 17, "finalScoringPeriod": 17}


def player(pid, slot, points, projected):
    return {"lineupSlotId": {"RB": 2, "BENCH": 20}[slot], "playerPoolEntry": {"player": {
        "id": pid, "fullName": f"P{pid}", "defaultPositionId": 2, "proTeamId": 1,
        "stats": [{"statSourceId": 0, "scoringPeriodId": 17, "statSplitTypeId": 1, "appliedTotal": points, "appliedStats": {}},
                  {"statSourceId": 1, "scoringPeriodId": 17, "statSplitTypeId": 1, "appliedTotal": projected}]}}}


def espn_side(team, by, total, proj, entries):
    return {"teamId": team, "pointsByScoringPeriod": by, "totalPointsLive": total, "totalProjectedPointsLive": proj,
            "rosterForCurrentScoringPeriod": {"entries": entries}}


# Week 17, Sunday: the final banked 140.5 to 120.25 in Week 16; this week 30 to 12 so far.
BOX_17 = {"schedule": [
    {"id": 90, "matchupPeriodId": 15, "winner": "HOME", "playoffTierType": "WINNERS_BRACKET",
     "home": espn_side(6, {"15": 127.78}, 127.78, 127.78, []), "away": espn_side(5, {"15": 113.8}, 113.8, 113.8, [])},
    {"id": 91, "matchupPeriodId": 16, "winner": "UNDECIDED", "playoffTierType": "WINNERS_BRACKET",
     "home": espn_side(6, {"16": 140.5, "17": 30}, 170.5, 265.5, [player(1, "RB", 30, 25), player(2, "BENCH", 9, 8)]),
     "away": espn_side(2, {"16": 120.25, "17": 12}, 132.25, 250.25, [player(3, "RB", 12, 20)])},
]}


def fake_get(box):
    def get(url, headers=None):
        if "mBoxscore" in url:
            return box
        if "mSettings" in url:
            return {"settings": SETTINGS}
        if "mStatus" in url:
            return {"status": STATUS_17}
        return {}
    return get


def node_helpers(calls):
    """Run capture.js's espnHelpers() under node and return what each call gives back."""
    script = (ROOT / "scripts" / "capture.js").read_text()
    js = script + "\nconst H = espnHelpers();\nconst calls = " + json.dumps(calls) + ";\n" + \
        "console.log(JSON.stringify(calls.map(([f, args]) => H[f](...args))));"
    out = subprocess.run(["node", "-e", "globalThis.window = {};\n" + js], capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


class TwoWeekFinal(unittest.TestCase):
    def test_week_is_the_scoring_period_not_the_matchup_period(self):
        self.assertEqual(espn_fetch.week_of(STATUS_17), 17)
        self.assertEqual(espn_fetch.week_of({"currentMatchupPeriod": 12, "latestScoringPeriod": 12, "finalScoringPeriod": 17}), 12)
        self.assertEqual(espn_fetch.week_of({"latestScoringPeriod": 18, "finalScoringPeriod": 17}), 17)
        self.assertEqual(espn_fetch.week_of({"currentMatchupPeriod": 9}), 9)

    def test_matchup_period_of_a_week(self):
        self.assertEqual(espn_fetch._periods(SETTINGS, 17), (16, [16, 17]))
        self.assertEqual(espn_fetch._periods(SETTINGS, 16), (16, [16, 17]))
        self.assertEqual(espn_fetch._periods(SETTINGS, 9), (9, [9]))
        self.assertEqual(espn_fetch._periods(None, 9), (9, [9]))

    def test_week_totals_take_the_banked_week_back_off(self):
        lineup = [{"slot": "RB", "points": 30, "projected": 25}, {"slot": "BENCH", "points": 9, "projected": 8}]
        s = BOX_17["schedule"][1]["home"]
        # ESPN's totals run across both weeks: the starters' 30, and ESPN's projection less the 140.5
        self.assertEqual(espn_fetch._week_totals(s, [16], lineup, True), {"points": 30, "projected": 125, "carry": 140.5})
        # ESPN reports this week alone, even once it passes the banked week: totals as ESPN gave them
        alone = {**s, "totalPointsLive": 30, "totalProjectedPointsLive": 125}
        self.assertEqual(espn_fetch._week_totals(alone, [16], lineup, True), {"points": 30, "projected": 125, "carry": 140.5})
        big = [{"slot": "RB", "points": 125, "projected": 110}]
        late = {**s, "pointsByScoringPeriod": {"16": 120.25, "17": 125}, "totalPointsLive": 125, "totalProjectedPointsLive": 125}
        self.assertEqual(espn_fetch._week_totals(late, [16], big, True), {"points": 125, "projected": 125, "carry": 120.25})
        # Week 16 recaptured during Week 17: its own starters, their own projections
        self.assertEqual(espn_fetch._week_totals(s, [], lineup, True), {"points": 30, "projected": 25, "carry": 0})
        # A one-week matchup keeps ESPN's totals
        self.assertEqual(espn_fetch._week_totals(s, [], lineup), {"points": 170.5, "projected": 265.5, "carry": 0})

    def test_week_sixteen_is_complete_once_espn_moves_on(self):
        m = [{"winner": "UNDECIDED"}]
        self.assertFalse(espn_fetch.week_complete(m, 16, [16, 17], {"latestScoringPeriod": 16}))
        self.assertTrue(espn_fetch.week_complete(m, 16, [16, 17], {"latestScoringPeriod": 17}))
        self.assertFalse(espn_fetch.week_complete(m, 17, [16, 17], STATUS_17))
        self.assertTrue(espn_fetch.week_complete([{"winner": "HOME"}], 17, [16, 17], STATUS_17))
        self.assertFalse(espn_fetch.week_complete([], 12, [12], {}))

    def test_fetch_week_seventeen_finds_the_final(self):
        with mock.patch.object(espn_fetch, "_get", fake_get(BOX_17)), mock.patch.object(espn_fetch, "_pro_games", lambda w: {}):
            cap = espn_fetch.fetch_week(17)
        self.assertEqual(len(cap["matchups"]), 1)
        m = cap["matchups"][0]
        self.assertEqual((m["playoff_tier"], m["matchup_period"]), ("WINNERS_BRACKET", 16))
        self.assertEqual((m["home"]["points"], m["home"]["carry"], m["home"]["projected"]), (30, 140.5, 125))
        self.assertEqual((m["away"]["points"], m["away"]["carry"], m["away"]["projected"]), (12, 120.25, 130))
        self.assertFalse(cap["complete"])
        self.assertEqual(espn_fetch.shape_problems(cap), [])

    def test_week_sixteen_never_takes_the_finals_winner(self):
        box = {"schedule": [{**BOX_17["schedule"][1], "winner": "HOME"}]}
        with mock.patch.object(espn_fetch, "_get", fake_get(box)), mock.patch.object(espn_fetch, "_pro_games", lambda w: {}):
            cap = espn_fetch.fetch_week(16)
        self.assertEqual(cap["matchups"][0]["winner"], "UNDECIDED")
        self.assertTrue(cap["complete"])  # ESPN has moved on to Week 17
        with mock.patch.object(espn_fetch, "_get", fake_get(box)), mock.patch.object(espn_fetch, "_pro_games", lambda w: {}):
            self.assertEqual(espn_fetch.fetch_week(17)["matchups"][0]["winner"], "HOME")

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_capture_js_week_matches_fetch_week(self):
        """capture.js's whole captureWeek, against the same stubbed ESPN, gives fetch_week's matchups."""
        with mock.patch.object(espn_fetch, "_get", fake_get(BOX_17)), mock.patch.object(espn_fetch, "_pro_games", lambda w: {}):
            want = espn_fetch.fetch_week(17)
        script = (ROOT / "scripts" / "capture.js").read_text()
        stub = """
const BOX = %s, SETTINGS = %s, STATUS = %s;
let saved = null;
globalThis.window = {};
globalThis.fetch = async (url, opts = {}) => {
  const body = url.includes('127.0.0.1') ? (saved = JSON.parse(opts.body), {ok: true})
    : url.includes('mBoxscore') ? BOX : url.includes('mSettings') ? {settings: SETTINGS}
    : url.includes('mStatus') ? {status: STATUS} : url.includes('scoreboard') ? {events: []} : {};
  return {ok: true, status: 200, json: async () => body};
};
""" % (json.dumps(BOX_17), json.dumps(SETTINGS), json.dumps(STATUS_17))
        js = stub + script + "\nwindow.fantasyCapture([17]).then(() => console.log(JSON.stringify(saved)));"
        out = subprocess.run(["node", "-e", js], capture_output=True, text=True, check=True)
        got = json.loads(out.stdout)
        strip = lambda ms: [{k: v for k, v in m.items()} for m in ms]
        self.assertEqual(strip(got["matchups"]), strip(want["matchups"]))
        self.assertEqual(got["complete"], want["complete"])

    def test_margin_and_winner_count_both_weeks(self):
        """Week 17: Kyra 100 to Amie's 110, but 240.5 to 230.25 over the two weeks, and ESPN's W is Kyra's."""
        week = {"season": 2026, "week": 17, "captured_at": "x", "complete": True, "transactions": [], "teams": [],
                "matchups": [{"id": 1, "winner": "HOME",
                              "home": {"team_id": 6, "points": 100, "projected": 100, "carry": 140.5, "lineup": []},
                              "away": {"team_id": 2, "points": 110, "projected": 110, "carry": 120.25, "lineup": []}}]}
        facts = analyze.analyze(week, [week])
        by = {t["team_id"]: t for t in facts["teams"]}
        self.assertEqual((by[6]["result"], by[6]["margin"]), ("W", 10.25))
        self.assertEqual((by[2]["result"], by[2]["margin"]), ("L", -10.25))
        self.assertEqual(facts["league"]["closest_game"]["winner"], "Kyra")
        self.assertIn("Won 240.5-230.25 over the two weeks", build.lookback_card(by[6], facts["teams"], 17)["text"])
        # The page's game: both weeks together, with this week's own points beside them
        g = build.week_payload(facts, {}, live=True)["games"][0]
        self.assertEqual((g["winner"]["manager"], g["winner"]["points"], g["winner"]["week_points"], g["winner"]["carry"]),
                         ("Kyra", 240.5, 100, 140.5))
        self.assertEqual((g["loser"]["points"], g["loser"]["week_points"]), (230.25, 110))
        # Week 16 alone: nobody has won yet
        week16 = {**week, "week": 16, "matchups": [{"id": 1, "winner": "UNDECIDED",
                  "home": {"team_id": 6, "points": 140.5, "projected": 130, "carry": 0, "lineup": []},
                  "away": {"team_id": 2, "points": 120.25, "projected": 130, "carry": 0, "lineup": []}}]}
        facts16 = analyze.analyze(week16, [week16])
        by16 = {t["team_id"]: t for t in facts16["teams"]}
        self.assertEqual(by16[6]["result"], "-")
        self.assertIn("Leads", build.lookback_card(by16[6], facts16["teams"], 16)["text"])
        self.assertIn("Trails", build.lookback_card(by16[2], facts16["teams"], 16)["text"])

    @unittest.skipUnless(shutil.which("node"), "node not installed")
    def test_capture_js_twins_agree(self):
        lineup = [{"slot": "RB", "points": 30, "projected": 25}, {"slot": "BENCH", "points": 9, "projected": None}]
        s = BOX_17["schedule"][1]["home"]
        statuses = [STATUS_17, {"currentMatchupPeriod": 12, "latestScoringPeriod": 12, "finalScoringPeriod": 17},
                    {"latestScoringPeriod": 18, "finalScoringPeriod": 17}, {"currentMatchupPeriod": 9}]
        totals = [[s, [16], lineup, True], [s, [], lineup, True], [s, [], lineup, False],
                  [{**s, "totalPointsLive": 30, "totalProjectedPointsLive": 125}, [16], lineup, True],
                  [{**s, "totalPointsLive": None}, [16], lineup, True]]
        done = [[[{"winner": "UNDECIDED"}], 16, [16, 17], {"latestScoringPeriod": 16}],
                [[{"winner": "UNDECIDED"}], 16, [16, 17], {"latestScoringPeriod": 17}],
                [[{"winner": "HOME"}], 17, [16, 17], STATUS_17], [[], 12, [12], {}]]
        calls = [["weekOf", [x]] for x in statuses] + [["periodsOf", [SETTINGS, w]] for w in (17, 16, 9)] + \
            [["periodsOf", [None, 9]]] + [["weekTotals", a] for a in totals] + [["weekComplete", a] for a in done]
        got = node_helpers(calls)
        want = [espn_fetch.week_of(x) for x in statuses] + [list(espn_fetch._periods(SETTINGS, w)) for w in (17, 16, 9)] + \
            [list(espn_fetch._periods(None, 9))] + [espn_fetch._week_totals(*a) for a in totals] + \
            [espn_fetch.week_complete(*a) for a in done]
        self.assertEqual(got, want)


if __name__ == "__main__":
    unittest.main()
