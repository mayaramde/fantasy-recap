/* Who a playoff matchup comes down to, from the live payload alone (LIVE.games and LIVE.advice), so it
   re-picks itself on every /api/live refresh. Pure arithmetic over ESPN's numbers: nothing here is
   written at runtime except the fixed sentence each result type fills in with a name, a day or a margin.
   Tested with `node --test tests/playoffs/*.test.js`; site/build.py inlines it into the page.

   A starter's value is what he is expected to finish with: his final points once his game is over, his
   points plus what is left of his projection while it is on (scripts/analyze.py's remaining_projection
   convention), his projection before kickoff. Starters are grouped into windows by kickoff in Pacific
   time (a day plus morning, afternoon or night), so any week's schedule works, Christmas included. */

const PO_TZ = 'America/Los_Angeles';
const PO_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const PO_PARTS = ['morning', 'afternoon', 'night'];
const poRound = (x) => Math.round(x * 100) / 100;
const poFmt = (x) => poRound(x).toFixed(2);

// A kickoff as Pacific wall-clock parts: {date: 'YYYY-MM-DD', dow, hour, minute}. Null if unreadable.
function poPacific(iso) {
  const t = typeof iso === 'string' ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: PO_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(t))) parts[p.type] = p.value;
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, dow: new Date(`${date}T12:00:00Z`).getUTCDay(), hour: Number(parts.hour), minute: Number(parts.minute), t };
}

// The window a kickoff falls in. Before noon is the morning (Sunday's 10 AM games), noon to 4 PM the
// afternoon (1:05 and 1:25 together), 4 PM on the night (Thursday, Sunday and Monday night).
function poWindowOf(iso) {
  const pt = poPacific(iso);
  if (!pt) return null;
  const part = pt.hour < 12 ? 0 : pt.hour < 16 ? 1 : 2;
  const day = PO_DAYS[pt.dow];
  const h12 = pt.hour % 12 || 12;
  const label = part === 0 ? `${day} ${h12}${pt.minute ? `:${String(pt.minute).padStart(2, '0')}` : ''} AM` : `${day} ${PO_PARTS[part]}`;
  return { key: `${pt.date}-${part}`, date: pt.date, part, day, label, start: pt.t };
}

// A player's expected finish. Null when there is nothing to go on (no projection before or during his game).
function poValue(p) {
  if (!p) return null;
  const pts = typeof p.points === 'number' ? p.points : 0;
  if (p.state === 'post') return pts;
  if (p.bye) return 0;
  if (typeof p.projected !== 'number') return null;
  if (p.state === 'in') return pts + Math.max(p.projected - pts, 0);
  return p.projected;
}

const poLeft = (p) => !p.bye && p.state !== 'post';

// "Jahmyr Gibbs" -> "Gibbs", "Amon-Ra St. Brown" -> "St. Brown", "Kenneth Walker III" -> "Walker",
// "Broncos D/ST" -> "Broncos".
function poLastName(name) {
  const s = String(name || '').trim();
  if (/\bD\/ST$/i.test(s)) return s.replace(/\s*D\/ST$/i, '');
  const w = s.split(/\s+/).filter((x) => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(x));
  if (w.length < 2) return w[0] || s;
  const pre = w[w.length - 2];
  return w.length > 2 && /^(st\.?|van|von|de|del|la|le|da|di|du|mc)$/i.test(pre) ? `${pre} ${w[w.length - 1]}` : w[w.length - 1];
}

// The two sides of a game in a fixed order (lower team id first), whatever the payload calls them.
const poSides = (g) => [g.winner, g.loser].sort((a, b) => a.team_id - b.team_id);

/* decide(game) -> {type, title, winner, margin, decider, window, margins, stillToPlay, totals}

   type is one of:
     swing   the projected winner takes the lead for good in a window that starts Sunday afternoon or later
             and still has someone to play; `decider` is her highest-valued starter in it still to play
     early   she takes it for good in an earlier window ("from Saturday on"), or in one already played
     wire    she leads after every window
     final   nobody is left to play
     tie     the projections finish level, to the hundredth (no winner to name)
     unknown a starter still to play has no projection or no readable kickoff, or the game is malformed
   margins: the running score after each window, [{key, label, day, totals: {id: pts}, leader, by}], leader null when level.
   opts.carry ({team_id: pts}): points a side already banked in an earlier week of the same matchup (the
   two-week final); they count toward the totals and the running score from the start.
   Never throws: anything it can't read comes back as unknown. */
function decide(game, opts) {
  try {
    const sides = poSides(game);
    // Two real sides, each with a lineup, or there is nothing to decide.
    if (!sides.every((s) => s && typeof s.team_id === 'number' && Array.isArray(s.starters) && s.starters.length)) throw new Error('shape');
    const ids = sides.map((s) => s.team_id);
    const mgr = Object.fromEntries(sides.map((s) => [s.team_id, s.manager]));
    // Banked points: opts.carry, or else each side's own `carry` from the live payload
    const carry = (opts && opts.carry) || Object.fromEntries(sides.filter((s) => typeof s.carry === 'number').map((s) => [s.team_id, s.carry]));
    const banked = (id) => (typeof carry[id] === 'number' ? carry[id] : 0);
    const totals = {}, stillToPlay = {}, windows = new Map(), before = {};
    let missing = false;
    for (const s of sides) {
      totals[s.team_id] = banked(s.team_id);
      before[s.team_id] = banked(s.team_id);
      stillToPlay[s.team_id] = 0;
      for (const p of s.starters || []) {
        const v = poValue(p);
        if (v == null) { missing = true; continue; }
        totals[s.team_id] += v;
        if (poLeft(p)) stillToPlay[s.team_id] += 1;
        if (p.bye) continue;
        const w = poWindowOf(p.kickoff);
        // A finished starter with no readable kickoff still counts, from the start of the running score.
        if (!w) { if (poLeft(p)) missing = true; else before[s.team_id] += v; continue; }
        if (!windows.has(w.key)) windows.set(w.key, { ...w, players: [] });
        else if (w.start < windows.get(w.key).start) Object.assign(windows.get(w.key), { label: w.label, start: w.start });
        windows.get(w.key).players.push({ team_id: s.team_id, player: p, value: v });
      }
    }
    for (const id of ids) totals[id] = poRound(totals[id]);
    const base = { totals, stillToPlay, decider: null, window: null, margins: [], winner: null, margin: null };
    if (missing) return { ...base, type: 'unknown', title: "Projections aren't in yet" };

    const [a, b] = ids;
    const diff = poRound(totals[a] - totals[b]);
    const winner = diff > 0 ? a : diff < 0 ? b : null;
    const margin = Math.abs(diff);
    if (ids.every((id) => stillToPlay[id] === 0)) {
      return { ...base, type: 'final', winner, margin,
        title: winner == null ? `It ends in a tie at ${poFmt(totals[a])}` : `${mgr[winner]} wins by ${poFmt(margin)}` };
    }

    // The running score after each window, in kickoff order.
    const order = [...windows.values()].sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.part - y.part));
    const run = { [a]: before[a], [b]: before[b] };
    const margins = order.map((w) => {
      for (const r of w.players) run[r.team_id] += r.value;
      const d = poRound(run[a] - run[b]);
      return { key: w.key, label: w.label, day: w.day, totals: { [a]: poRound(run[a]), [b]: poRound(run[b]) },
        leader: d > 0 ? a : d < 0 ? b : null, by: Math.abs(d) };
    });
    if (winner == null) return { ...base, margins, type: 'tie', title: `Projected to tie at ${poFmt(totals[a])}` };

    // The swing window: the last one where she isn't already ahead going in, i.e. the first of the
    // unbroken run of windows she leads after, through the end of the week.
    let i = margins.length;
    while (i > 0 && margins[i - 1].leader === winner) i -= 1;
    const out = { ...base, margins, winner, margin };
    if (i === 0 || i >= order.length) return { ...out, type: 'wire', title: `${mgr[winner]} is projected to lead from start to finish` };
    const w = order[i];
    const win = { key: w.key, label: w.label, day: w.day, start: w.start };
    // Only an upcoming window can be the one it comes down to: once it's played, the lead is already hers.
    const ahead = w.players.filter((r) => poLeft(r.player));
    if (!ahead.length || !poLateEnough(w, order)) {
      return { ...out, window: win, type: 'early', title: `${mgr[winner]} is projected to lead from ${w.day} on` };
    }
    const top = ahead.filter((r) => r.team_id === winner).sort((x, y) => y.value - x.value)[0];
    const decider = top ? { player_id: top.player.player_id, name: top.player.name, last: poLastName(top.player.name),
      slot: top.player.slot, value: poRound(top.value), team_id: winner } : null;
    return { ...out, window: win, decider, type: 'swing',
      title: decider ? `It comes down to ${decider.last} on ${w.label}` : `It comes down to ${w.label}` };
  } catch {
    return { type: 'unknown', title: "Projections aren't in yet", decider: null, window: null, margins: [],
      stillToPlay: {}, totals: {}, winner: null, margin: null };
  }
}

/* Does this window start Sunday afternoon or later? "Sunday" is the first Sunday on or after the week's
   earliest kickoff, so a Thursday-to-Monday week and a Saturday-heavy one both work. */
function poLateEnough(w, order) {
  const first = order[0];
  const d = new Date(`${first.date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  const sunday = d.toISOString().slice(0, 10);
  return w.date > sunday || (w.date === sunday && w.part >= 1);
}

/* The game as it would be with a team's advice swaps made: for each advice item that carries a `swap`
   ({out: {player_id, slot}, in: {player_id}}), the bench player takes the starter's slot. `teamIds` picks
   whose advice to apply (default: both sides). A swap is skipped unless the starter is still starting
   and the bench player is still on the bench, so overlapping advice never double-books anyone. */
function withSwaps(game, advice, teamIds) {
  const sides = poSides(game);
  const want = new Set(teamIds && teamIds.length ? teamIds : sides.map((s) => s.team_id));
  const next = sides.map((s) => {
    if (!want.has(s.team_id)) return s;
    let starters = [...(s.starters || [])], bench = [...(s.bench || [])];
    const row = (advice || []).find((r) => r && r.team_id === s.team_id);
    for (const it of (row && row.items) || []) {
      const sw = it && it.swap;
      if (!sw || !sw.out || !sw.in) continue;
      const i = starters.findIndex((p) => p.player_id === sw.out.player_id);
      const j = bench.findIndex((p) => p.player_id === sw.in.player_id && p.slot !== 'IR');
      if (i < 0 || j < 0) continue;
      const out = starters[i], inn = bench[j];
      starters[i] = { ...inn, slot: out.slot };
      bench[j] = { ...out, slot: 'BENCH' };
    }
    return { ...s, starters, bench };
  });
  return { ...game, winner: next[0], loser: next[1] };
}

// decide() for the better lineup button: the same game with `teamIds`' advice swaps applied.
function decideWithSwaps(game, advice, teamIds, opts) {
  let swapped;
  try { swapped = withSwaps(game, Array.isArray(advice) ? advice : [], teamIds); } catch { swapped = game; }
  return decide(swapped, opts);
}

if (typeof module !== 'undefined') module.exports = { decide, decideWithSwaps, withSwaps, poValue, poWindowOf, poLastName, poSides, poRound, poFmt };
