# Fantasy Recap

Weekly recap page for the ESPN league "Fantasy Football for the Girls" (8 teams, PPR).
League facts (IDs, teams, managers, roster slots, playoff format) live in `league.json`, and that file is the source of truth.

## Harness: Fantasy Recap

**Goal:** produce the weekly recap (capture, write, voice-check, fact-check, ship) and the daily Coach
cards, without ever publishing anything unreviewed or touching a Vercel token.

**Entry point — applies to every prompt in this repo:** You MUST invoke the
`fantasy-orchestrator` skill *before* responding to any request about drafting, redoing,
tweaking, or publishing a recap; running or updating Coach cards; or diagnosing a stale
Live page/capture/deploy. It is the single entry point for this domain; do not craft a
response outside it. The orchestrator answers trivial or out-of-domain requests directly and
routes everything else to the right skill — see `.claude/skills/fantasy-orchestrator/SKILL.md`
for the full routing table. A change to `scripts/`, `site/`, or CI that isn't about recap
*content* is normal engineering work, not this harness — it still gets `code-reviewer`, per
the project's usual review practice.

The skills say *how* the work gets done. `docs/architecture.md` says *when* the automated tasks
run and what the Live and Coach pages compute. `docs/vercel.md` covers deploys and the Vercel dashboard.

**Harness change history**

| Date | Change | Target | Reason |
|---|---|---|---|
| 2026-12-22 | `coach-daily` runs as a daily cloud scheduled task (4:37 AM Pacific); the Mac task is paused | `docs/architecture.md` | First full cloud run merged and deployed on its own; no cards had shipped since Dec 2 |
| 2026-12-01 | `coach-daily` can run in a cloud routine (Pacific dates, REST open-PR lookup, waits for voice checks, never commits captures); trades removed completely (Step 5a is in git history); one voice round (flat or over-dialed: the checker's rewrite word for word or drop; rule break or no verdict: drop); hooks never authorize a commit | `coach-daily`, `fantasy-orchestrator`, `docs/architecture.md` | No run pushed Nov 24-30: Mac sleep, usage limits and failed voice checks. Round 2 alone cost about 339k tokens on Nov 30, and the trade deadline is Dec 2 |
| 2026-11-24 | Voice-first recap pipeline: write → `check.py` → voice-check → one truth-only fact-check; Week 11 becomes the calibration; scoreboard-led fields score ≤2 | `voice-check`, `recap-fact-checker`, `recap-write`, `fantasy-orchestrator`, Voice section | Recaps kept reading flat: the calibration and formula were fact-first, and each voice rewrite went back through a literal fact-check that sanded the jokes down |

## Data sources
- **ESPN** (primary): the league is **public** (the commissioner's setting since 2026-10-09), so it's read
  anonymously, with no cookies or secrets anywhere: `scripts/capture_node.mjs` in the cloud live update and as the
  local fallback, `api/live.py` on Vercel, and Claude in Chrome for the Tuesday capture:
  `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/2026/segments/0/leagues/698468554?view=...&scoringPeriodId=N`
  If ESPN answers 401 the league has gone private again; that's the commissioner's setting to fix, not a secret
  to add (`docs/vercel.md` §6). Still never ask for, copy, print, or store ESPN cookies (`espn_s2`, `SWID`) or
  any credentials.
- **ESPN CDN headshots** (public, no auth): `https://a.espncdn.com/i/headshots/nfl/players/full/<espnId>.png`,
  and `https://a.espncdn.com/i/teamlogos/nfl/500/<abbr>.png` for a D/ST. `scripts/analyze.py` writes the URL into
  each week's top scorers; the site falls back to a silhouette when ESPN has no photo (rookies, call-ups).
- **ESPN public NFL scoreboard** (public, no auth): `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=<season>&seasontype=2&week=N`
  says which NFL games are in progress, so a live box score can mark the players who are on the field right now.
  Both captures call it without cookies, and both treat it as best effort: if it fails, the capture still succeeds
  and the site just shows no "playing" stickers.
- **ESPN public NFL news** (public, no auth): `https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=50`,
  fetched by `scripts/fetch_news.py` in the cloud live update for the Week hub's ticker and "Latest news" section. Only an
  article's headline, link, publish time, byline, tagged ESPN athlete ids, lead photo URL (ESPN's own CDN only) and a
  derived tag (Injury, Team news or Feature; read off the headline and blurb, since ESPN's categories carry no injury
  marker) are kept, never its text, and only when it
  tags four or fewer players, one of them on a league roster, and nothing in it reads as off-field (lawsuits, arrests,
  suspensions, deaths). Lands in `data/<season>/news/latest.json`, never committed. Best effort like the scoreboard: a
  failed fetch, or a file over 36 hours old, just means the page has no headlines.
- **ESPN scoring lines** (part of the same ESPN capture): ESPN's own points for each stat a player
  earned them with (`appliedStats`), paired with the stat behind it, ride along in `espn.json` as
  `scoring`: `[{stat, value, points}]`. The stat ids are ESPN's; `scripts/analyze.py` names the ones this
  league can score and folds anything else into one "Other scoring" row, so a player card's rows always
  add up to his total (`scripts/check.py` asserts that). Weeks captured before this don't carry the field,
  and the site simply shows no breakdown for them.
- **ESPN injury designations** (part of the same ESPN capture): each rostered player's `injuryStatus`
  (`QUESTIONABLE`, `DOUBTFUL`, `OUT`, `INJURY_RESERVE`, `SUSPENSION`, ...) rides along in `espn.json` as
  `injury_status`, with ESPN's `injury_type` ("Hamstring") and `injury_return` (the day ESPN expects him back) beside
  it. All three come from one extra read of ESPN's player-card view (`view=kona_playercard`), since the box score view
  a played week is captured from carries no designation at all. It's what the Coach page and the box-score injury
  pills are built on. Weeks captured before this existed simply don't carry the field (or carry it null for everyone),
  and the site treats that as "we don't know", never as "healthy".
- **ESPN next week** (same ESPN capture, `fantasyCapture('next')`): rosters and projections for the week
  ahead, from `view=mRoster&scoringPeriodId=N+1` plus the season schedule for the pairings. Lands in
  `data/<season>/next-week/espn.json` — deliberately not under `week-NN/`, where the site would read it as the
  week in progress and it would take over the Live page. Never committed (`.gitignore`); it's recaptured on every
  live update and stale the moment the week starts. ESPN can be days from publishing next week's projections, so
  the page checks before quoting one.
- **FantasyPros MCP**: rankings, projections, injury news, player context. Pass `league_key` explicitly on every league-scoped call.
  Maya is on the free tier. Waiver Finder is premium and its upsell has already been shown. Trade Finder and Trade
  Analyzer are premium too; relay their disclosure once, the first time either gates a call
  (`trade_finder_disclosure_shown` in `latest.json` records whether it has been). `latest.json`'s `fantasypros` field (`reached`, `checked_at`, `error?`) records whether that day's run actually reached the MCP; `scripts/check.py` requires it on snapshots from 2026-10-13 on. `coach-daily` builds its
  start/sit and waiver ideas from free-tier tools instead of the gated finders. It makes no trade ideas (removed
  Dec 2026, at the trade deadline); `scripts/trade_eval.py` is kept for next season.
- **FantasyPros daily snapshot** (`data/<season>/fantasypros/latest.json`): the finished, voice-checked Coach cards
  `coach-daily` writes once a day for every team, keyed by week, including this week's written advice for each
  computed card (keyed by situation, see `docs/architecture.md`), each team's one-line card quip (`summary`, 110
  characters at most), the week's league-wide "Coach's take" paragraph (`weeks.<n>.league`, keyed by the league's
  situation) and, top level, each team's written season-audit copy (`audit`, keyed by audit key). Yesterday's
  entries are reused while their key is unchanged; the build shows written copy only while its key still matches
  and falls back to the computed wording otherwise. Committed through its own auto-merging PR, opened by `coach-daily-pr.yml` from the branch `coach-daily` pushes (small,
  factual, derived data, like `data/player_names.json`, so no review). `site/build.py` treats it as best effort: a
  missing, malformed, or stale (>36h old) file just means ESPN-only Coach cards (written season-audit copy still
  applies while its key matches, since the key names its exact situation).
  The same file carries two data blocks that are not written advice: `player_stats` (season totals behind the Key stats
  tiles and the lineup cards' role chips) and `matchups` (`scripts/fp_matchups.py`: FantasyPros' rank out of 32 and star
  rating of each NFL team's matchup at each position for the live week, behind the lineup cards' "WR matchup" chip; it
  has no opponent or home/away, and a block for any other week is ignored).

## Privacy
- The raw ESPN payload includes members' last names, ESPN IDs and notification settings. **Do not commit it.**
  Save only trimmed data (team ID, players, slots, points, projections, transactions) under `data/`.
- Recaps use first names only.

## Layout
- `data/<season>/week-NN/`: trimmed per-week data (JSON)
- `data/<season>/next-week/`: the week-ahead capture behind the Coach page's "next week" tab (uncommitted)
- `data/<season>/news/latest.json`: ESPN headlines about rostered players, for the Week hub (uncommitted)
- `data/<season>/schedule.json` (optional): `{"<week>": [[team_id, team_id], ...]}`, the real remaining matchups for the
  playoff odds; without it they draw random opponents
- `data/<season>/fantasypros/latest.json`: `fantasy-coach-daily`'s rolling snapshot of FantasyPros-sourced Coach
  cards and roster ideas (committed)
- `data/<season>/fantasypros/history/<YYYY-MM-DD>.json` + `index.json`: one dated copy of that snapshot per Pacific-time day (a rerun the same day overwrites it)
  (written by `scripts/snapshot_history.py`, committed in the same PR), so reflection can read how the team shifted over time.
  `recap-write` may use them as leads for what to look up, but they are Claude-written advice, never a source for a recap claim.
- `recaps/<season>/week-NN.json`: the written recap (awards, callouts, blurbs). Content only, no HTML.
- `site/`: template + build script → `site/dist/index.html`/`preview.html` (Claude-artifact-shaped, legacy),
  and the standalone Vercel builds `web/` (published site) and `web-preview/` (draft review copy)
- `site/bts/`: the Behind the scenes page (`#behind-the-scenes`, sections `.big/.data/.api/.harness/.deploy/.safe/.cheat`): `page.html` (markup, copy),
  `bts.css` and `bts.js` (all `bts-` prefixed), and `sprite.svg` (its illustrated icons, shipped once per document). `site/build.py`
  stitches them into `template.html`. Its claims about how the site works are audited in `docs/behind-the-scenes-audit.md`;
  change the copy and that file together.
- `site/coach/`: Coach's league-wide modules (This week's "Around the league" and the Coach tab's name picker).
  One pure
  insight function per file (`vitals`, `fixes`, `byeDamage`, `battles`, `pickups`, `strengthMap`, `callouts`,
  `tradeMatches`, `take`), the editable headline list `headlines.js`, `landing.js` (markup) and `coach.css`.
  `site/build.py` inlines them into `template.html`. They run in the browser so they refresh with `/api/live`;
  `tests/coach/*.test.js` (run with `node --test tests/coach/*.test.js`, also in CI) check them against the Week 6
  golden values in `tests/fixtures/week-06/`. `tests/coach_preview.py` renders the Coach tab for a look in a browser (the league modules are in `tests/hub_preview.py`'s pages).
- `site/live/`: the Live scoreboard's logic (`live.js`, pure, tested by `node --test tests/live/*.test.js`) and CSS;
  `site/build.py` inlines them into `template.html`. `tests/live_preview.py` renders its states for a look in a browser.
- `site/playoffs/`: the Playoffs tab (`#playoffs`, shown only while a playoff game is on the board): `decider.js` (who
  each game comes down to), `lineup_news.js` (the injuries that change a lineup), `page.js` (the tab's model and
  markup) and `playoffs.css`, pure functions over the live payload; `site/build.py` inlines them like
  `site/live/live.js`, and `node --test tests/playoffs/*.test.js` (also in CI) checks them
- `site/team_profile.py`: the team profile's audit cards (and their keys) and roster moves; pure functions shared by
  `site/build.py` and `scripts/coach_brief.py`
- `site/playoffs.py`: the Standings page's playoff odds, projected bracket and, once the season is over, the set field (stdlib-only Monte Carlo, read by
  `site/build.py` into `season.playoffs`), and the Week hub's `stakes()`: each team's odds with a win and with a loss
- `api/live.py`: the Vercel function behind `/api/live`, which recomputes the live week from ESPN per request
- `scripts/`: `capture.js` (runs in Chrome), `receive.py` (localhost receiver that also serves capture.js),
  `capture_node.mjs` (headless capture, no login), `espn_fetch.py` (capture.js's Python twin for `/api/live`), `analyze.py` (→ `facts.json`),
  `check.py` + `check_recaps.py` (data and recap checks, run by the CI `checks` workflow),
  `coach_brief.py` (the computed Coach cards and season-audit cards and their keys, which `coach-daily` writes advice for),
  `trade_eval.py` (finds and scores trades for both teams against its ground rules; unused since `coach-daily` dropped trades in Dec 2026), `deploy.sh` + `vercel_build.sh` (deploy),
  `dev.py` (`npm run dev`, alias `dev:vercel` for v0: local server for `web-preview/`, or `web/` with `--prod`, plus `/api/live`; rebuilds and reloads on change; never a deploy path),
  `site_guard.py` (stops CI from deploying over a recap `main` doesn't have yet),
  `fetch_news.py` (ESPN headlines for the Week hub, best effort),
  `snapshot_history.py` (archives `fantasypros/latest.json` into `history/`),
  `make_icons.py` (draws the home-screen app icon into `site/icons/`, committed; `site/build.py` copies it and writes `manifest.webmanifest`)
- `.github/workflows/`: `checks.yml`, `live-update.yml` (capture + deploy) and `coach-daily-pr.yml` (opens coach-daily's auto-merging PR from its pushed branch); `coach-daily` runs as a Claude cloud scheduled task and the weekly recap routine on Maya's Mac, see `docs/architecture.md`
- `tests/`: unittest suites for `check_recaps.py`, the Bash guard hook, the Coach page's written copy, the team
  profile and its playoff odds chip, the playoff odds, the trade evaluation, the Week hub's wire, stakes and headlines, and the news filter (also run by `checks`);
  `hub_preview.py` renders the Week hub's two states for a look in a browser
- `data/player_names.json`: cache of names resolved via ESPN's public athlete API

## Published pages
- `docs/vercel.md` explains the deploy model and the Vercel dashboard for Maya; keep it true if this section changes.
- **League website (Vercel, what the league uses):** https://fantasyforthegirls.vercel.app (the only domain the repo uses), built from `site/dist/web/`.
  Deploy only with `scripts/deploy.sh`: it builds locally (including the uncommitted live week) and uploads a prebuilt
  bundle. Vercel's own git integration is off for `main` in `vercel.json` — a merge alone can't build-and-wipe the Live page —
  but a push to `main` touching `recaps/`, `data/`, `site/`, `scripts/`, `api/`, `league.json`, or `vercel.json` does
  trigger `live-update.yml` to run that same `scripts/deploy.sh` within minutes (`docs/vercel.md` §3). `scripts/deploy.sh`
  run by hand stays as a manual backstop. The site sends
  `noindex` (header, meta tag, robots.txt): public to anyone with the link, but kept out of search results.
  `/api/live` keeps the Live page fresh between deploys, reading ESPN anonymously; if ESPN refuses (the league
  went private) it answers 503 and the page shows its baked data. Needs `vercel login` on this Mac. Never read or print `.env.local`
  or Vercel tokens.
- Branch previews (Vercel, automatic): every push to a branch other than `main` gets its own preview URL, built on
  Vercel's servers from that branch's committed data only (the draft copy), plus the live week borrowed from the
  league site (`FANTASY_LIVE_FROM`, best effort, `docs/vercel.md` §3). For design and
  code review; the link shows on the PR. Same Deployment Protection as below.
- Preview (Vercel, for Maya): `scripts/deploy.sh --preview` deploys `site/dist/web-preview/` (drafts included) to a
  new throwaway `fantasy-recap-*.vercel.app` URL every time it runs. Drafts are reviewed here before they go to the
  website. Deployment Protection (Standard) puts every deployment URL, previews included, behind a Vercel
  login, so only Maya can open it; only the production aliases are public (`docs/vercel.md` §7).

## Recap content
- Matchup results, high/low scores, standings: the page already shows these (scorecards, standings), so the
  copy never restates them. It jokes about them.
- Good decisions: waiver pickups that paid off, smart benchings/starts
- Bench blunders: points left on the bench (optimal lineup vs actual)
- Unexpectedly screwed: injuries mid-game, big misses vs projection, bad-luck losses (e.g., 2nd-highest score but lost).
  Events must be verified from FantasyPros' injury/news desk when one exists (`recap-write`'s context-gathering step); never invent one.
- Rookie glossary: 3-5 football/fantasy terms used in that week's recap, defined in one friendly sentence each.

## Voice
This is the voice for everything Claude writes on the site, not just the weekly recap: recap copy, Coach cards, Live page copy, labels, empty states. Cheeky, a little smug, on everyone's side, like the friend at the watch party who's actually paying attention, dialed by surface (below). The league is "Fantasy Football for the Girls" and for most members this is their first season, so explain jargon in passing ("flex, the wild-card spot") and never talk down. Never a stats recap with a joke sprinkled on top.

**Calibration.** Read `recaps/2026/week-11.json` before writing anything. Maya wrote it, and it's what this voice sounds like when it works: every section leads with a funny premise, and the facts only show up to serve it. Weeks 1-10 are not calibration; they lead with scores and stat lines and read like a box score. Add a newer published recap only when it reads at Week 11's level.

**The formula. Joke first** (recap copy; Coach cards stay advice-first per the dial table below). Lead each section with the funny angle on what happened; the fact is the setup inside the joke, not the content. Readers see the scoreboard (who won, the score, the margin) right above the copy, so a section that opens with it, or has nothing but it, is a scorecard, not a blurb. A margin can still appear as a beat inside a joke (Week 11: "Marlee won by 59.46" between two jokes; "spare 6.30 and a penny"). The Week 11 shape:
- "Maddie couldn't pick a side in Ravens vs. Panthers, so she started both. Whoever won, she won."
- "Kyra is still in first place, which is technically true and has never sounded less impressive."
- "Dak Prescott was the best player in the league this week. Maddie would know. She watched."
- "Amie set a perfect lineup in Week 2 and lost. She did it again this week and won. It took nine weeks for the universe to process the refund."

One main joke per section (headline, dek, each matchup blurb, each game ball/flag/tough break), and a second beat only when it builds on the first (Week 11's 2-4: the bold call, then the commissioner who has seen her own lineup). Cut beats that just sit next to each other. Scoreboard test: if a section opens with the winner, score or margin, or has no joke left once you delete those, rewrite it. Deletion test: if removing the joke leaves the sentence reading the same, it was a fact with a qualifier stapled on ("no excuse required"). Older turns that still work (the fact, then the line that makes it funny):
- "Cambri's 153.96 would have beaten six of the other seven teams." → "She drew the seventh."
- "Amie started the best possible lineup and still lost." → "...which feels illegal but isn't."
- "Ja'Marr Chase scored 3.2 against a 19.9 projection." → "Ja'Marr Chase forgot it was game day."
- "Marlee left George Pickens on her bench for 28 points and lost by 20.98." → "She lost to a man she personally chose to sit."
- "Maddie's quarterback finished below zero." → "...which takes commitment."
- "Stafford outscored Burrow by 10.8, and Kyra won by 5.82." → "Her gut basically won this one."

Get the joke from something true and checkable: a team name, a real callback, a stat that's absurd on its own. Allowed: playful personification of players, luck, projections and the fantasy gods, and obviously hyperbolic asides to the reader. Not allowed: stating as fact a real person's mood, intent, effort, injury cause, or any off-field event. Other techniques: deadpan hyperbole, a 2-6 word coda that never re-explains the joke, an accurate pop-culture tie-in, team-name wordplay, a fourth-wall aside to Maya.

**Mechanics.** No em dashes in site copy; use a period or comma. Short sentences, one stat line per player, one comparison per blurb, and don't explain or moralize after the joke lands. **Numbers budget:** a number goes in the copy only when it's part of the joke (Dak's 70.32 points from the bench; Purdy's 22.2 on the bench against Daniels's 17.06 in the lineup). Aim for two or fewer per matchup blurb; more only when each one sets up the joke. Everything else belongs in the award `stat` chips. Any number that does appear stays exact. **No recycled punchlines:** never reuse a punchline shape or stock phrase from the last three published recaps.

**Punch at decisions, hug the person.** Roast lineup decisions, projections, stat lines, the fantasy gods, never a manager's character or competence. A manager can take more than one joke in an issue when each is about a different decision (Week 11 had three on Cambri's lineup calls); what she never gets is a joke about who she is. Maya's own team gets roasted too, by name, same as anyone else's.

**Serious moments: play it straight.** A season-ending injury or real bad news gets one warm, plain sentence and nothing else — no joke here or about the other side of the same matchup. Never guess at an injury or its cause; cite a real source (see Recap content) or leave it out.

**Running threads.** Pull on whichever threads this week's facts actually revive (Week 11 used several); never force-feed one the week didn't earn, and never lean on a retired one. Drawn from the published recaps (Weeks 1-15); `recap-ship` refreshes this list in each publish PR (add live threads, retire dead ones, cite weeks):
- Mark Andrews: dropped by Maya, then Marlee's up-and-down tight end (Weeks 1, 2, 3).
- Maya's flex and Mike Evans: Evans outscoring her starter from the bench (Weeks 4, 5; flex flop Week 1), and again at WR, "Mike Evans, bench correspondent" (Week 11). Week 12 she started Evans (5.9) and benched DeVonta Smith's 43: "DeVonta Smith took his seat", "Both men do beautiful work for Maya, as long as she isn't using them." Week 13 she benched him for Nico Collins and Evans outscored Collins: "The Mike Evans experiment, replicated", "which in science is good news". Same week, her early games carried her and the rest collapsed: "Maya's team, it turns out, only works mornings." Week 14 she started DeVonta Smith and he caught none of his four targets: "Past performance is not a guarantee of future results." Week 15 Evans scored 15.6 in her flex on Thursday before leaving with an Achilles injury (stated plainly in the 5-6 blurb).
- Marlee's Michael Wilson: benched for big games (Weeks 3, 4), started over George Pickens (Week 5). Parked in Week 8 out of respect for Lamar Jackson's injury, so it's still live.
- Marlee's namesake, Amon-Ra St. Brown: zero on her bench (Week 6), back in the lineup earning the name (Week 7), 25.8 in her season-high 184.92 (Week 10), led her receivers (Week 12).
- Marlee's bench seat: she lost to George Pickens from her own bench (Week 5), started him most weeks since, then Josh Downs scored in the same seat (Week 13), "Different man, same chair."
- Maddie's quarterbacks: Jaxson Dart 0.8 (Week 2), Tyler Shough −0.16 (Week 5), Bryce Young 5.42 (Week 7), "the curse". Week 10 flipped it: she benched Dak Prescott's five touchdowns for Young and won anyway, "she walked him over and held the door". Week 11 did it again (Dak 35.9 on the bench, a win anyway): "Dak Prescott, unpaid intern", "working for exposure". Week 13 she started Dak (two interceptions and a fumble) with Bryce Young's 20.2 on the bench and lost by 1.36. Week 15 she started Young over an available Dak and he threw four touchdowns: "Bryce Young, by choice", "This time it was a choice."
- Cambri losing games she should win, "her superpower" (Weeks 1, 3, 5; Week 7 with the winner on her bench). She has headlined Weeks 5 and 6, so keep her out of the headline for a while (kept out Weeks 7, 8, 9, 10, 11, 12, 13, 14, 15). In Week 8 she started Pollard and won ("This week she started Pollard"); Pollard won it from her flex again in Week 10. Week 11 lost with J.K. Dobbins's zero in her flex, "found a new way to lose". Week 13 reversed it: 49.04 left on her bench, the most in the league, and a win, "Won one her bench tried to lose", "Same superpower, pointed the other way." Week 14, already eliminated, she left 37.3 on her bench, the most in the league again, and won: "purely recreational."
- Kyra's gut at quarterback: Stafford over Burrow and right (Week 2), Burrow over Stafford and right again (Week 8), "the gut is now taking appointments" (Week 8), and a third time, right again (Week 10). Week 13 Burrow and Stafford tied at 10.24, "Kyra's gut finally drew a tie" (dek). Same week she blew a nearly seven-touchdown lead, "Kyra lost a game she had nobody playing in."
- The projection vs. Bhayshul Tuten, as a court case: "the projection loses its case" (Week 6), "repeat offender" weighing a plea deal (Week 8).
- Waddle Deez Nutz benching its own Waddle: "Loyalty pays" when she started him (Week 2), namesake on the bench (Week 6), five straight weeks benched, "the team name is not a suggestion" (Week 8), a sixth straight week and right this time, "Correctly, this time" (Week 9).
- Cambri benching Travis Kelce: he outscored her starter from the bench (Weeks 2, 9). Week 9 used Taylor Swift's "The Man": "Cambri had the man, and she sat him." Week 11 she started him for 25.4 and lost anyway, "...Ready for It? The record wasn't."
- Maya's pickup habit: 32 pickups, the most in the league, "Add to cart, 32 times" (Week 9); "leads the league in pickups" (Week 11).
- Maya vs. Amie: Amie's big weeks keep running into Maya's league high (Weeks 2, 9), "Maya owes her a fruit basket" (Week 9).
- Samantha's Stefon Diggs: on her bench nine of ten weeks, scoring there in Weeks 1 and 10, "less a lineup error than a standing arrangement" (Week 10).
- The season high: Amie's Week 1 177.96 stood until Marlee's 184.92, "It was a good record. It's over now." (Week 10). Maddie broke it with 186.78 in Week 14, a week after she was eliminated: "The trophy is out of reach. The screenshot is not." (headline), "It was a scrimmage. Nobody told Maddie."
- Marlee's back-to-back weekly highs (Weeks 10, 11), the second against first-place Kyra, "still in first place, which is technically true" (Week 11).
- Amie's perfect lineups: lost anyway in Week 2 ("feels illegal but isn't"), won in Week 11, "It took nine weeks for the universe to process the refund." Week 12: most points in the league at 6-6, "This week it noticed the mistake." Week 13 she clinched: "this week gave up and handed her a playoff seed." Week 14 was her third perfect lineup, the most in the league: "Some weeks the other team is just perfect, and for the third time this season, Amie literally was."
- Samantha's courtroom: she's in law school (per Maya), "No further questions" with Exhibits A and B (Week 9), "decided on the merits" after her projected-first, finished-last week (Week 11). Pairs with the Tuten court case. Week 12 made her roster a law firm: the new hires did the heavy lifting while Allen, Chase and Hall "barely billed", plus "The 12:49 a.m. filing". Week 14: "Breece Hall is still a senior partner at Samantha's firm. At the Jets he now shares an office", "which is how associates make partner"; she had both quarterbacks in the Bills-Packers shootout and lost, "Great game. Wrong scoreboard." Week 15 she and Tara split the Bills: "Samantha got custody of the quarterback, and the court ruled for her by 2.46, in absentia", because she's in Africa on a family trip (per Maya, Week 15). Same week she hired Sean Tucker on Sunday morning and he took Breece Hall's spot within two minutes: "Hall has been moved to of counsel."
- Maddie's bench: three straight wins with a 30-point player on it (Dak in Weeks 10 and 11, Jonathan Taylor in Week 12), "her bench may be load-bearing" (Week 12). Week 13 headline: "This week the star was Bryce Young, and the trick came up 1.36 points short."
- Jahmyr Gibbs's 48.2 for Kyra, the biggest game of the season by anyone on a roster: "Thanksgiving, catered by Jahmyr Gibbs" (Week 12).
- Resting: the recap-author-as-defendant bit about Maya (Weeks 4, 5, 6). Skip it for a few weeks.
- Serious: Lamar Jackson, thumb surgery and IR (Week 8). No jokes about it, and go easy on Marlee's matchup while he's out.
- Serious: Josh Jacobs, broken finger and surgery, up to three weeks (Week 9). Maya asked for one light touch, the KATSEYE "Pinky Up" choreography line; otherwise keep it plain.
- Serious: Drake Maye, feared fractured ankle that could end his season (Week 10); out at least six weeks per FantasyPros (2026-11-22). No jokes about him. Maya chose to roast Cambri's lineup calls in Week 11 anyway, so her matchup is fair game again; Maye himself stays off-limits.
- Serious: Deshaun Watson, season-ending knee injury (Week 12). No jokes about him. Week 12 kept the whole Cambri-Tara matchup plain.
- Serious: Tucker Kraft (Cambri's), carted off Sunday night with a season-ending MCL injury (Week 14). Plain tough break, no jokes about him. Maya chose to keep the jokes in Cambri's matchup anyway, as she did for Maye in Week 11.
- Serious: Bucky Irving (Maya's) won't play Week 15 and could miss the rest of the season (FantasyPros, 2026-12-16). Week 14's tough break names no cause: FantasyPros cites an ankle, and the separate reports about his NFL future are off-field, so they stay out. No jokes about him; Maya kept the jokes in her own matchup. Week 15 names him plainly as out in the 5-6 blurb, at Maya's choice.
- Maddie's Panthers: she started both sides of Ravens vs. Panthers (Week 11), "started the right Panther" (Week 12), then three Panthers in a Carolina win for her season record: "This week she picked one three times" (Week 14); "Chuba Hubbard carried the ball 31 times, which is less a game plan than a lifestyle." Week 15 she started Young and Hubbard and the Bengals defense playing them (−8): "Cambri won a game Maddie mostly played against herself."
- Tara's quarterbacks: Brock Purdy outscoring her starter, Jayden Daniels, from the bench (Week 11, "started the one who scored fewer points"; Weeks 13 and 14, "for the third time in four weeks"; Week 15, "his fourth time since Week 11", with Jason Myers outscoring her starting kicker from the bench too: "Tara had a menu and ordered the wrong two things.").
- Injury, not serious: Jahmyr Gibbs's ankle kept him out of Week 14 (a game-time decision, stated plainly in the 5-6 blurb); he came back in Week 15 and ran for two touchdowns.
- Amie's birthday (per Maya): Dec 20; she had the league over for Bills-Bears on Dec 19, and her Caleb Williams (started over Patrick Mahomes) was in it: "Started her own birthday present", "Amie started hers at quarterback" (Week 15).
- Injuries, Week 15: Drake London (Kyra's) concussion and Amon-Ra St. Brown (Marlee's) ribs, both plain tough breaks; Trevor Lawrence (Maya's) concussion protocol and Mike Evans's Achilles named plainly in 5-6. Maya chose to keep jokes in the 5-6 and 1-2 blurbs built around the week's injuries ("Same week, better luck.", "Both teams lost someone this week."), over voice-check's objection.
- Injury, not serious: Jayden Daniels hurt his ankle in Week 13 (MRI clean, expected to practice, per FantasyPros). Stated plainly in Tara's tough break and once in the 4-5 blurb at Maya's request; the joke was Maya's collapse, never the injury. Kyren Williams's toe (Week 13) got a plain tough break too.
- Retired: Kyra vs. Maya (both started a zero in Week 14, "Consider this the trailer"; Kyra won the Week 15 first-round rematch), Ja'Marr Chase "forgot it was game day" (Week 1; he remembered, Week 8; Week 11 called back his Week 1 bust once, "Nobody asked for a sequel", so leave it alone now), the Waddle bet (last seen Week 3), Christian Watson on Tara's bench (paid off Week 5), Tara's Quinshon Judkins flex (Weeks 1, 3; paid off, and the recap formally retracted, Week 7), Tara and Christian McCaffrey (lost with his 46.3, Week 10; lost with her kicker outscoring him, Week 11; won with him, "The collection is complete.", Week 13), Maddie's comeback (last place to fifth, "Comeback of the century", Week 12; eliminated by 1.36 against Samantha, "Step two has been cancelled.", Week 13), Amie's JSN Derulo namesake (Week 13, "Ridin' solo."; Maya retired it in Week 14 as worn out, so no more Jason Derulo bits).

**Dial by surface:**
| Surface | Dial |
|---|---|
| Headline / dek | Full personality; the dek stays short |
| Matchup blurbs, game balls, flags | One joke, coda optional |
| Tough breaks | Warm, no joke at all for real injuries |
| Glossary | Teach first, this week's example as the wink |
| Coach cards | Advice first, one line of personality |
| Labels, empty states | Short and warm, a wink at most |

**Before you call it done:** would a friend screenshot this line for the group chat? If not, rewrite it. Run the deletion test on every blurb. The jokes can exaggerate; every number stays exact.

## Design
- Palette "Tailgate pop": cobalt (navigation, links, scoreboard), tangerine (game balls), bubblegum pink (flags),
  lime (highlight badges), navy ink. Pop colors are fills with ink text on top, never text on white.
  Green/red only as small W/L labels. All tokens live in `site/template.html` `:root` (plus dark-mode blocks).
- UI style "Sticker book": 2px ink outlines, hard offset shadows, a few slightly tilted badges.
- Fonts: Big Shoulders Display (headings, scores), Figtree (body), DM Mono (numbers), Fredoka (small badge labels).
  Maya found the cursive script (Yellowtail) hard to read, so no script fonts.
