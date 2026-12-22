/* Week 15's two semifinals as hand-written live payload rows: ESPN projections as of Dec 16, 11:02 AM PT,
   Pacific kickoffs written in UTC. Every game is still ahead (state 'pre'). Shared by the playoffs tests. */
const KICK = {
  thu: '2026-12-18T01:15Z',      // Thursday 5:15 PM PT
  satAft: '2026-12-19T21:30Z',   // Saturday 1:30 PM PT
  satNight: '2026-12-20T01:15Z', // Saturday 5:15 PM PT
  sun10: '2026-12-20T18:00Z',    // Sunday 10 AM PT
  sun105: '2026-12-20T21:05Z',   // Sunday 1:05 PM PT
  sun125: '2026-12-20T21:25Z',   // Sunday 1:25 PM PT
  sunNight: '2026-12-21T01:20Z', // Sunday 5:20 PM PT
  mon: '2026-12-22T01:15Z',      // Monday 5:15 PM PT
};

let nextId = 1;
const p = (name, pos, slot, projected, kickoff, extra = {}) =>
  ({ player_id: nextId++, name, pos, slot, points: 0, projected, kickoff, state: 'pre', ...extra });

function game() {
  nextId = 1;
  const kyra = {
    team_id: 6, manager: 'Kyra',
    starters: [
      p('Omarion Hampton', 'RB', 'RB', 11, KICK.thu),
      p('Joe Burrow', 'QB', 'QB', 21.88, KICK.sun10),
      p('Drake London', 'WR', 'WR', 15.15, KICK.sun10),
      p('Harold Fannin Jr.', 'TE', 'TE', 11.66, KICK.sun10),
      p('Cam Little', 'K', 'K', 10.2, KICK.sun10),
      p('Garrett Wilson', 'WR', 'WR', 13.26, KICK.sun125),
      p('Blake Corum', 'RB', 'FLEX', 19.46, KICK.sun105),
      p('Broncos D/ST', 'DST', 'DST', 7.64, KICK.sun125),
      p('Jahmyr Gibbs', 'RB', 'RB', 22.18, KICK.sunNight, { injury: 'Questionable', injury_type: 'Ankle', injury_return: '2026-12-20' }),
    ],
    bench: [
      p('Jaylen Warren', 'RB', 'BENCH', 15.55, KICK.sun10),
      p('Kyren Williams', 'RB', 'BENCH', 14.34, KICK.sun125),
    ],
  };
  const maya = {
    team_id: 5, manager: 'Maya',
    starters: [
      p('Mike Evans', 'WR', 'FLEX', 14.39, KICK.thu),
      p('Ladd McConkey', 'WR', 'WR', 12.99, KICK.thu),
      p('DeVonta Smith', 'WR', 'WR', 14.05, KICK.satAft),
      p('Bijan Robinson', 'RB', 'RB', 19.42, KICK.sun10),
      p('C.J. Stroud', 'QB', 'QB', 15.32, KICK.sun10),
      p("Ka'imi Fairbairn", 'K', 'K', 10.28, KICK.sun10),
      p('Browns D/ST', 'DST', 'DST', 7.5, KICK.sun10),
      p('Tre Coleman', 'RB', 'RB', 18.25, KICK.sun125),
      p('Brock Bowers', 'TE', 'TE', 13.42, KICK.sun125),
    ],
    bench: [],
  };
  const amie = {
    team_id: 2, manager: 'Amie',
    starters: [
      p('Jaxon Smith-Njigba', 'WR', 'WR', 21.07, KICK.satAft),
      p('Caleb Williams', 'QB', 'QB', 16.78, KICK.satNight),
      p('Matthew Golden', 'WR', 'WR', 18.02, KICK.sun10),
      p('Steelers D/ST', 'DST', 'DST', 7.42, KICK.sun10),
      p('Chris Boswell', 'K', 'K', 9.94, KICK.sun10),
      p('CeeDee Lamb', 'WR', 'FLEX', 20.36, KICK.sun125),
      p('Ashton Jeanty', 'RB', 'RB', 15.12, KICK.sun105),
      p('T.J. Hockenson', 'TE', 'TE', 11.66, KICK.sunNight),
      p('Kenneth Walker III', 'RB', 'RB', 22.58, KICK.mon),
    ],
    bench: [p("D'Andre Swift", 'RB', 'BENCH', 14.21, KICK.satNight)],
  };
  const marlee = {
    team_id: 1, manager: 'Marlee',
    starters: [
      p('George Kittle', 'TE', 'TE', 14.09, KICK.thu),
      p('James Cook', 'RB', 'RB', 17.84, KICK.satNight),
      p('Josh Jacobs', 'RB', 'RB', 17.71, KICK.sun10),
      p('George Pickens', 'WR', 'WR', 13.99, KICK.sun125),
      p('Javonte Williams', 'RB', 'FLEX', 15.51, KICK.sun125),
      p('Amon-Ra St. Brown', 'WR', 'WR', 17.56, KICK.sunNight),
      p('Jared Goff', 'QB', 'QB', 15.02, KICK.sunNight),
      p('Will Reichard', 'K', 'K', 10.25, KICK.sunNight),
      p('Vikings D/ST', 'DST', 'DST', 5.08, KICK.sunNight),
    ],
    bench: [],
  };
  // The payload names its sides by who leads; nothing has scored yet, so the order is arbitrary.
  return { kyraMaya: { key: '5-6', winner: maya, loser: kyra }, amieMarlee: { key: '1-2', winner: amie, loser: marlee } };
}

const byName = (side, name) => [...side.starters, ...side.bench].find((x) => x.name === name);
const sideOf = (g, id) => (g.winner.team_id === id ? g.winner : g.loser);
// One advice item swapping `out` (a starter) for `inn` (a bench player), the shape build.py writes.
const swapItem = (out, inn) => ({ kind: 'swap', swap: { out: { player_id: out.player_id, name: out.name, slot: out.slot, projected: out.projected },
  in: { player_id: inn.player_id, name: inn.name, projected: inn.projected } } });

module.exports = { KICK, game, byName, sideOf, swapItem };
