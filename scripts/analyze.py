"""Turn captured ESPN weeks into the facts every recap callout is built on.

Reads  data/<season>/week-NN/espn.json (from scripts/capture.js)
Writes data/<season>/week-NN/facts.json

Every number in a recap should trace back to a field here.

Usage: python3 scripts/analyze.py [--season 2026] [--week N]   (default: all captured weeks)
"""

import argparse
import json
import urllib.request
from itertools import combinations
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LEAGUE = json.loads((ROOT / "league.json").read_text())
MANAGER = {t["team_id"]: t["manager"].split(" (")[0] for t in LEAGUE["teams"]}
TEAM_NAME = {t["team_id"]: t["team_name"] for t in LEAGUE["teams"]}

# Starting slots and which positions can fill them
SLOTS = [("QB", {"QB"}), ("RB", {"RB"}), ("RB", {"RB"}), ("WR", {"WR"}), ("WR", {"WR"}),
         ("TE", {"TE"}), ("FLEX", {"RB", "WR", "TE"}), ("DST", {"DST"}), ("K", {"K"})]
STARTING = {"QB", "RB", "WR", "TE", "FLEX", "DST", "K"}
SLOT_OK = {"QB": {"QB"}, "RB": {"RB"}, "WR": {"WR"}, "TE": {"TE"},
           "FLEX": {"RB", "WR", "TE"}, "DST": {"DST"}, "K": {"K"}}

NAME_CACHE = ROOT / "data" / "player_names.json"

# ---------- how a player earned his points ----------
# ESPN's fantasy API reports a week as numbered stat ids (the ids the espn-api project
# documents), and the capture keeps its own points for each one, so these are ESPN's
# numbers under this league's scoring, not a recalculation. Only the stats this league can
# actually score are named; anything else that carried points is reported as "other
# scoring" rather than guessed at, so the rows always add up to the player's total.
# (label, singular unit, plural unit). A unit of None is a one-off the label already
# describes ("Shutout"), so no count is shown.
STAT_NAMES = {
    0: ("Pass attempts", "attempt", "attempts"),
    1: ("Completions", "completion", "completions"),
    3: ("Passing yards", "yard", "yards"),
    4: ("Passing touchdowns", "TD", "TDs"),
    19: ("Two-point pass", None, None),
    20: ("Interceptions thrown", "pick", "picks"),
    23: ("Carries", "carry", "carries"),
    24: ("Rushing yards", "yard", "yards"),
    25: ("Rushing touchdowns", "TD", "TDs"),
    26: ("Two-point run", None, None),
    41: ("Catches", "catch", "catches"),
    42: ("Receiving yards", "yard", "yards"),
    43: ("Receiving touchdowns", "TD", "TDs"),
    44: ("Two-point catch", None, None),
    53: ("Catches", "catch", "catches"),
    58: ("Targets", "target", "targets"),
    61: ("Receiving yards", "yard", "yards"),
    62: ("Two-point conversions", "conversion", "conversions"),
    63: ("Fumble recovered for a touchdown", None, None),
    64: ("Sacked", "time", "times"),
    68: ("Fumbles", "fumble", "fumbles"),
    72: ("Fumbles lost", "fumble", "fumbles"),
    73: ("Turnovers", "turnover", "turnovers"),
    74: ("Field goals from 50+", "kick", "kicks"),
    76: ("Misses from 50+", "kick", "kicks"),
    77: ("Field goals from 40–49", "kick", "kicks"),
    79: ("Misses from 40–49", "kick", "kicks"),
    80: ("Field goals inside 40", "kick", "kicks"),
    82: ("Misses inside 40", "kick", "kicks"),
    83: ("Field goals", "kick", "kicks"),
    84: ("Field goal attempts", "attempt", "attempts"),
    85: ("Missed field goals", "kick", "kicks"),
    86: ("Extra points", "kick", "kicks"),
    87: ("Extra point attempts", "attempt", "attempts"),
    88: ("Missed extra points", "kick", "kicks"),
    89: ("Shutout", None, None),
    90: ("Held them to 1–6 points", None, None),
    91: ("Held them to 7–13 points", None, None),
    92: ("Held them to 14–17 points", None, None),
    93: ("Blocked kick returned for a touchdown", None, None),
    94: ("Defensive touchdowns", "TD", "TDs"),
    95: ("Interceptions", "pick", "picks"),
    96: ("Fumbles recovered", "fumble", "fumbles"),
    97: ("Blocked kicks", "block", "blocks"),
    98: ("Safeties", "safety", "safeties"),
    99: ("Sacks", "sack", "sacks"),
    101: ("Kickoff return touchdowns", "TD", "TDs"),
    102: ("Punt return touchdowns", "TD", "TDs"),
    103: ("Interception returned for a touchdown", "TD", "TDs"),
    104: ("Fumble returned for a touchdown", "TD", "TDs"),
    105: ("Defensive and return touchdowns", "TD", "TDs"),
    106: ("Forced fumbles", "fumble", "fumbles"),
    120: ("Points allowed", "point", "points"),
    121: ("Gave up 18–21 points", None, None),
    122: ("Gave up 22–27 points", None, None),
    123: ("Gave up 28–34 points", None, None),
    124: ("Gave up 35–45 points", None, None),
    125: ("Gave up 46+ points", None, None),
    127: ("Yards allowed", "yard", "yards"),
    128: ("Held them under 100 yards", None, None),
    129: ("Held them to 100–199 yards", None, None),
    130: ("Held them to 200–299 yards", None, None),
    131: ("Held them to 300–349 yards", None, None),
    132: ("Held them to 350–399 yards", None, None),
    133: ("Gave up 400–449 yards", None, None),
    134: ("Gave up 450–499 yards", None, None),
    135: ("Gave up 500–549 yards", None, None),
    136: ("Gave up 550+ yards", None, None),
    201: ("Field goals from 60+", "kick", "kicks"),
    203: ("Misses from 60+", "kick", "kicks"),
    205: ("Two-point return", None, None),
    206: ("Two-point return", None, None),
}

# One touchdown each, picked so none is counted twice: a defense's 94 already covers the
# interception and fumble returns ESPN also reports as 103 and 104, and 105 covers every
# defensive and return touchdown at once, so neither is added here.
TD_STATS = {4, 25, 43, 63, 93, 94, 101, 102}


def _count(x):
    """A stat value as it reads in a sentence: 112, not 112.0."""
    return f"{x:g}" if isinstance(x, (int, float)) else ""


def scoring_lines(player):
    """ESPN's scoring for one player's week, in words.

    One row per stat that earned (or cost) points, plus the attempts and targets that
    explain them. Returns None for a week captured before capture.js recorded any of this,
    which the site shows as "no breakdown" rather than as a blank week. Any scoring stat
    this file can't name is folded into a single "Other scoring" row, along with any gap
    between the rows and ESPN's total for him, so the rows always add up.
    """
    lines = player.get("scoring")
    if lines is None:
        return None
    rows, other = [], 0.0
    for ln in lines:
        name = STAT_NAMES.get(ln["stat"])
        if name is None:
            other += ln["points"]
            continue
        label, singular, plural = name
        value = ln["value"]
        rows.append({"label": label,
                     "value": _count(value) if singular and value is not None else "",
                     "points": ln["points"]})
    other = round(other + player["points"] - sum(ln["points"] for ln in lines), 2)
    if abs(other) >= 0.01:
        rows.append({"label": "Other scoring", "value": "", "points": other})
    return rows


def touchdowns(player):
    """How many touchdowns his stat line carries, or None if the week has no stat line."""
    lines = player.get("scoring")
    if lines is None:
        return None
    return int(sum(ln["value"] or 0 for ln in lines if ln["stat"] in TD_STATS))


def player_row(player, **extra):
    """One roster row for facts.json: the captured fields with ESPN's raw stat ids traded
    for the same week in words, plus whatever the caller adds."""
    row = {k: v for k, v in player.items() if k != "scoring"}
    lines = scoring_lines(player)
    if lines is not None:
        row["scoring_lines"] = lines
        row["touchdowns"] = touchdowns(player)
    return dict(row, **extra)


# ESPN serves every athlete's photo from one public CDN path, keyed by the same player id
# the fantasy API uses. A D/ST has no photo, so it gets its team's logo instead: its
# fantasy player id is -16000 minus the pro team id, so go by pro_team_id.
HEADSHOT_URL = "https://a.espncdn.com/i/headshots/nfl/players/full/{}.png"
TEAM_LOGO_URL = "https://a.espncdn.com/i/teamlogos/nfl/500/{}.png"
PRO_TEAM_ABBR = {
    1: "atl", 2: "buf", 3: "chi", 4: "cin", 5: "cle", 6: "dal", 7: "den", 8: "det",
    9: "gb", 10: "ten", 11: "ind", 12: "kc", 13: "lv", 14: "lar", 15: "mia", 16: "min",
    17: "ne", 18: "no", 19: "nyg", 20: "nyj", 21: "phi", 22: "ari", 23: "pit", 24: "lac",
    25: "sf", 26: "sea", 27: "tb", 28: "wsh", 29: "car", 30: "jax", 33: "bal", 34: "hou",
}


def team_abbr(player):
    """The player's NFL team as ESPN writes it ("buf"), or None for a free agent."""
    return PRO_TEAM_ABBR.get(player.get("pro_team_id"))


def team_logo(player):
    """The player's NFL team logo, or None for a free agent or a team we can't name."""
    abbr = team_abbr(player)
    return TEAM_LOGO_URL.format(abbr) if abbr else None


def headshot(player):
    """Photo URL for a player, team logo for a D/ST, None when we can't name the team.

    ESPN 404s players it has no photo for yet (rookies, practice-squad call-ups), so the
    site falls back to a silhouette on image error rather than checking each URL here.
    """
    if player["pos"] == "DST":
        return team_logo(player)
    return HEADSHOT_URL.format(player["player_id"])


# ---------- player names (ESPN public athlete API, cached) ----------

def resolve_names(weeks):
    cache = json.loads(NAME_CACHE.read_text()) if NAME_CACHE.exists() else {}
    changed = False
    for w in weeks:
        for t in w["transactions"]:
            for i in t["items"]:
                if not i["name"].startswith(("Player ", "DST ")):
                    continue
                pid = str(i["player_id"])
                if pid not in cache:
                    try:
                        url = f"https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/{pid}"
                        with urllib.request.urlopen(url, timeout=10) as r:
                            cache[pid] = json.load(r)["athlete"]["displayName"]
                        changed = True
                    except Exception:  # noqa: BLE001 - leave the placeholder name
                        continue
                i["name"] = cache[pid]
    if changed:
        try:
            NAME_CACHE.write_text(json.dumps(cache, indent=1, sort_keys=True) + "\n")
        except OSError:
            # /api/live runs this on Vercel, where the bundle is read-only. Losing the
            # cache write there only costs a repeat lookup on the next cold start.
            pass


# ---------- lineup math ----------

def optimal_lineup(roster):
    """Best possible starting lineup from the non-IR roster, by actual points."""
    pool = [p for p in roster if p["slot"] != "IR"]
    # Fill fixed slots greedily by position, then FLEX from leftovers. With one
    # FLEX this is exact: FLEX takes the best remaining RB/WR/TE.
    used, picks = set(), []
    for slot, ok in SLOTS:
        if slot == "FLEX":
            continue
        cands = sorted((p for p in pool if p["pos"] in ok and p["player_id"] not in used),
                       key=lambda p: p["points"], reverse=True)
        if cands:
            used.add(cands[0]["player_id"])
            picks.append((slot, cands[0]))
    flex = sorted((p for p in pool if p["pos"] in SLOT_OK["FLEX"] and p["player_id"] not in used),
                  key=lambda p: p["points"], reverse=True)
    if flex:
        picks.append(("FLEX", flex[0]))
    best_total = round(sum(p["points"] for _, p in picks), 2)
    best = [{"slot": s, "name": p["name"], "points": p["points"]} for s, p in picks]
    return best_total, best


def worst_bench_call(roster):
    """Single benched player who most outscored a starter they could have replaced."""
    starters = [p for p in roster if p["slot"] in STARTING]
    bench = [p for p in roster if p["slot"] == "BENCH"]
    worst = None
    for b in bench:
        for s in starters:
            if b["pos"] in SLOT_OK[s["slot"]]:
                gap = round(b["points"] - s["points"], 2)
                if gap > 0 and (worst is None or gap > worst["gap"]):
                    worst = {"benched": b["name"], "benched_points": b["points"], "benched_projected": b["projected"],
                             "started": s["name"], "started_points": s["points"], "started_projected": s["projected"],
                             "slot": s["slot"], "gap": gap}
    return worst


# ---------- transactions ----------

def target_week(t, logged_week):
    """ESPN's scoring period for a lineup move: the week whose lineup it changes, or 0
    (returned as is, not a week) for the Tuesday rollover into the next week.

    ESPN files a move under the week it was made in (`logged_week`), and a FUTURE_ROSTER move
    always changes a later one. Captures from before the period was recorded only have the
    type to go on: FUTURE_ROSTER gives None, and ROSTER gives the logged week. That includes
    rollovers, which start from the final lineup, so lineup_swaps' "stuck" check drops them.
    """
    period = t.get("scoring_period")
    if period is not None:
        return period
    return logged_week if t["type"] == "ROSTER" else None


def lineup_swaps(week, team_id, roster):
    """Pair same-transaction lineup moves (X in, Y out) and score the decision.

    Only moves made during this week, to this week's lineup, count: an edit made in an earlier
    week is left out on purpose, since it may have been replaced before the week began or just
    undo a bye. And only swaps that stuck: X must be starting and Y benched in the final lineup.
    """
    points_by_id = {p["player_id"]: p["points"] for p in roster}
    pos_by_id = {p["player_id"]: p["pos"] for p in roster}
    final_slot = {p["player_id"]: p["slot"] for p in roster}
    swaps = []
    for t in week["transactions"]:
        if t["type"] not in ("ROSTER", "FUTURE_ROSTER") or t["team_id"] != team_id:
            continue
        if target_week(t, week["week"]) != week["week"]:
            continue
        ins = [i for i in t["items"] if i["type"] == "LINEUP" and i["to_slot"] in STARTING and i["from_slot"] == "BENCH"]
        outs = [i for i in t["items"] if i["type"] == "LINEUP" and i["from_slot"] in STARTING and i["to_slot"] == "BENCH"]
        for i in ins:
            o = next((o for o in outs if o["from_slot"] == i["to_slot"]), None)
            if not o or i["player_id"] not in points_by_id or o["player_id"] not in points_by_id:
                continue
            if final_slot[i["player_id"]] not in STARTING or final_slot[o["player_id"]] != "BENCH":
                continue
            gain = round(points_by_id[i["player_id"]] - points_by_id[o["player_id"]], 2)
            swaps.append({"date": t["date"], "started": i["name"], "started_points": points_by_id[i["player_id"]],
                          "started_pos": pos_by_id[i["player_id"]],
                          "benched": o["name"], "benched_points": points_by_id[o["player_id"]],
                          "benched_pos": pos_by_id[o["player_id"]],
                          "slot": i["to_slot"], "gain": gain})
    # Keep only the final state per player pair if they flip-flopped
    seen, final = set(), []
    for s in reversed(swaps):
        key = frozenset((s["started"], s["benched"]))
        if key not in seen:
            seen.add(key)
            final.append(s)
    return list(reversed(final))


def season_adds(weeks_upto):
    """Players each team added via waivers/free agency, and when."""
    adds = {}
    for w in weeks_upto:
        for t in w["transactions"]:
            if t["type"] not in ("FREEAGENT", "WAIVER"):
                continue
            for i in t["items"]:
                if i["type"] == "ADD":
                    adds[(t["team_id"], i["player_id"])] = {"week_added": w["week"], "type": t["type"],
                                                            "date": t["date"], "bid": t["bid"]}
    return adds


def season_drops(weeks_upto):
    drops = {}
    for w in weeks_upto:
        for t in w["transactions"]:
            for i in t["items"]:
                if i["type"] == "DROP":
                    drops[i["player_id"]] = {"team_id": t["team_id"], "week_dropped": w["week"], "name": i["name"]}
    return drops


# ---------- main per-week analysis ----------

def yet_to_play(p):
    """Is this player's NFL game still ahead of him? With game states captured that is
    exactly 'pre'; without them, an unplayed starter is the best guess available."""
    if p.get("game_state"):
        return p["game_state"] == "pre"
    return not p["played"]


def remaining_projection(starters):
    """ESPN's projection for what the lineup has yet to score: a full projection for every
    starter whose game is ahead, what is left of it for one mid-game, nothing once his game
    is over. ESPN's own team projection is not this (it is not 'points so far + remaining'),
    so the Live page's 'still to come' meter is built from the players instead."""
    total = 0.0
    for p in starters:
        proj = p.get("projected") or 0
        state = p.get("game_state")
        if state == "in":
            total += max(proj - (p.get("points") or 0), 0)
        elif state == "pre" or (not state and not p.get("played")):
            total += proj
    return round(total, 2)


def analyze(week, history):
    """history: all captured weeks up to and including this one, in order."""
    rosters, teams = {}, []
    for m in week["matchups"]:
        for side, other in (("home", "away"), ("away", "home")):
            s, o = m[side], m[other]
            rosters[s["team_id"]] = s["lineup"]
            won = (m["winner"] == side.upper())
            teams.append({"team_id": s["team_id"], "points": s["points"], "projected": s["projected"],
                          "opponent_id": o["team_id"], "opponent_points": o["points"],
                          "result": "W" if won else ("T" if m["winner"] == "TIE" else ("L" if m["winner"] in ("HOME", "AWAY") else "-")),
                          # Over the whole matchup: the two-week final is decided on both weeks'
                          # points, so its margin (and ESPN's W/L) counts what each side banked
                          "margin": round(s["points"] + (s.get("carry") or 0) - o["points"] - (o.get("carry") or 0), 2),
                          "opponent_carry": o.get("carry") or 0,
                          # ESPN's in-week estimate of the final score (points so far + remaining projections)
                          "live_projection": s["projected"], "win_probability": s.get("win_probability"),
                          # The two-week final: points banked in its first week, and ESPN's bracket tier
                          "carry": s.get("carry") or 0, "playoff_tier": m.get("playoff_tier")})

    ranked = sorted(teams, key=lambda t: t["points"], reverse=True)
    for rank, t in enumerate(ranked, 1):
        t["score_rank"] = rank

    adds = season_adds(history)
    drops = season_drops(history)
    owner_of = {p["player_id"]: tid for tid, r in rosters.items() for p in r}
    all_players = {p["player_id"]: p for r in rosters.values() for p in r}

    for t in teams:
        r = rosters[t["team_id"]]
        opt_total, opt = optimal_lineup(r)
        t["manager"] = MANAGER[t["team_id"]]
        t["team_name"] = TEAM_NAME[t["team_id"]]
        t["optimal_points"] = opt_total
        t["points_left_on_bench"] = round(opt_total - t["points"], 2)
        t["would_have_won_with_optimal"] = (t["result"] == "L" and
                                            opt_total + t["carry"] > t["opponent_points"] + t["opponent_carry"])
        t["worst_bench_call"] = worst_bench_call(r)
        t["lineup_swaps"] = lineup_swaps(week, t["team_id"], r)
        # The box score shows each player's NFL team as its logo, so carry it here with the
        # other ESPN CDN URLs rather than rebuilding the path in the site.
        t["starters"] = [player_row(p, beat_projection=round(p["points"] - (p["projected"] or 0), 2),
                                    logo=team_logo(p), team=(team_abbr(p) or "").upper() or None)
                         for p in r if p["slot"] in STARTING]
        # ESPN drops the team projection once games are final; rebuild it from starters
        t["projected"] = round(sum(p["projected"] or 0 for p in t["starters"]), 2)
        t["bench"] = [player_row(p, logo=team_logo(p), team=(team_abbr(p) or "").upper() or None)
                      for p in r if p["slot"] in ("BENCH", "IR")]
        # Where her starters stand right now. "Playing" is on the field this minute,
        # "yet to play" is kickoff still ahead, and the two never count the same player,
        # so a live strip can show both. A capture with no NFL game states (the public
        # scoreboard is best effort) falls back to "has he put up a stat yet".
        t["playing_now"] = sum(1 for p in t["starters"] if p.get("game_state") == "in")
        t["yet_to_play"] = sum(1 for p in t["starters"] if yet_to_play(p))
        t["remaining_projection"] = remaining_projection([p for p in r if p["slot"] in STARTING])
        t["zero_point_starters"] = [p["name"] for p in r if p["slot"] in STARTING and (not p["played"] or p["points"] == 0)]
        t["pickups_started"] = [dict(name=p["name"], points=p["points"], slot=p["slot"], **adds[(t["team_id"], p["player_id"])])
                                for p in r if p["slot"] in STARTING and (t["team_id"], p["player_id"]) in adds]

    # Players this team dropped earlier who scored for someone else this week
    dropped_regrets = []
    for pid, d in drops.items():
        if pid in owner_of and owner_of[pid] != d["team_id"]:
            p = all_players[pid]
            if p["slot"] in STARTING:
                dropped_regrets.append({"name": p["name"], "points": p["points"], "dropped_by": MANAGER[d["team_id"]],
                                        "week_dropped": d["week_dropped"], "now_with": MANAGER[owner_of[pid]]})
    dropped_regrets.sort(key=lambda x: x["points"], reverse=True)

    starters = [dict(s, manager=t["manager"]) for t in teams for s in t["starters"]]
    # The middle of the pack: the one team on the middle rank, or (even league) the two
    # straddling it. Their midpoint is the median every "beat the league" stat below uses.
    mid_teams = ranked[(len(ranked) - 1) // 2: len(ranked) // 2 + 1]
    median = round(sum(t["points"] for t in mid_teams) / len(mid_teams), 2)
    games = [(a, b) for a, b in combinations(teams, 2) if a["opponent_id"] == b["team_id"]]

    league = {
        "high_score": {k: ranked[0][k] for k in ("manager", "points", "score_rank")},
        "low_score": {k: ranked[-1][k] for k in ("manager", "points", "score_rank")},
        "median_score": median,
        "mid_pack": {"teams": [{k: t[k] for k in ("manager", "points", "score_rank")} for t in mid_teams],
                     "points": median},
        "closest_game": min(({"winner": w["manager"], "loser": l["manager"], "margin": abs(w["margin"])}
                             for a, b in games for w, l in [(a, b) if a["margin"] > 0 else (b, a)]),
                            key=lambda g: g["margin"]),
        "biggest_blowout": max(({"winner": w["manager"], "loser": l["manager"], "margin": abs(w["margin"])}
                                for a, b in games for w, l in [(a, b) if a["margin"] > 0 else (b, a)]),
                               key=lambda g: g["margin"]),
        "bad_luck_losses": [{"manager": t["manager"], "points": t["points"], "score_rank": t["score_rank"]}
                            for t in teams if t["result"] == "L" and t["points"] > median],
        "lucky_wins": [{"manager": t["manager"], "points": t["points"], "score_rank": t["score_rank"]}
                       for t in teams if t["result"] == "W" and t["points"] < median],
        "top_performers": [{**{k: s[k] for k in ("name", "manager", "pos", "slot", "points", "projected")},
                            "headshot": headshot(s),
                            "logo": None if s["pos"] == "DST" else team_logo(s),
                            "team": None if s["pos"] == "DST" else (team_abbr(s) or "").upper() or None}
                           for s in sorted(starters, key=lambda s: s["points"], reverse=True)[:5]],
        "biggest_busts": [{k: s[k] for k in ("name", "manager", "slot", "points", "projected", "beat_projection")}
                          for s in sorted(starters, key=lambda s: s["beat_projection"])[:5]],
        "biggest_surprises": [{k: s[k] for k in ("name", "manager", "slot", "points", "projected", "beat_projection")}
                              for s in sorted(starters, key=lambda s: s["beat_projection"], reverse=True)[:5]],
        "most_points_left_on_bench": sorted(({"manager": t["manager"], "points_left": t["points_left_on_bench"],
                                              "would_have_won": t["would_have_won_with_optimal"]} for t in teams),
                                            key=lambda x: x["points_left"], reverse=True),
        "best_pickups": sorted(({**p, "manager": t["manager"]} for t in teams for p in t["pickups_started"]),
                               key=lambda p: p["points"], reverse=True),
        "best_lineup_calls": sorted(({**s, "manager": t["manager"]} for t in teams for s in t["lineup_swaps"] if s["gain"] > 0),
                                    key=lambda s: s["gain"], reverse=True),
        "worst_lineup_calls": sorted(({**s, "manager": t["manager"]} for t in teams for s in t["lineup_swaps"] if s["gain"] < 0),
                                     key=lambda s: s["gain"]),
        "dropped_and_regretted": dropped_regrets,
    }

    # Standings through this week, rebuilt from results
    standings = {tid: {"manager": MANAGER[tid], "team_name": TEAM_NAME[tid], "wins": 0, "losses": 0, "ties": 0,
                       "points_for": 0.0, "points_against": 0.0} for tid in MANAGER}
    for w in history:
        for m in w["matchups"]:
            for side, other in (("home", "away"), ("away", "home")):
                st = standings[m[side]["team_id"]]
                st["points_for"] = round(st["points_for"] + m[side]["points"], 2)
                st["points_against"] = round(st["points_against"] + m[other]["points"], 2)
                if m["winner"] == side.upper():
                    st["wins"] += 1
                elif m["winner"] == "TIE":
                    st["ties"] += 1
                elif m["winner"] in ("HOME", "AWAY"):
                    st["losses"] += 1
    table = sorted(({"team_id": k, **v} for k, v in standings.items()),
                   key=lambda s: (s["wins"] + 0.5 * s["ties"], s["points_for"]), reverse=True)

    return {"season": week["season"], "week": week["week"], "complete": week["complete"],
            "captured_at": week["captured_at"], "league": league, "teams": teams, "standings": table}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--season", type=int, default=LEAGUE["season"])
    ap.add_argument("--week", type=int)
    args = ap.parse_args()

    season_dir = ROOT / "data" / str(args.season)
    weeks = [json.loads(p.read_text()) for p in sorted(season_dir.glob("week-*/espn.json"))]
    weeks.sort(key=lambda w: w["week"])
    resolve_names(weeks)

    for i, w in enumerate(weeks):
        if args.week and w["week"] != args.week:
            continue
        facts = analyze(w, weeks[: i + 1])
        out = season_dir / f"week-{w['week']:02d}" / "facts.json"
        out.write_text(json.dumps(facts, indent=1, ensure_ascii=False) + "\n")
        flag = "" if w["complete"] else "  (week not final)"
        print(f"week {w['week']}: {out.relative_to(ROOT)}{flag}")


if __name__ == "__main__":
    main()
