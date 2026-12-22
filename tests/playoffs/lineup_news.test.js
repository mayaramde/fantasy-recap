const test = require('node:test');
const assert = require('node:assert/strict');
const { lineupNews, poSemiTeams, PO_ZERO, PO_NOBODY } = require('../../site/playoffs/lineup_news.js');
const { game, byName, sideOf } = require('./fixture.js');

const games = (g = game()) => [g.kyraMaya, g.amieMarlee];

test("Gibbs's card: costs 6.63 and leaves Kyra ahead by 0.18", () => {
  const { cards } = lineupNews(games());
  assert.equal(cards.length, 1);
  const c = cards[0];
  assert.equal(c.player.name, 'Jahmyr Gibbs');
  assert.equal(c.reason, 'Questionable');
  assert.equal(c.injury_type, 'Ankle');
  assert.equal(c.replacement.name, 'Jaylen Warren');
  assert.equal(c.cost, 6.63);
  assert.deepEqual(c.margin, { leader: 6, by: 0.18, mine: 0.18 });
});

test('a starter projected 0.0 without a designation is only "ESPN projects him for zero."', () => {
  const g = game();
  Object.assign(byName(sideOf(g.kyraMaya, 5), 'Tre Coleman'), { projected: 0 });
  const c = lineupNews(games(g)).cards.find((x) => x.player.name === 'Tre Coleman');
  assert.equal(c.reason, PO_ZERO);
  assert.equal(c.status, null);
  // Nobody on Maya's bench fits: the card says so and he costs his whole projection (zero).
  assert.equal(c.replacement, null);
  assert.equal(c.nobody, PO_NOBODY);
  assert.equal(c.cost, 0);
  // A zero on bye is not news.
  Object.assign(byName(sideOf(g.kyraMaya, 5), 'Tre Coleman'), { bye: true });
  assert.equal(lineupNews(games(g)).cards.some((x) => x.player.name === 'Tre Coleman'), false);
});

test('order: out, projected 0, doubtful, questionable, then points lost', () => {
  const g = game();
  const amie = sideOf(g.amieMarlee, 2), marlee = sideOf(g.amieMarlee, 1);
  Object.assign(byName(amie, 'CeeDee Lamb'), { injury: 'Questionable' });
  Object.assign(byName(amie, 'T.J. Hockenson'), { injury: 'Doubtful' });
  Object.assign(byName(marlee, 'George Pickens'), { projected: 0 });
  Object.assign(byName(marlee, 'James Cook'), { injury: 'Out', projected: 0 });
  const names = lineupNews(games(g)).cards.map((c) => [c.player.name, c.reason]);
  assert.deepEqual(names, [['James Cook', 'Out'], ['George Pickens', PO_ZERO], ['T.J. Hockenson', 'Doubtful'],
    ['Jahmyr Gibbs', 'Questionable'], ['CeeDee Lamb', 'Questionable']]);
  // Lamb is a FLEX: Swift (RB) can fill it. Hockenson is a TE: nobody can.
  const cards = lineupNews(games(g)).cards;
  assert.equal(cards.find((c) => c.player.name === 'CeeDee Lamb').replacement.name, "D'Andre Swift");
  assert.equal(cards.find((c) => c.player.name === 'T.J. Hockenson').nobody, PO_NOBODY);
});

test('the replacement is healthy, on the bench, and has not played', () => {
  const g = game();
  const kyra = sideOf(g.kyraMaya, 6);
  Object.assign(byName(kyra, 'Jaylen Warren'), { injury: 'Questionable' });
  assert.equal(lineupNews(games(g)).cards[0].replacement.name, 'Kyren Williams');
  Object.assign(byName(kyra, 'Kyren Williams'), { state: 'post' });
  assert.equal(lineupNews(games(g)).cards[0].replacement, null);
  Object.assign(byName(kyra, 'Kyren Williams'), { state: 'pre', slot: 'IR' });
  assert.equal(lineupNews(games(g)).cards[0].replacement, null);
});

test('only teams still alive, only starters whose game is ahead', () => {
  const g = game();
  assert.equal(lineupNews(games(g), [1, 2]).cards.length, 0);
  assert.equal(lineupNews(games(g), [6]).cards.length, 1);
  byName(sideOf(g.kyraMaya, 6), 'Jahmyr Gibbs').state = 'in';
  assert.equal(lineupNews(games(g)).cards.length, 0);
  assert.deepEqual(poSemiTeams({ semis: [{ teams: [{ team_id: 6 }, { team_id: 5 }] }, { teams: [{ team_id: 2 }, { team_id: 1 }] }] }), [6, 5, 2, 1]);
  assert.deepEqual(poSemiTeams(undefined), []);
});

test('injured bench and IR players are one separate list', () => {
  const g = game();
  const kyra = sideOf(g.kyraMaya, 6), marlee = sideOf(g.amieMarlee, 1);
  kyra.bench.push({ player_id: 900, name: 'A.J. Brown', pos: 'WR', slot: 'IR', projected: 0, state: 'pre', injury: 'On IR', injury_type: 'Hamstring' });
  marlee.bench.push({ player_id: 901, name: 'Bench Guy', pos: 'WR', slot: 'BENCH', projected: 9, state: 'pre', injury: 'Questionable' });
  const { injured, cards } = lineupNews(games(g));
  assert.deepEqual(injured.map((x) => [x.name, x.status, x.manager]), [['A.J. Brown', 'On IR', 'Kyra'], ['Bench Guy', 'Questionable', 'Marlee']]);
  assert.equal(cards.length, 1);
  assert.deepEqual(lineupNews(games(g), [5]).injured, []);
});

test('garbage in, empty out', () => {
  for (const bad of [null, undefined, [], [null], [{}], 'x']) assert.deepEqual(lineupNews(bad), { cards: [], injured: [], unsure: false });
});

test('an empty alive list means nobody, not everybody', () => {
  const r = lineupNews(games(), []);
  assert.deepEqual([r.cards.length, r.injured.length], [0, 0]);
});

test('no game state (scoreboard read failed): the card stays, flagged unsure', () => {
  const g = game();
  for (const s of [g.kyraMaya.winner, g.kyraMaya.loser]) for (const x of [...s.starters, ...s.bench]) delete x.state;
  const r = lineupNews([g.kyraMaya]);
  assert.equal(r.unsure, true);
  assert.deepEqual(r.cards.map((c) => [c.player.name, c.replacement && c.replacement.name, c.cost]), [['Jahmyr Gibbs', 'Jaylen Warren', 6.63]]);
  assert.equal(lineupNews(games()).unsure, false);
});

test('a missing projection leaves cost and margin unknown, never built from zeros', () => {
  const g = game();
  byName(sideOf(g.kyraMaya, 6), 'Jahmyr Gibbs').projected = null;
  let [c] = lineupNews([g.kyraMaya]).cards;
  assert.deepEqual([c.cost, c.margin, c.player.projected], [null, null, null]);
  const h = game();
  delete byName(sideOf(h.kyraMaya, 5), 'Bijan Robinson').projected;
  [c] = lineupNews([h.kyraMaya]).cards;
  assert.equal(c.cost, 6.63);
  assert.equal(c.margin, null);
});

test('a projection that shows as 0.0 counts as zero', () => {
  const g = game();
  byName(sideOf(g.kyraMaya, 5), 'Tre Coleman').projected = 0.03;
  const r = lineupNews([g.kyraMaya]);
  assert.deepEqual(r.cards.map((c) => [c.player.name, c.reason]), [['Tre Coleman', PO_ZERO], ['Jahmyr Gibbs', 'Questionable']]);
});
