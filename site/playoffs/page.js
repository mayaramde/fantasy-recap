/* The Playoffs tab: poPage() reads the live payload and the season into everything the tab shows,
   and playoffsPage() (in the browser only) draws it. Every number comes from ESPN's capture or the
   season's own results; the words around them are fixed templates, nothing written at runtime.
   Inlined after decider.js and lineup_news.js; `node --test tests/playoffs/*.test.js` checks poPage. */

const poP = (typeof module !== 'undefined' && typeof require === 'function')
  ? { ...require('./decider.js'), ...require('./lineup_news.js') }
  : { decide, decideWithSwaps, lineupNews, poRound };

const PO_TITLE = 'WINNERS_BRACKET', PO_THIRD = 'WINNERS_CONSOLATION_LADDER';
const poTier = (g) => (g && g.winner && g.winner.playoff_tier) || null;

// Every weekly score she has had this season, playoffs included (each a single week's): the floor-and-ceiling strip.
function poRange(row) {
  const pts = ((row && row.weekly) || []).filter((g) => typeof g.points === 'number')
    .map((g) => ({ week: g.week, points: g.points }));
  if (!pts.length) return null;
  const vals = pts.map((p) => p.points);
  return { weeks: pts, low: Math.min(...vals), high: Math.max(...vals),
    avg: poP.poRound(vals.reduce((a, b) => a + b, 0) / vals.length) };
}

/* null when there is no playoff game on the board (the regular season, or a payload captured before
   games carried ESPN's bracket tier). Otherwise:
   week, isFinal (the two-week final rather than the semifinals), leg/legs (which week of the final),
   complete, champion (the side that won the title, once it's over), games: the title game(s), each
   {game, dec, better} with decide() as set and with Coach's swaps, third: the third-place game,
   seeds {team_id: seed}, semis: [{week, teams: [{team_id, manager, seed, points}], winner}],
   news: lineupNews() for the teams still playing for the title, ranges {team_id: poRange},
   met: earlier meetings of the two finalists. */
function poPage(live, season, weeks) {
  if (!live || !Array.isArray(live.games)) return null;
  const title = live.games.filter((g) => poTier(g) === PO_TITLE);
  if (!title.length) return null;
  const cfg = (season && season.playoffs && season.playoffs.config) || {};
  const first = cfg.first_round_week || 15, legs = cfg.championship_weeks || 2;
  const isFinal = title.length === 1 && live.week > first;
  const leg = isFinal ? Math.min(live.week - first, legs) : null;
  const done = !!live.complete && (!isFinal || leg >= legs);
  const alive = title.flatMap((g) => [g.winner.team_id, g.loser.team_id]);
  const games = title.map((g) => {
    const dec = poP.decide(g);
    const better = poP.decideWithSwaps(g, live.advice, alive);
    const same = JSON.stringify(better.totals) === JSON.stringify(dec.totals);
    return { game: g, dec, better: same ? null : better };
  });
  // ESPN's W, not the payload's order: a final that ends level still has one ESPN winner
  const champion = isFinal && done ? [title[0].winner, title[0].loser].find((s) => s.result === 'W') || null : null;

  const seeds = {};
  const round1 = (((season && season.playoffs && season.playoffs.bracket) || {}).rounds || [])[0];
  for (const g of (round1 && round1.games) || []) for (const t of g.teams || []) seeds[t.team_id] = t.seed;
  // The semifinals' scores, from Week 15 once it's on the page (a recap or the season's results)
  const rows = Object.fromEntries(((season && season.standings) || []).map((r) => [r.team_id, r]));
  const semis = isFinal ? ((round1 && round1.games) || []).map((g) => {
    const teams = (g.teams || []).map((t) => {
      const wk = ((rows[t.team_id] || {}).weekly || []).find((x) => x.week === first);
      const fromWeek = (weeks || []).find((w) => w.week === first);
      const side = fromWeek && (fromWeek.games || []).flatMap((x) => [x.winner, x.loser]).find((s) => s && s.team_id === t.team_id);
      return { team_id: t.team_id, seed: t.seed, manager: (rows[t.team_id] || {}).manager || (side && side.manager) || null,
        points: wk ? wk.points : side ? side.points : null };
    });
    const winner = teams.find((t) => alive.includes(t.team_id));
    return { week: first, teams, winner: winner ? winner.team_id : null };
  }) : [];

  const ranges = Object.fromEntries(alive.map((id) => [id, poRange(rows[id])]));
  let met = [];
  if (isFinal) {
    const [a, b] = alive;
    // Regular-season meetings only: a playoff week's W/L can be a two-week result next to one week's points
    met = ((rows[a] || {}).weekly || []).filter((g) => g.opponent_id === b && g.week < first && ['W', 'L', 'T'].includes(g.result))
      .map((g) => ({ week: g.week, points: { [a]: g.points, [b]: g.opponent_points },
        winner: g.result === 'W' ? a : g.result === 'L' ? b : null }));
  }
  const third = isFinal ? live.games.find((g) => poTier(g) === PO_THIRD) || null : null;
  return { week: live.week, isFinal, leg, legs, complete: done, champion, games, third, seeds, semis,
    news: poP.lineupNews(title, alive), ranges, met };
}

// The words on the rainbow button that opens this tab from This week / Live, or null with no playoff game on the board.
function poCtaText(model) {
  if (!model) return null;
  if (model.champion) return { title: `${model.champion.manager} wins the title`, go: 'See how it ended' };
  if (!model.isFinal && model.complete) return { title: 'Two teams left, one trophy', go: 'See the semifinals' };
  if (!model.isFinal) return { title: 'Four teams left, one trophy', go: 'See the semifinals' };
  const g = model.games[0].game;
  const [a, b] = [g.winner, g.loser].sort((x, y) => x.team_id - y.team_id);
  return { title: `${a.manager} vs. ${b.manager} for the trophy`, go: 'See the final' };
}

if (typeof module !== 'undefined') module.exports = { poPage, poRange, poCtaText, PO_TITLE, PO_THIRD };

/* ---------- markup (browser only: uses the page's esc, f2, f1, secHead, liveBanked, wlOf) ---------- */

function poCta(model) {
  const t = poCtaText(model);
  return t ? `<a class="pt-cta" href="#playoffs"><span class="pt-cta-t"><span aria-hidden="true">🏆</span> ${esc(t.title)}</span><span class="pt-cta-go">${t.go} <span aria-hidden="true">→</span></span></a>` : '';
}

// The title games whose chart shows Coach's swaps, by game key. Kept across refreshes.
const poShown = new Set();

const poMgr = (g, id) => [g.winner, g.loser].find((s) => s.team_id === id) || {};

function poChart(g, dec) {
  const [a, b] = [g.winner, g.loser].sort((x, y) => x.team_id - y.team_id);
  if (!dec.margins.length) return `<p class="pt-none">${esc(dec.title)}.</p>`;
  const top = Math.max(...dec.margins.map((m) => m.by), 1);
  const rows = dec.margins.map((m) => {
    const lead = m.leader === a.team_id ? 'l' : m.leader === b.team_id ? 'r' : '';
    const w = ((m.by / top) * 100).toFixed(1);
    const said = m.leader == null ? 'Tied' : `${esc(poMgr(g, m.leader).manager)} by ${f2(m.by)}`;
    const swing = dec.window && dec.window.key === m.key;
    return `<li class="pt-row${swing ? ' swing' : ''}">
      <span class="pt-when">${esc(m.label)}${swing ? ' <span class="pt-tag">The decider</span>' : ''}</span>
      <span class="pt-bar" role="img" aria-label="After ${esc(m.label)}: ${said}"><span class="pt-half pt-hl">${lead === 'l' ? `<span class="pt-fill" style="width:${w}%"></span>` : ''}</span><span class="pt-half pt-hr">${lead === 'r' ? `<span class="pt-fill" style="width:${w}%"></span>` : ''}</span></span>
      <span class="pt-by num">${said}</span></li>`;
  }).join('');
  return `<div class="pt-key" aria-hidden="true"><span class="l">${esc(a.manager)}</span><span class="r">${esc(b.manager)}</span></div><ol class="pt-chart">${rows}</ol>`;
}

function poLede(g, dec) {
  const [a, b] = [g.winner, g.loser].sort((x, y) => x.team_id - y.team_id);
  if (dec.type === 'unknown') return 'The chart fills in once ESPN has a projection for every starter.';
  if (dec.type === 'final') return '';
  const n = (s) => dec.stillToPlay[s.team_id] || 0;
  const proj = `Projected finish: ${esc(a.manager)} ${f2(dec.totals[a.team_id])}, ${esc(b.manager)} ${f2(dec.totals[b.team_id])}`;
  const banked = a.carry || b.carry ? ', both weeks together' : '';
  return `${proj}${banked}. ${esc(a.manager)} has ${n(a)} ${n(a) === 1 ? 'starter' : 'starters'} still to play, ${esc(b.manager)} has ${n(b)}.`;
}

function poGame(entry, i, model) {
  const { game: g, dec, better } = entry;
  const on = poShown.has(g.key) && !!better;
  const showing = on ? better : dec;
  const [a, b] = [g.winner, g.loser].sort((x, y) => x.team_id - y.team_id);
  const side = (s, cls) => {
    const seed = model.seeds[s.team_id];
    const pct = typeof s.win_probability === 'number' ? Math.round(s.win_probability * 100) : null;
    return `<div class="pt-side ${cls}">
      <div class="pt-seed">${seed ? `No. ${seed} seed` : ''}</div>
      <div class="pt-mgr">${esc(s.manager)}</div><div class="pt-team">${esc(s.team_name)}</div>
      <div class="pt-score num">${f2(s.points)}</div>${liveBanked(s)}
      ${pct != null && !model.complete ? `<div class="pt-pct">ESPN: ${pct}% to win</div>` : ''}</div>`;
  };
  const toggle = better ? `<button type="button" class="pt-toggle" data-pt-better="${esc(g.key)}" aria-pressed="${on}">Show Coach's best lineups</button>` : '';
  return `<section class="pt-game" aria-labelledby="pt-g${i}">
    <div class="pt-duo">${side(a, 'l')}<div class="pt-vs" aria-hidden="true">vs</div>${side(b, 'r')}</div>
    <h3 id="pt-g${i}" class="pt-title">${esc(showing.title)}</h3>
    <p class="pt-lede">${poLede(g, showing)}</p>
    ${toggle}
    ${showing.type === 'final' || showing.type === 'unknown' ? '' : `<h4 class="pt-h4">Who leads, and when</h4>${poChart(g, showing)}`}
  </section>`;
}

function poBracket(model) {
  if (!model.semis.length) return '';
  const semi = (s) => `<div class="pt-semi">${s.teams.map((t) => `
    <div class="pt-semi-row${t.team_id === s.winner ? ' won' : ''}"><span class="pt-s-seed">${t.seed || ''}</span><b>${esc(t.manager || '')}</b><span class="num">${t.points == null ? '' : f2(t.points)}</span></div>`).join('')}</div>`;
  const [g] = model.games.map((x) => x.game);
  return `<div class="pt-brk" role="group" aria-label="The bracket">
    <div class="pt-col"><div class="pt-col-h">Semifinals, Week ${model.semis[0].week}</div>${model.semis.map(semi).join('')}</div>
    <div class="pt-col fin"><div class="pt-col-h">The final</div><div class="pt-semi">${[g.winner, g.loser].map((s) => `
      <div class="pt-semi-row${model.champion && model.champion.team_id === s.team_id ? ' won' : ''}"><span class="pt-s-seed">${model.seeds[s.team_id] || ''}</span><b>${esc(s.manager)}</b><span class="num">${f2(s.points)}</span></div>`).join('')}</div></div>
  </div>`;
}

function poThird(g) {
  if (!g) return '';
  // ESPN's W decides it, not the payload's order (a game that ends level still has one ESPN winner)
  const won = [g.winner, g.loser].find((s) => s.result === 'W');
  const [w, l] = won ? [won, won === g.winner ? g.loser : g.winner] : [g.winner, g.loser];
  const tie = w.points === l.points;
  const started = w.points || l.points || [w, l].some((s) => (s.starters || []).some((p) => p.state && p.state !== 'pre'));
  const text = !started && !wlOf(w) && !w.carry && !l.carry ? `${esc(w.manager)} and ${esc(l.manager)} play for third.`
    : won ? `${esc(w.manager)} takes third, ${f2(w.points)} to ${f2(l.points)}.`
    : tie ? `${esc(w.manager)} and ${esc(l.manager)} are tied at ${f2(w.points)} in the game for third.`
    : `${esc(w.manager)} leads ${esc(l.manager)} by ${f2(w.points - l.points)} in the game for third.`;
  return `<p class="pt-third"><a href="#live.game-${esc(g.key)}">${text}</a></p>`;
}

// ESPN's "2026-12-27" as "Sun, Dec 27" (a calendar date, so read in UTC to keep the day it names)
const poDay = (ymd) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? ymd : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
};

const PO_STATUS = { Out: 'out', 'On IR': 'out', Suspended: 'out', Doubtful: 'dbt', Questionable: 'q' };

function poNews(model) {
  const { cards } = model.news;
  if (!cards.length) return `<p class="pt-none">Every starter in the final is healthy. Don't say it out loud.</p>`;
  return `<ul class="pt-news">${cards.map((c) => {
    const p = c.player;
    // A D/ST is a "them"
    const dst = p.pos === 'DST';
    const sub = c.replacement
      ? `If ${dst ? 'they sit' : 'he sits'}, she can start ${esc(c.replacement.name)} instead (${f1(c.replacement.projected)} projected${c.cost == null || Math.abs(c.cost) < 0.05 ? '' : `, ${f1(Math.abs(c.cost))} ${c.cost > 0 ? 'fewer' : 'more'}`}).`
      : esc(c.nobody);
    const m = c.margin;
    const then = m == null ? '' : m.leader == null ? ' The game would be projected to tie.'
      : ` ${esc(c.manager)} would be projected to ${m.leader === c.team_id ? 'lead' : 'trail'} by ${f2(m.by)}.`;
    const back = c.injury_return ? ` ESPN expects ${dst ? 'them' : 'him'} back ${esc(poDay(c.injury_return))}.` : '';
    return `<li class="pt-nw">
      <div class="pt-nw-h"><span class="pt-st ${PO_STATUS[c.status] || 'zero'}">${esc(c.status || 'Zero')}</span><b>${esc(p.name)}</b><span class="pt-nw-m">${esc(p.pos || '')}${p.team ? `, ${esc(p.team)}` : ''} · ${esc(c.manager)}'s ${esc(p.slot)}</span></div>
      <p>${c.status ? `Injury: ${esc(c.injury_type || 'not given')}.${back}` : esc(dst && !c.status ? 'ESPN projects them for zero.' : c.reason)} ${sub}${then}</p></li>`;
  }).join('')}</ul>`;
}

function poRanges(model) {
  const all = Object.values(model.ranges).filter(Boolean).flatMap((r) => r.weeks.map((w) => w.points));
  if (!all.length) return '';
  const lo = Math.floor(Math.min(...all) / 10) * 10, hi = Math.ceil(Math.max(...all) / 10) * 10;
  const at = (v) => (((v - lo) / Math.max(hi - lo, 1)) * 100).toFixed(1);
  const g = model.games[0].game;
  return `<div class="pt-rng">${Object.entries(model.ranges).filter(([, r]) => r).map(([id, r]) => `
    <div class="pt-rr"><div class="pt-rr-h"><b>${esc(poMgr(g, Number(id)).manager)}</b><span class="num">low ${f2(r.low)} · avg ${f2(r.avg)} · high ${f2(r.high)}</span></div>
      <div class="pt-dots" role="img" aria-label="${esc(poMgr(g, Number(id)).manager)}'s ${r.weeks.length} weekly scores, from ${f2(r.low)} to ${f2(r.high)}">${r.weeks.map((w) => `<i style="left:${at(w.points)}%" title="Week ${w.week}: ${f2(w.points)}"></i>`).join('')}<b style="left:${at(r.avg)}%"></b></div></div>`).join('')}
    <div class="pt-axis num" aria-hidden="true"><span>${lo}</span><span>${hi}</span></div></div>`;
}

function poMet(model) {
  if (!model.met.length) return '';
  const g = model.games[0].game;
  const [a, b] = [g.winner, g.loser].sort((x, y) => x.team_id - y.team_id);
  return `<h4 class="pt-h4">They've met before</h4><ul class="pt-met">${model.met.map((m) => `
    <li><span>Week ${m.week}</span><span class="num">${esc(a.manager)} ${f2(m.points[a.team_id])}, ${esc(b.manager)} ${f2(m.points[b.team_id])}</span><b>${m.winner == null ? 'Tie' : esc(poMgr(g, m.winner).manager)}</b></li>`).join('')}</ul>`;
}

function playoffsPage(model) {
  const kicker = model.isFinal ? (model.complete ? 'The final' : `The final · week ${model.leg} of ${model.legs}`) : 'Semifinals';
  const champ = model.champion;
  const fin = model.games[0] && model.games[0].game;
  const head = champ
    ? `<h1>${esc(champ.manager)} wins the title</h1><p class="dek">${f2(champ.points)} to ${f2((champ === fin.winner ? fin.loser : fin.winner).points)} over ${model.legs === 2 ? 'two' : model.legs} weeks. Frame it.</p>`
    : `<h1>${model.isFinal ? 'The final' : 'The semifinals'}</h1><p class="dek">${model.isFinal ? 'Two weeks, one trophy. Both weeks count.' : "Win and you're in the final. Lose and you're in the game for third."}</p>`;
  return `
    <div class="pt-page">
      <span class="pt-kick">${kicker}</span>
      ${champ ? '<span class="pt-trophy">2026 champion</span>' : ''}
      ${head}
      ${poBracket(model)}
      ${model.games.map((e, i) => poGame(e, i, model)).join('')}
      ${poThird(model.third)}
      ${secHead('flag', 'Lineup news')}
      <p class="pt-sub">Starters in ${model.isFinal ? 'the final' : 'the semifinals'} whom ESPN lists as hurt, or projects for zero, before kickoff.</p>
      ${poNews(model)}
      ${model.isFinal ? `${secHead('board', 'Floor and ceiling')}<p class="pt-sub">Her worst week, her best week, and every week in between. The dark mark is her average.</p>${poRanges(model)}${poMet(model)}` : ''}
      <p class="pt-foot">Scores, projections and win chances are ESPN's, refreshed with the Live page.</p>
    </div>`;
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-pt-better]');
    if (!btn) return;
    const key = btn.dataset.ptBetter;
    if (poShown.has(key)) poShown.delete(key); else poShown.add(key);
    route();
    const again = [...document.querySelectorAll('[data-pt-better]')].find((b) => b.dataset.ptBetter === key);
    if (again) again.focus();
  });
}
