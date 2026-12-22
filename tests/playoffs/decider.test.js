const test = require('node:test');
const assert = require('node:assert/strict');
const { decide, decideWithSwaps, poWindowOf, poLastName } = require('../../site/playoffs/decider.js');
const { KICK, game, byName, sideOf, swapItem } = require('./fixture.js');

const after = (r, label) => r.margins.find((m) => m.label === label);

test('Kyra vs Maya comes down to Gibbs on Sunday night', () => {
  const r = decide(game().kyraMaya);
  assert.deepEqual(r.totals, { 5: 125.62, 6: 132.43 });
  assert.deepEqual([after(r, 'Sunday afternoon').leader, after(r, 'Sunday afternoon').by], [5, 15.37]);
  assert.equal(r.type, 'swing');
  assert.equal(r.winner, 6);
  assert.equal(r.margin, 6.81);
  assert.equal(r.decider.name, 'Jahmyr Gibbs');
  assert.equal(r.window.label, 'Sunday night');
  assert.equal(r.title, 'It comes down to Gibbs on Sunday night');
  assert.deepEqual(r.stillToPlay, { 5: 9, 6: 9 });
});

test('Amie vs Marlee comes down to Walker on Monday night', () => {
  const r = decide(game().amieMarlee);
  assert.deepEqual(r.totals, { 1: 127.05, 2: 142.95 });
  assert.deepEqual([after(r, 'Sunday night').leader, after(r, 'Sunday night').by], [1, 6.68]);
  assert.equal(r.type, 'swing');
  assert.equal(r.decider.name, 'Kenneth Walker III');
  assert.equal(r.title, 'It comes down to Walker on Monday night');
});

test('the windows come from the kickoffs', () => {
  const r = decide(game().amieMarlee);
  assert.deepEqual(r.margins.map((m) => m.label),
    ['Thursday night', 'Saturday afternoon', 'Saturday night', 'Sunday 10 AM', 'Sunday afternoon', 'Sunday night', 'Monday night']);
  // 1:05 and 1:25 share Sunday afternoon; a Christmas Friday game is its own window.
  assert.equal(poWindowOf('2026-12-20T21:05Z').key, poWindowOf('2026-12-20T21:25Z').key);
  assert.equal(poWindowOf('2026-12-25T21:30Z').label, 'Friday afternoon');
  assert.equal(poWindowOf('nonsense'), null);
});

test('Gibbs at 0 with no replacement: Maya wire to wire', () => {
  const g = game().kyraMaya;
  byName(sideOf(g, 6), 'Jahmyr Gibbs').projected = 0;
  const r = decide(g);
  assert.equal(r.type, 'wire');
  assert.equal(r.winner, 5);
  assert.equal(r.title, 'Maya is projected to lead from start to finish');
});

test('Warren for Gibbs: Kyra by 0.18, down to Corum on Sunday afternoon', () => {
  const g = game().kyraMaya;
  const kyra = sideOf(g, 6);
  const r = decideWithSwaps(g, [{ team_id: 6, items: [swapItem(byName(kyra, 'Jahmyr Gibbs'), byName(kyra, 'Jaylen Warren'))] }]);
  assert.equal(r.winner, 6);
  assert.equal(r.margin, 0.18);
  assert.equal(r.type, 'swing');
  assert.equal(r.decider.name, 'Blake Corum');
  assert.equal(r.title, 'It comes down to Corum on Sunday afternoon');
});

test("Warren for Hampton (Kyra's real advice): 136.98 to 125.62, still Gibbs", () => {
  const g = game().kyraMaya;
  const kyra = sideOf(g, 6);
  const advice = [{ team_id: 6, items: [{ kind: 'note' }, swapItem(byName(kyra, 'Omarion Hampton'), byName(kyra, 'Jaylen Warren'))] }];
  const r = decideWithSwaps(g, advice);
  assert.deepEqual(r.totals, { 5: 125.62, 6: 136.98 });
  assert.equal(r.type, 'swing');
  assert.equal(r.decider.name, 'Jahmyr Gibbs');
  // The swap only applies to the team asked for, and the game itself is untouched.
  assert.equal(decideWithSwaps(g, advice, [5]).totals[6], 132.43);
  assert.equal(decide(g).totals[6], 132.43);
});

test('Swift for Walker: Amie leads from Saturday on', () => {
  const g = game().amieMarlee;
  const amie = sideOf(g, 2);
  const r = decideWithSwaps(g, [{ team_id: 2, items: [swapItem(byName(amie, 'Kenneth Walker III'), byName(amie, "D'Andre Swift"))] }]);
  assert.equal(r.type, 'early');
  assert.equal(r.winner, 2);
  assert.equal(r.window.day, 'Saturday');
  assert.equal(r.title, 'Amie is projected to lead from Saturday on');
});

test('a swap that no longer fits is skipped, never double-booked', () => {
  const g = game().kyraMaya;
  const kyra = sideOf(g, 6);
  const warren = byName(kyra, 'Jaylen Warren');
  const advice = [{ team_id: 6, items: [swapItem(byName(kyra, 'Omarion Hampton'), warren), swapItem(byName(kyra, 'Jahmyr Gibbs'), warren)] }];
  assert.deepEqual(decideWithSwaps(g, advice).totals, { 5: 125.62, 6: 136.98 });
});

test('values: final, in progress, bye', () => {
  const g = game().kyraMaya;
  for (const s of [g.winner, g.loser]) for (const x of s.starters) Object.assign(x, { state: 'post', points: 10 });
  byName(sideOf(g, 6), 'Joe Burrow').points = 12.5;
  const r = decide(g);
  assert.equal(r.type, 'final');
  assert.equal(r.title, 'Kyra wins by 2.50');
  assert.deepEqual(r.stillToPlay, { 5: 0, 6: 0 });

  const h = game().kyraMaya;
  // Mid-game: points so far plus what is left of the projection, never less than he has.
  Object.assign(byName(sideOf(h, 6), 'Jahmyr Gibbs'), { state: 'in', points: 30 });
  Object.assign(byName(sideOf(h, 6), 'Omarion Hampton'), { state: 'in', points: 4 });
  assert.equal(decide(h).totals[6], 132.43 - 22.18 + 30);
  // A starter on bye counts zero and has no window; it doesn't make the result unknown.
  Object.assign(byName(sideOf(h, 5), 'Brock Bowers'), { bye: true, kickoff: null, projected: 0 });
  assert.notEqual(decide(h).type, 'unknown');
});

test('missing data returns unknown and never throws', () => {
  const a = game().kyraMaya;
  byName(sideOf(a, 6), 'Joe Burrow').projected = null;
  assert.equal(decide(a).type, 'unknown');
  assert.equal(decide(a).title, "Projections aren't in yet");
  const b = game().kyraMaya;
  byName(sideOf(b, 5), 'Mike Evans').kickoff = undefined;
  assert.equal(decide(b).type, 'unknown');
  for (const bad of [null, undefined, {}, { winner: null, loser: null }, { winner: {}, loser: 3 }]) {
    assert.equal(decide(bad).type, 'unknown');
    assert.equal(decideWithSwaps(bad, null).type, 'unknown');
  }
  assert.equal(decideWithSwaps(game().kyraMaya, 'garbage').type, 'swing');
});

test('a projected tie names no winner', () => {
  const g = game().kyraMaya;
  byName(sideOf(g, 6), 'Jahmyr Gibbs').projected = 22.18 - 6.81;
  const r = decide(g);
  assert.equal(r.type, 'tie');
  assert.equal(r.winner, null);
});

test('last names', () => {
  assert.equal(poLastName('Jahmyr Gibbs'), 'Gibbs');
  assert.equal(poLastName('Amon-Ra St. Brown'), 'St. Brown');
  assert.equal(poLastName('Kenneth Walker III'), 'Walker');
  assert.equal(poLastName('Harold Fannin Jr.'), 'Fannin');
  assert.equal(poLastName('Broncos D/ST'), 'Broncos');
  assert.equal(poLastName('Jaxon Smith-Njigba'), 'Smith-Njigba');
  assert.equal(poLastName('Van Jefferson'), 'Jefferson');
  assert.equal(poLastName('Equanimeous St. Brown'), 'St. Brown');
});

test('the two-week final: points banked in week one count from the start', () => {
  // This week alone Kyra leads 132.43 to 125.62; bank Maya 30 from week one and she leads throughout.
  const r = decide(game().kyraMaya, { carry: { 5: 30, 6: 0 } });
  assert.deepEqual(r.totals, { 5: 155.62, 6: 132.43 });
  assert.equal(r.winner, 5);
  assert.equal(r.type, 'wire');
  assert.equal(r.title, 'Maya is projected to lead from start to finish');
  assert.deepEqual(decide(game().kyraMaya, { carry: {} }).totals, decide(game().kyraMaya).totals);
});

test('a finished starter with no readable kickoff still counts, and never turns the game unknown', () => {
  const g = game();
  const amie = sideOf(g.amieMarlee, 2);
  Object.assign(byName(amie, 'Jaxon Smith-Njigba'), { state: 'post', points: 40, kickoff: null });
  const r = decide(g.amieMarlee);
  assert.notEqual(r.type, 'unknown');
  assert.equal(r.margins[0].totals[2] >= 40, true);
});

test('a window is labelled and timed by its earliest kickoff, whoever is listed first', () => {
  const g = game();
  const kyra = sideOf(g.kyraMaya, 6);
  kyra.starters.unshift({ ...byName(kyra, 'Joe Burrow'), player_id: 999, name: 'Early Guy', kickoff: '2026-12-20T14:30Z' });
  kyra.starters.splice(kyra.starters.findIndex((x) => x.name === 'Joe Burrow'), 1);
  const a = decide(g.kyraMaya).margins.find((m) => m.day === 'Sunday' && /AM$/.test(m.label));
  kyra.starters.reverse();
  const b = decide(g.kyraMaya).margins.find((m) => m.day === 'Sunday' && /AM$/.test(m.label));
  assert.equal(a.label, 'Sunday 6:30 AM');
  assert.equal(b.label, 'Sunday 6:30 AM');
});

test('a swing window already played is never named: the lead is already hers', () => {
  const g = game();
  const amie = sideOf(g.amieMarlee, 2), marlee = sideOf(g.amieMarlee, 1);
  // Monday afternoon. Everything through Sunday night is final: Amie had nothing until Hockenson's 200 on
  // Sunday night took the lead for good, and only Walker is left. That swing window is over.
  for (const x of marlee.starters) Object.assign(x, { state: 'post', points: x.projected });
  for (const x of amie.starters) if (x.kickoff !== KICK.mon) Object.assign(x, { state: 'post', points: 0 });
  byName(amie, 'T.J. Hockenson').points = 200;
  const r = decide(g.amieMarlee);
  assert.equal(r.margins.find((m) => m.label === 'Sunday afternoon').leader, 1);
  assert.equal(r.margins.find((m) => m.label === 'Sunday night').leader, 2);
  assert.equal(r.type, 'early');
  assert.equal(r.title, 'Amie is projected to lead from Sunday on');
  // The same lead taken in a window still to come is a swing, as before.
  byName(amie, 'T.J. Hockenson').state = 'in';
  assert.equal(decide(g.amieMarlee).title, 'It comes down to Hockenson on Sunday night');
});

test('the named player is one still to play in that window', () => {
  const g = game();
  const kyra = sideOf(g.kyraMaya, 6);
  // Gibbs's game is on: his window is still upcoming, and he is still the one.
  Object.assign(byName(kyra, 'Jahmyr Gibbs'), { state: 'in', points: 5 });
  const r = decide(g.kyraMaya);
  assert.equal(r.type, 'swing');
  assert.equal(r.decider.last, 'Gibbs');
});

test('decide reads banked points from the payload sides when no carry is passed', () => {
  const s = (id, pts, carry) => ({ team_id: id, manager: `M${id}`, carry, starters: [{ player_id: id, name: `P ${id}`, slot: 'RB', points: pts, projected: pts, state: 'post', kickoff: '2026-12-27T18:00:00Z' }], bench: [] });
  const r = decide({ key: '2-6', winner: s(6, 120.25, 100), loser: s(2, 110, 140) });
  assert.equal(r.winner, 2);
  assert.equal(r.totals[2], 250);
  assert.deepEqual(decide({ key: '2-6', winner: s(6, 120.25, 100), loser: s(2, 110, 140) }, { carry: {} }).winner, 6);
});
