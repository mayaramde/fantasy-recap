const test = require('node:test');
const assert = require('node:assert/strict');
const { poPage, poRange, poCtaText } = require('../../site/playoffs/page.js');
const { game, byName, sideOf, swapItem } = require('./fixture.js');

const tiered = (g, tier, extra = {}) => ({ ...g,
  winner: { ...g.winner, playoff_tier: tier, ...extra[g.winner.team_id] },
  loser: { ...g.loser, playoff_tier: tier, ...extra[g.loser.team_id] } });

const SEASON = {
  playoffs: { config: { first_round_week: 15, championship_weeks: 2 },
    bracket: { rounds: [{ week: 15, games: [{ teams: [{ seed: 1, team_id: 6 }, { seed: 4, team_id: 5 }] },
      { teams: [{ seed: 2, team_id: 2 }, { seed: 3, team_id: 1 }] }] }] } },
  standings: [
    { team_id: 6, manager: 'Kyra', weekly: [
      { week: 3, points: 120, opponent_id: 5, opponent_points: 100, result: 'W' },
      { week: 15, points: 127.78, opponent_id: 5, opponent_points: 113.8, result: 'W' }] },
    { team_id: 5, manager: 'Maya', weekly: [
      { week: 3, points: 100, opponent_id: 6, opponent_points: 120, result: 'L' },
      { week: 15, points: 113.8, opponent_id: 6, opponent_points: 127.78, result: 'L' }] },
    { team_id: 2, manager: 'Amie', weekly: [{ week: 15, points: 135.04, opponent_id: 1, opponent_points: 89.58, result: 'W' }] },
    { team_id: 1, manager: 'Marlee', weekly: [{ week: 15, points: 89.58, opponent_id: 2, opponent_points: 135.04, result: 'L' }] },
  ],
};

test('no playoff game on the board, no tab', () => {
  const g = game();
  assert.equal(poPage(null, SEASON), null);
  assert.equal(poPage({ week: 12, games: [g.kyraMaya, g.amieMarlee] }, SEASON), null);
});

test('the semifinals: both title games, no bracket yet, news for all four', () => {
  const g = game();
  const live = { week: 15, games: [tiered(g.kyraMaya, 'WINNERS_BRACKET'), tiered(g.amieMarlee, 'WINNERS_BRACKET')] };
  const m = poPage(live, SEASON);
  assert.equal(m.isFinal, false);
  assert.equal(m.games.length, 2);
  assert.equal(m.games[0].dec.title, 'It comes down to Gibbs on Sunday night');
  assert.deepEqual(m.semis, []);
  assert.deepEqual(m.seeds, { 6: 1, 5: 4, 2: 2, 1: 3 });
});

test('the final, week one: semifinal scores, the third-place game, earlier meetings', () => {
  const g = game();
  const live = { week: 16, complete: false,
    games: [tiered(g.kyraMaya, 'WINNERS_BRACKET'), tiered(g.amieMarlee, 'WINNERS_CONSOLATION_LADDER')] };
  const m = poPage(live, SEASON);
  assert.equal(m.isFinal, true);
  assert.equal(m.leg, 1);
  assert.equal(m.champion, null);
  assert.equal(m.third.key, '1-2');
  assert.deepEqual(m.semis[0].teams.map((t) => [t.manager, t.points]), [['Kyra', 127.78], ['Maya', 113.8]]);
  assert.equal(m.semis[0].winner, 6);
  // Amie and Marlee aren't in the final, so the second semifinal has no winner among the finalists
  assert.equal(m.semis[1].winner, null);
  // Regular-season meetings only: a playoff week's W/L can be a two-week result
  assert.deepEqual(m.met.map((x) => x.week), [3]);
  assert.equal(m.met[0].winner, 6);
  assert.deepEqual(m.ranges[6], { weeks: [{ week: 3, points: 120 }, { week: 15, points: 127.78 }], low: 120, high: 127.78, avg: 123.89 });
});

test("week two counts week one's points, and the lineup news margin does too", () => {
  const g = game();
  const kyra = sideOf(g.kyraMaya, 6);
  kyra.starters.find((p) => p.name === 'Drake London').injury = 'Out';
  const live = { week: 17, complete: false,
    games: [tiered(g.kyraMaya, 'WINNERS_BRACKET', { 5: { carry: 140 }, 6: { carry: 100 } })] };
  const m = poPage(live, SEASON);
  assert.equal(m.leg, 2);
  assert.deepEqual(m.games[0].dec.totals, { 5: 265.62, 6: 232.43 });
  assert.equal(m.games[0].dec.winner, 5);
  const card = m.news.cards.find((c) => c.player.name === 'Drake London');
  // 232.43 - 15.15 (nobody on the bench) against 265.62
  assert.deepEqual(card.margin, { leader: 5, by: 48.34, mine: -48.34 });
});

test("Coach's swaps make a second chart only when they change the totals", () => {
  const g = game();
  const kyra = sideOf(g.kyraMaya, 6);
  const warren = { ...byName(kyra, 'Omarion Hampton'), player_id: 999, name: 'Jaylen Warren', projected: 15.4, slot: 'BENCH' };
  kyra.bench.push(warren);
  const advice = [{ team_id: 6, items: [swapItem(byName(kyra, 'Omarion Hampton'), warren)] }];
  const live = { week: 16, games: [tiered(g.kyraMaya, 'WINNERS_BRACKET')], advice };
  const m = poPage(live, SEASON);
  assert.ok(m.games[0].better);
  assert.equal(m.games[0].better.totals[6], m.games[0].dec.totals[6] + 4.4);
  assert.equal(poPage({ ...live, advice: [] }, SEASON).games[0].better, null);
});

test("the champion, once week two is final, is ESPN's W even when the payload lists her second", () => {
  const g = game();
  const fin = tiered(g.kyraMaya, 'WINNERS_BRACKET');
  fin.winner = { ...fin.winner, result: 'W' };
  fin.loser = { ...fin.loser, result: 'L' };
  const m = poPage({ week: 17, complete: true, games: [fin] }, SEASON);
  assert.equal(m.champion.team_id, fin.winner.team_id);
  const level = { ...fin, winner: { ...fin.winner, result: 'L' }, loser: { ...fin.loser, result: 'W' } };
  assert.equal(poPage({ week: 17, complete: true, games: [level] }, SEASON).champion.team_id, fin.loser.team_id);
  assert.equal(poPage({ week: 16, complete: true, games: [fin] }, SEASON).champion, null);
});

test('floor and ceiling keeps every single-week score, week one of the final included', () => {
  assert.equal(poRange({ weekly: [] }), null);
  assert.deepEqual(poRange({ weekly: [{ week: 1, points: 100 }, { week: 16, points: 90, result: '-' }] }),
    { weeks: [{ week: 1, points: 100 }, { week: 16, points: 90 }], low: 90, high: 100, avg: 95 });
});

test('the rainbow button: nothing without a playoff game, then the semis, the final and the champion', () => {
  const g = game();
  assert.equal(poCtaText(poPage({ week: 12, games: [g.kyraMaya] }, SEASON)), null);
  const semis = { week: 15, games: [tiered(g.kyraMaya, 'WINNERS_BRACKET'), tiered(g.amieMarlee, 'WINNERS_BRACKET')] };
  assert.equal(poCtaText(poPage(semis, SEASON)).go, 'See the semifinals');
  assert.equal(poCtaText(poPage({ ...semis, complete: true }, SEASON)).title, 'Two teams left, one trophy');
  const final = (week, complete, extra) => ({ week, complete, games: [tiered(g.kyraMaya, 'WINNERS_BRACKET', extra)] });
  assert.equal(poCtaText(poPage(final(16, true), SEASON)).title, 'Maya vs. Kyra for the trophy');
  assert.equal(poCtaText(poPage(final(17, true, { 6: { result: 'W' }, 5: { result: 'L' } }), SEASON)).title, 'Kyra wins the title');
});
