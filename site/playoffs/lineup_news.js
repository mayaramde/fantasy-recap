/* The news that changes a lineup, from the live payload alone (LIVE.games), so it redraws on every
   /api/live refresh. Pure arithmetic over ESPN's rows: a card exists only because ESPN lists a
   designation (row.injury, its plain-words label) or projects a starter for zero; nothing is inferred.
   Tested with `node --test tests/playoffs/*.test.js`; site/build.py inlines it after decider.js. */

// In the page decider.js is inlined first and its functions are globals; under node, require it.
const poD = (typeof module !== 'undefined' && typeof require === 'function')
  ? require('./decider.js') : { poValue, poSides, poRound };

const PO_OUT = new Set(['Out', 'On IR', 'Suspended']);
const PO_FLEX = new Set(['RB', 'WR', 'TE']);
const PO_ZERO = 'ESPN projects him for zero.';
const PO_NOBODY = 'Nobody on her bench can fill this spot.';

// 0 out (Out, On IR, Suspended), 1 projected 0.0 before kickoff, 2 doubtful, 3 questionable and the rest.
function poRank(p) {
  if (PO_OUT.has(p.injury)) return 0;
  if (p.projected === 0) return 1;
  if (p.injury === 'Doubtful') return 2;
  return 3;
}

const poFits = (slot, pos) => slot === pos || (slot === 'FLEX' && PO_FLEX.has(pos));

// The best bench player who can take this slot: healthy (no ESPN designation), not on bye, game not
// started, with a projection. Null when nobody fits.
function poReplacement(slot, bench) {
  const ok = (bench || []).filter((b) => b.slot !== 'IR' && !b.injury && !b.bye && b.state === 'pre'
    && typeof b.projected === 'number' && poFits(slot, b.pos));
  return ok.sort((x, y) => y.projected - x.projected)[0] || null;
}

// The four teams in this week's semifinals, from season.playoffs.bracket.what_if.
const poSemiTeams = (whatIf) => ((whatIf && whatIf.semis) || []).flatMap((g) => (g.teams || []).map((t) => t.team_id));

/* lineupNews(games, alive) -> {cards, injured}

   cards: one per starter on a team in `alive` (all teams when omitted) whose game hasn't kicked off and who
     has an ESPN designation, or is projected 0.0 without a bye. Each carries
       reason       ESPN's label ("Questionable"), or "ESPN projects him for zero." with no designation
       replacement  the best healthy bench player who fits his slot, or null (then `nobody` says so)
       cost         his projection minus the replacement's (his whole projection when nobody fits; below
                    zero when the bench player is projected higher)
       margin       her projected margin over her opponent if he sits and the replacement plays:
                    {leader, by, mine} with `mine` signed from her side
     ordered out, projected 0, doubtful, questionable, then by cost, biggest first.
   injured: every bench and IR player on those teams with an ESPN designation, out first, then by projection. */
function lineupNews(games, alive) {
  const want = alive && alive.length ? new Set(alive) : null;
  const cards = [], injured = [];
  for (const g of Array.isArray(games) ? games : []) {
    let sides;
    try { sides = poD.poSides(g); } catch { continue; }
    if (!sides.every((s) => s && typeof s.team_id === 'number')) continue;
    const total = {};
    for (const s of sides) total[s.team_id] = (s.starters || []).reduce((a, p) => a + (poD.poValue(p) || 0), 0);
    for (const s of sides) {
      if (want && !want.has(s.team_id)) continue;
      const opp = sides.find((o) => o !== s);
      for (const p of s.starters || []) {
        if (!p || p.state !== 'pre' || p.bye) continue;
        if (!p.injury && p.projected !== 0) continue;
        const proj = typeof p.projected === 'number' ? p.projected : 0;
        const r = poReplacement(p.slot, s.bench);
        const sub = r ? r.projected : 0;
        const mine = poD.poRound(total[s.team_id] - proj + sub - total[opp.team_id]);
        cards.push({
          team_id: s.team_id, manager: s.manager, opponent_id: opp.team_id,
          player: { player_id: p.player_id, name: p.name, pos: p.pos, slot: p.slot, team: p.team, kickoff: p.kickoff, projected: proj },
          status: p.injury || null, injury_type: p.injury_type || null, injury_return: p.injury_return || null,
          reason: p.injury || PO_ZERO, rank: poRank(p),
          replacement: r ? { player_id: r.player_id, name: r.name, pos: r.pos, projected: r.projected } : null,
          nobody: r ? null : PO_NOBODY,
          cost: poD.poRound(proj - sub),
          margin: { leader: mine > 0 ? s.team_id : mine < 0 ? opp.team_id : null, by: Math.abs(mine), mine },
        });
      }
      for (const p of s.bench || []) {
        if (!p || !p.injury) continue;
        injured.push({ team_id: s.team_id, manager: s.manager, player_id: p.player_id, name: p.name, pos: p.pos,
          slot: p.slot, team: p.team, status: p.injury, injury_type: p.injury_type || null,
          injury_return: p.injury_return || null, projected: typeof p.projected === 'number' ? p.projected : null,
          rank: PO_OUT.has(p.injury) ? 0 : p.injury === 'Doubtful' ? 2 : 3 });
      }
    }
  }
  cards.sort((a, b) => a.rank - b.rank || b.cost - a.cost || a.player.name.localeCompare(b.player.name));
  injured.sort((a, b) => a.rank - b.rank || (b.projected || 0) - (a.projected || 0) || a.name.localeCompare(b.name));
  return { cards, injured };
}

if (typeof module !== 'undefined') module.exports = { lineupNews, poReplacement, poSemiTeams, poRank, PO_ZERO, PO_NOBODY };
