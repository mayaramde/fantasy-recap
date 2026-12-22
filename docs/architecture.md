# Architecture

When the site's automated pieces run, and what the Live and Coach pages compute versus what a
daily skill authors for them. Reference for a human reading the codebase; the skills in
`.claude/skills/` own *how* each job is done.

## League rules

ESPN's league settings, mirrored in `league.json` (the source of truth; edit it, not the code, if a rule changes):

- **Regular season**: Weeks 1-14, one week per matchup, no matchup tiebreaker (a tie stands and counts as half
  a win in the standings), no home-field advantage, no bonus wins.
- **Playoffs** (`playoffs`): top 4, **no byes**. Seeds 1v4 and 2v3 play Week 15; the championship is the two
  teams' combined points over Weeks 16 and 17 (`championship_weeks: 2`). Seeding ties go to total points for;
  no reseeding; no playoff home-field advantage; everyone else plays a consolation ladder.
  ESPN keeps each two-week game as one matchup period (16) over scoring periods 16 and 17
  (`scheduleSettings.matchupPeriods`), and `status.currentMatchupPeriod` reads 16 all through Week 17. So both
  captures (`capture.js` and its twin `espn_fetch.py`) take the week from `status.latestScoringPeriod`, find its games
  by their matchup period, and report each side's points for that week alone, with what she banked in the earlier
  week as `carry` (ESPN's totals run across both weeks, so the capture takes it back off). Each game also carries
  ESPN's `playoff_tier`: `WINNERS_BRACKET` is the title game, `WINNERS_CONSOLATION_LADDER` third place. ESPN names no
  winner until Week 17 is over, so Week 16 counts as complete once ESPN's scoring period moves past it, with every
  result `-` (and an earlier week never takes ESPN's two-week winner, even recaptured later). Downstream the game is
  the two weeks together: `analyze.py`'s margins, and in the page payload each side's `points`, `projected`,
  `optimal` and `live_projection`, include `carry`, so every scoreboard, margin and W/L agrees with ESPN's result;
  `week_points` is this week alone, and the Live and matchup pages show it under the score ("X this week, Y from
  week one"). Week one's `-` shows no W/L badge and no final-score stickers. `site/playoffs.py`
  simulates and draws exactly this bracket. It derives byes from the field size (a power-of-two field has
  none), so the Standings page's Bye column and stickers can't disagree with the bracket.
  The Playoff picture also draws the consolation ladder behind a toggle (`season.playoffs.ladder`, only when
  `consolation_ladder` is true and exactly four teams miss the playoffs): Week 15 plays seeds 5v8 and 6v7, then the
  winners meet for 5th and the losers for 7th, the last round totaled over `championship_weeks` like the final. That
  was a guess, and checked against ESPN when Week 15 was set (2026-12-16) it was wrong: ESPN plays 5v6 and 7v8.
  So once the regular season is over, the guess steps aside. `site/build.py`'s `postseason_pairs()` reads ESPN's
  real first-round games from whichever capture covers Week 15 (the live week, or the week-ahead capture before it),
  and `playoffs._field()` turns them into `season.playoffs.field`: the title and consolation games with final seeds
  and each favorite's odds. With a field, `ladder` is null, the Playoff picture shows the field above its bracket
  and says the seeds are final, and the last regular-season recap gets a one-row "Playoffs" strip above its Scoreboard (the four seeds and a
  button to the full Playoff picture).
  Later rounds depend on who wins, so the field box names when they get set rather than guessing them; the chalk
  bracket under it still draws the projected final, as projections.
- **Transactions** (`transactions`): lineups lock per player at his game's kickoff (the Coach page's "locked"),
  waivers with no season limit, a 1-day waiver period, waiver order reset each week to inverse standings, and
  eliminated teams are not locked out of moves during the playoffs. The Coach page's waiver order is ESPN's own `waiverRank`
  (captured as `waiver_rank`, read by `build.waiver_order` from the newest capture), since ESPN's tiebreaks aren't ours;
  captures from before the field fall back to the standings upside down.

## Schedule

- **Cloud live update** (`.github/workflows/live-update.yml`, GitHub Actions) runs on two kinds of trigger:
  - **Scheduled**: hourly during NFL game windows plus a daily 7:30 AM EDT run (see the workflow's own cron
    comments for the exact holiday-window coverage). Captures the current week headlessly
    (`scripts/capture_node.mjs`, same `capture.js` trimming), then the week after it (`capture_node.mjs next`) for
    the Coach page, a step allowed to fail without taking the live scores down with it. Skips the rest of the run
    once that week's recap is already published — nothing left to show live. Before the build it also fetches
    ESPN's public headlines for the Week hub (`scripts/fetch_news.py`), another step allowed to fail.
  - **Push to `main`**, scoped to the paths that affect the site (`recaps/`, `data/`, `site/`, `scripts/`, `api/`,
    `league.json`, `vercel.json`): deploys within minutes of a merge, and — unlike the scheduled trigger — never
    skips, since it fires because something (often a just-published recap or a coach-daily snapshot) needs to go
    live now.
  - Either way: analyze + check, then `scripts/site_guard.py` refuses to deploy if the live site has a published
    recap that `main` doesn't (a recap shipped from the Mac whose PR hasn't merged), then `scripts/deploy.sh`.
    Nothing is committed. On failure, a step opens (or comments on) a GitHub issue — a message mentioning "ESPN
    401" means the league is no longer public on ESPN (every ESPN read is anonymous; there are no ESPN secrets).
- **`fantasy-weekly-recap`** runs Tuesdays around 8:15 AM: invokes `fantasy-orchestrator` to capture last week
  (final), draft and fact-check the recap, open the `Week NN recap draft` PR, and deploy a review preview. It stops
  there. Maya approves the preview before `recap-ship` publishes and opens the `Publish week NN recap` PR — merging
  that PR is what triggers the push-deploy above.
- **`fantasy-coach-daily`** runs once a day: invokes `coach-daily`, which writes FantasyPros-sourced Coach cards
  (start/sit, waiver ideas, injury/news changes since yesterday) to `data/2026/fantasypros/latest.json`
  and archives a dated copy as `history/<date>.json` (plus a compact `history/index.json`), then commits and pushes a
  `coach-daily-<date>` branch. That push is all it does on GitHub: **`coach-daily-pr.yml`** (GitHub Actions) checks the
  branch changes only those snapshot files, re-runs `check.py`, opens the PR with auto-merge, and closes older
  coach-daily PRs. Copy gets one `voice-check` round: a flat or over-dialed card takes the checker's rewrite word for word (if it keeps the
  facts and the rules) or is dropped, and a rule break or a card with no verdict is always dropped. It makes no trade ideas (removed Dec 2026, at the trade
  deadline). A branch with no history copy still ships its cards, but gets a `coach-daily history copy
  missing` issue so the archive can't silently stop again. Likewise it asks ESPN which week is live and opens a
  `coach-daily wrote no live-week cards` issue when that week has no published recap and the snapshot has nothing for it (Nov 9-11 2026 shipped none). It uses the `COACH_DAILY_PR_TOKEN` secret, not the built-in token, so `checks` runs on the PR and
  the merge fires the push deploy. On failure it opens (or comments on) a `coach-daily-pr failing` issue. Needs "Allow auto-merge"
  and "Automatically delete head branches" on in the repo settings. It runs the copy of itself on the pushed branch, so its
  file check keeps coach-daily honest but isn't a security boundary: anything that can push a `coach-daily-*` branch
  can get it merged unreviewed. It works in its own git worktree so it never switches branches under another
  session, and it never deploys itself — merging its PR triggers the push-deploy above, same as a recap.
  It runs as a Claude cloud scheduled task, `fantasy-coach-daily (cloud)`, at 4:37 AM Pacific, in the `fantasy-recap`
  cloud environment. The first full run was 2026-12-22 (about 8 minutes, merged and deployed on its own). The older task
  on Maya's Mac is paused: it stalled whenever the Mac slept (FantasyPros calls timed out that way on Nov 26-29 2026).
  A session marked "succeeded" may have pushed nothing, so check for the branch or its PR. What the cloud task needs:
  - **Connectors:** only FantasyPros. Creating a routine without naming connectors attaches all of the account's.
  - **Network:** with Limited access, allow `lm-api-reads.fantasy.espn.com`, `site.api.espn.com` and
    `site.web.api.espn.com`. Connector and GitHub traffic don't need entries.
  - **Differences:** the clock is UTC, `gh pr list` gets a 403 (GraphQL is blocked; REST works), and a stop hook asks
    for untracked files to be committed. The skill handles all three, and never commits a capture.
  - **One place at a time:** keep the Mac's task paused while the cloud one is on. Both push the same branch name. The
    cloud task stops if today's branch or history file already exists, but only checks once, at the start.
  - **Usage:** cloud runs draw on the same Claude plan, so a usage or spend limit can still stop one.
  - **Planned: retire `coach-daily-pr.yml`**, but only once full cloud runs have worked with it. A separate PR first
    moves its jobs to the routine or `checks.yml` and stops `coach-daily-*` pushes from starting it: opening the PR,
    merging it only after `checks` passes (auto-merge needs GraphQL, which the cloud blocks, so this is still to be proven), the
    allowed-files and history rules, `check.py`, closing older PRs, and the alerts. Something outside the routine must
    also notice a day with no push. Delete the workflow once a cloud-merged PR has run `checks` and updated
    the live site without it, then remove `COACH_DAILY_PR_TOKEN` if nothing else uses it.
- Every scheduled job works from `main`, so anything it depends on must be merged first.

## Live page

- Shows the newest captured week without a recap in that build: "live" while games are on, "final, recap drops
  Tuesday" after Monday night. Standings only count weeks with a recap.
- Refreshes itself through `/api/live` (`api/live.py`), which recomputes the week from ESPN per request.
- Box scores put each player's NFL team logo next to his name (the slot column already names the position) and give
  a player whose game is on right now a pulsing lime sticker with the game clock ("Q3 7:22", "Halftime").
- Each matchup card counts, per side, "2 playing now" (a starter whose game is on) and "1 starter yet to play"
  (kickoff still ahead), or "all starters done" when neither is left.
- While games are on, the scoreboard (`liveBoard` in `site/template.html`, logic in `site/live/live.js`) leads with
  "Your game" for the Viewing-as team (else the closest game, with a "Pick your team" button), then "Rest of the
  league" as tug-of-war cards, closest first. Sides never swap: yours on the left, otherwise the lower team id. The
  verdict sticker is ESPN's win chance for the favorite (0.85 or more "Nearly locked", 0.65 or more "Leaning", else
  "Coin flip"). A "+X.XX" tag and a "Lead changed" sticker last for one `/api/live` refresh, diffed in the browser
  against the previous refresh (nothing on first load). The page says it is a few minutes behind when the capture
  is over five minutes old.
- The Playoffs tab's logic (no page yet) lives in `site/playoffs/`, two pure modules `site/build.py` inlines
  like `live.js`, so both re-run on every `/api/live` refresh with nothing baked. `decider.js` values each starter
  (final points once his game is over, points plus what is left of his projection while it is on, his projection
  before kickoff), groups starters into Pacific-time windows read from their kickoffs (a day plus morning, before
  noon; afternoon, noon to 4 PM; night, 4 PM on), and keeps the running score after each window. The swing
  window is the first of the unbroken run of windows the projected winner leads after: from Sunday afternoon on,
  while it still has someone to play, it is a `swing` and names her highest-valued starter in it still to play
  ("It comes down to Gibbs on Sunday night"); earlier, or once that window is over, it is `early` ("from Saturday on"); leading after every window is `wire`; nobody left to play is `final`;
  a missing projection or kickoff is `unknown`, and nothing there throws. `decideWithSwaps` reruns it with the
  Coach advice swaps made. The championship is two weeks, so in its second week the caller passes week one's
  score as `decide(game, {carry})`; without it, `decide` reads each side's `carry` from the live payload. `lineup_news.js` makes one card per
  pre-kickoff starter on a team still alive (the semifinal four, then the two finalists) with an
  ESPN designation (`injury` on the row) or a 0.0 projection without a bye, priced against the best healthy
  bench player who fits his slot, with her projected margin if he sits (null while any projection is
  missing), plus one list of injured bench and IR players. With no game state on the rows (a failed scoreboard
  read) cards still show, flagged `unsure`. Tests: `node --test tests/playoffs/*.test.js`, on a hand-written Week 15 fixture.
  The tab itself is `page.js` and `playoffs.css`: `poPage(LIVE, season, weeks)` builds its model, null (and the
  Playoffs nav item hidden) until a live game carries ESPN's `WINNERS_BRACKET` tier. Semifinal week shows both title
  games; the final shows the bracket with Week 15's scores, the title game (`decide` as set, and with Coach's swaps
  behind a toggle when they change the totals), a lead bar per window, the third-place game in one line, the
  lineup news for the two finalists (margins include `carry`), each finalist's weekly scores, and their earlier
  meetings. Once Week 17 is final it names the champion. Every sentence is a fixed template around ESPN's numbers;
  `/api/live` refreshes redraw it like the Live page. A rainbow button (`poCta`) under the header of This week and
  Live links to the tab, and shows only while the tab does.
- The "Still to come" meter uses `remaining_projection` (`scripts/analyze.py`): full projection for starters whose
  game is ahead, what is left of it for one mid-game, nothing once his game is over. ESPN's own team figure
  (`live_projection`) is not points plus remaining, so it is shown only as "Projected".

## Week hub ("This week")

What the Live tab shows when nothing is on the field (`landingPage` in `site/template.html`): before the week's
first kickoff, and again once every game is final and the recap isn't out yet.

- **Before kickoff**: a season strip, up to four scoreboard cards (Closest, Favorite, Top projection, Biggest fix: a label, a
  big number with its unit, a first name and one small line, 2×2 on a phone), then one card per matchup beside Coach's desk and
  the projections ranked. The reader's own game sorts first when the browser remembers her team (picked with the
  "Viewing as" chip in the header); otherwise the game with the most at stake leads.
- **Where each piece comes from.** Everything a lineup change can move is drawn in the browser from the live
  games and Coach rows, so it refreshes with `/api/live` and can't disagree with the projected scores beside it:
  the split bar, the **edge strip** (per lineup spot, who leads and by how many projected points, RB and WR
  summing both starters), the ranked projections, the stickers and **Coach's desk** (every team's "do this now"
  swaps, byes, outs and empty slots, biggest projected gain first; a swap card carries its `gain` as a number
  for this).
- **Lineup rows** (`player()` in `site/build.py`, built on the live week by `/api/live` and the build alike): each
  starter and bench row in "Full lineups" carries `player_id` (ESPN's player id, the headshot's key), `team` (NFL
  abbreviation), `logo`, `kickoff` and, when it applies, `injury` and `bye: true`. A D/ST has no headshot, so its
  `team` and `logo` come from its pro team id like everyone else's. Each is whatever ESPN gave: the scoreboard is
  best effort, so a capture without game states has a null `kickoff` and no `bye`, and one without `injury_status`
  has no `injury`. Absent means unknown, never "healthy" or "has a game". Beside `injury`, `injury_type` ("Hamstring")
  and `injury_return` ("2026-11-22", the day ESPN expects him back) come from ESPN's player-card view
  (`addInjuryDetails` in `scripts/capture.js`, `_add_injury_details` in `scripts/espn_fetch.py`), which is also where a
  played week's `injury_status` comes from: the box score view carries none, so captures before this (Weeks 7-9
  among them) have a null designation for everyone, and `injury_map` treats an all-null week as no report. Collapsed,
  a row shows the designation's short form ("Q"); expanded, the full word, the type and the return date (dropped once
  the date has passed). A bench row's slot column shows his position (`benchPos`), IR rows keep "IR".
  ESPN's report is as of capture time, so `player()` puts `injury` and its details only on live and next-week
  rows: a finished week's box score never wears Tuesday's news. And a capture whose injury read failed (all
  null) is diffed against nothing, so it can't call every listed player "off the injury report".
  `bye` is the Coach cards' own rule
  (`is_on_bye`: game states are known and he has no game), so a bye player has `bye: true` and a null `kickoff`.
  `playing` is still present only while his game is on. The live week's rows also carry `lines` (ESPN's own
  scoring for him, `[{label, value, points}]` as on the Coach cards; absent with no stat line, a D/ST has its own).
  **Recapped (finished) weeks** read the same fields from that week's own capture (a mid-season trade never puts
  today's badge on an old box score): every row has `player_id` and `team`, plus `state` (`pre`, `in`, `post`; absent,
  never guessed, when the capture predates game states, as weeks 1 and 2 do) and `bye: true` by the same
  `is_on_bye` rule. Never `kickoff` or `playing`. To keep the page small, `logo` and `lines` stay off those rows: the
  week carries one `team_logos` map (`{team: logo}`), and its lines are written beside the site as
  `box-lines/week-NN.json` (`{week, lines: {player_id: [...]}}`, only weeks that have any; `lines_src` on the week
  payload points at it). `web/` gets published weeks only, `web-preview/` drafts too, and each build clears the folder
  first. The artifact builds (`index.html`, `preview.html`) have no file to fetch, so a page reading `lines_src` has to
  cope with it failing.
  **Key stats** (live week only): when the FantasyPros snapshot is fresh (the same 36-hour rule as its cards) and
  its `player_stats` covers at least the weeks already played, each live row for a QB, RB, WR, TE or K also carries
  `key`, `[{label, value}]` in the player panel's tile order with string values, and `key_games` (his games played).
  Tiles are season so far, per game he played (his own `games`, so a player on 4 games divides by 4): RB carries,
  rush yds, targets, catches; WR and TE targets, catches, rec yds and TDs this season (receiving plus rushing);
  QB pass att, pass yds, rush att and pass TDs; K FGs per game, FG accuracy, extra points ("13 of 14") and games
  played. Carries per game, not a carry share: a share needs each team's total carries and nothing here has them. A
  D/ST has none, and a missing, stale, short or unmatched snapshot just leaves `key` off (the panel says "No stats
  on file yet"). The totals are `player_stats` in `data/<season>/fantasypros/latest.json`, built by
  `scripts/fp_player_stats.py` from FantasyPros' `get_player_stats` in `coach-daily` Step 4a (no new credentials): keyed
  by ESPN player id, paired with FantasyPros by name, NFL team and position, with whoever doesn't pair listed in
  `player_stats.unmatched` and never guessed. About 23 KB more on the live payload, `/api/live` included.
  The Week hub's "Full lineups" draws them (`lineupCols` and `hubSide` in `site/template.html`), head to head: one
  row per lineup slot, the first team's starter left of the slot pill and the second's mirrored on the right (QB
  against QB, RB 1 against RB 1), so both numbers meet in the middle. Each side has the player's face with his NFL
  badge (a D/ST gets its logo; faces drop on a phone-width card), team and kickoff in the viewer's own time zone, a
  status sticker (Q, DTD, D, OUT, IR, SUSP or BYE; a designation wins over a bye) and a soft tint on that player's
  half of the row, and each team's column header has an "N to check" flag. With no injury report in the capture the legend is replaced by a note saying a blank isn't "healthy".
- **Player outlook** (each Coach lineup card, `player_cards()` in `site/build.py`; refreshed by `/api/live` like the rest of
  the card): `verdict` `{label, level, reason}` and `chips` `[{label, value}]` ride on every card beside `blurb`/`notes`.
  The verdict exists only while his game is ahead (`None` after kickoff, on IR): Start (`go`), Consider swap or Watch
  (`watch`), Fix now (`now`, an injured, suspended or bye-week starter), Hold or Stay benched (`info`). A swap needs a
  projection gap of `SWAP_MIN` (2.0), the same bar as the swap cards, and a player projected 0.0 or a week with no
  projections gets no comparison. Chips are his average and last three games (`player_form()`, from earlier captures,
  played games only, at least `FORM_MIN` = 3), ESPN's projection against that average, and two Key stats tiles
  (`CHIP_TILES`). The pre-kickoff blurb sets the projection against his own average (`form_blurb()`); with fewer than
  three games it keeps the older stock lines. Nothing is written by Claude: it is all arithmetic on the capture, so
  `tests/test_player_outlook.py` pins it.
  **Matchup rating** (the Player outlook's third piece; live week only): when the FantasyPros snapshot is fresh and its
  `matchups` block is for exactly this week (`fp_matchups()`), a card whose game is still ahead carries a chip
  ("WR matchup: 2nd easiest") and a note ("FantasyPros ranks this week's WR matchup 2nd easiest of 32 teams (4.9 of 5
  stars, where 5 is the easiest)."). FantasyPros ranks 1 (easiest) to 32 (hardest); a rank past 16 is worded from the
  hard end ("13th hardest" for rank 20). Built by `scripts/fp_matchups.py` from `get_schedule_and_strength` in
  `coach-daily` Step 4b, keyed by ESPN team abbreviation (FantasyPros' JAC and WAS become JAX and WSH), one rating per
  position. A team on a bye has none (FantasyPros sends null), and neither the opponent nor home/away is stored: the tool
  doesn't return them when asked for all 32 teams. The Next tab never shows one (a block for another week is ignored),
  and a stale snapshot shows none.
- **League wire** (`wire()` in `site/build.py`, part of `live_payload`, so `/api/live` refreshes it too): the
  last seven days of ESPN's transaction log from the live capture and the ones before it. Pickups and drops,
  lineup changes (with the players promoted off the bench, counted once each per day) and trades. ESPN records that a trade went
  through but not who was in it (the record's players are empty and its team id isn't reliably one of the two),
  so the players are read off the rosters: on a different league team than in the previous capture, with no
  pickup on record, in both directions between the same two teams, dated by the league's go-ahead. No trade
  record, no trade. Known limit: if a traded player is dropped again before the next capture, the rosters can no
  longer prove the trade and the wire leaves it out rather than guess. Declined offers are never shown. A log in
  a shape nobody expected costs the page its wire, never the build or `/api/live`. The browser rolls a manager's day into one line, groups by the reader's local day, and caps
  the feed at 12 lines with trades first.
- **Stakes** (`stakes()` in `site/playoffs.py`, baked by `hub_payload` into `live.hub.stakes`; `/api/live` never
  touches them): one more simulation of the rest of the season with this week's real pairings, read twice per
  team, once over the seasons where she won this week's game and once where she lost. Every other game is left
  to chance, so the two numbers sit either side of her Standings odds, give or take a point (it's a separate run
  of the same model, with the same optional `schedule.json`). Only for the next unplayed
  regular-season week (an unrecapped earlier week, or a playoff week, means no stakes), and a side with under
  100 simulated seasons behind it reports nothing. Games are ranked by the two teams' swings added together.
- **Ticker and Latest news** (`live.hub.news` and `news_at`, baked): `scripts/fetch_news.py` runs in the live-update
  workflow before the build and writes `data/<season>/news/latest.json`, never committed. It keeps an article only if
  it tags four or fewer players, at least one on a league roster, and nothing in the headline or description reads
  as off-field, plus its tag and ESPN-CDN photo. The build (`news_items`) re-matches each article against the live
  rosters and keeps up to twelve in ESPN's order, each with its owners and the rostered players (name, position,
  NFL team, headshot). The link must be `https://www.espn.com/...` and the photo `https://a.espncdn.com/...`. The
  browser ranks them: the viewer's team first, then injuries, then ESPN's order. The viewer is the team Coach
  already remembers in `localStorage` (`ffg-coach-team`); with none there are no highlights. The ticker (a bar under
  the nav on This week only, drawn outside `#main` so a live refresh doesn't restart its scroll) shows the first
  twelve; Latest news sits at the bottom with team chips, a lead card and a grid. A file over 36 hours old is
  ignored, and a fetch that fails or finds nothing hides both quietly. Since it only refreshes on a deploy,
  midweek headlines are up to a day old. Off switch: the repo variable `NEWS_ENABLED=false` skips the fetch.
- **Phone tabs** (620px and under): the bottom of This week becomes a tab switch (Latest news, League wire,
  Projected) over the same sections the desktop draws. Local state, not persisted, and it never refetches.
- **After the last game**: the final scores and stickers as before, plus the wire and the headlines. No
  stakes, edge strip or Coach's desk for a week nobody can change.
- **Around the league** (`weekLeague` in `site/coach/landing.js`, on all three states of the tab: under the matchups
  and Coach's desk before kickoff, after the wire once the week is final, and under Top scorers and the wire on the
  Live page): the league-wide modules that used to open the Coach tab for anyone without a pick, built from the same
  pure functions in `site/coach/`. **Where the week gets decided** (`battles`, the biggest projected gaps at one
  lineup spot; only before kickoff, since it reads pre-game projections a game in progress has moved past), **Waiver order this week** (ESPN's `waiver_rank`, worst record first; no pickup
  counts here, the League wire already has them), **Where everyone's strong** (`clMiniStrength`: the strength grid at
  panel size, same blue rank cells and lime-to-pink AVG as the Coach grid, best lineup first, beside its `callouts`)
  and **Trade matchmaker** (`tradeMatches`, skipping a spot that's empty or on a bye in this week's Coach rows). The
  ranks are `profile.pos_ranks` (today's starters on their last three weeks, see Coach page below), baked at build time,
  so `/api/live` doesn't refresh that grid. The grid lived on Standings until the ranks became a snapshot of today's
  lineup rather than a season tally.
- A module with nothing to show is left out, never drawn empty.
- `tests/hub_preview.py <dir>` renders both states from committed data for a look in a browser. A normal build
  of committed data has no live week, so a Vercel branch preview never shows this page; review it with
  `scripts/deploy.sh --preview` from a checkout that has a live capture.

## Coach page

- The Coach tab is always one team's report. With a pick, `#coach` and `#coach-next` redirect to her team's **Game
  day**, `#team-<id>`; with none they show only a "Make this page yours" name picker (`coachPage` + `clPickCard`). The
  league-wide modules that used to sit there (fix board, team cards, where the week gets decided, waiver wire, the
  strength grid, trade matchmaker) were retired from the tab in Nov 2026; the last four are on This week (Around the
  league, above).
- **How the strength ranks are computed** (they're drawn on This week and in each profile's Position strength card). The grid that used to live at `#coach` /
  `#coach-next` read:
- A league-wide grid at `#coach` (the week being played) and `#coach-next` (the week after it, from the
  `next-week` capture; no tab when that capture is missing or stale): the viewer's team and a league radar on
  top, then **Where everyone's strong**, an 8 × 7 heat grid of each team's league rank (1–8) at QB, RB, WR, TE, FLEX,
  DST and K. The ranks are a snapshot of each team's current lineup, not a season tally: the starters in the newest
  captured week (the live week once it's captured), each rated by his average over the games he played in the last three
  final weeks, on any roster (`team_profile.recent_form`). A bye, an injury or an inactive day isn't a score, so he may
  have two scores to average, or one; with none in that window (back from IR, or new to every roster) he falls back to his
  average over every captured week, and with none anywhere he rates zero. Weeks he spent as a free agent aren't captured.
  Each spot's score is the average over its lineup spots (`league.json` `roster_slots`: RB and WR have two each, so
  `(RB1 + RB2) / 2`, and an empty spot counts as zero), so every spot reads on the same per-player scale
  (`lineup_totals`). The page shows only the ranks. They're the same ones behind the profile's Position strength card
  (`team_profile.position_ranks`, shipped as `profile.pos_ranks`), so both weeks' tabs show the same grid. They're baked at
  build time (every `scripts/deploy.sh` run), not refreshed by `/api/live`, and the grid stays empty until a week has a recap. Each team's best spot gets a lime sticker and her weakest a pink one; there
  are no letter grades. A last **AVG** column is the mean of her seven ranks; since lower is stronger, its cell runs lime (best lineup) through white to pink (weakest) by the team's place in the league (`strengthMap`'s `overall`, `clAvgTone`), the same lime and pink as the League best / worst rows, its header says "lower = better", and a strength bar fills for the best average and shrinks to a sliver for the worst (`meter`, scaled to the league's own range). The column is ruled off from the seven spots like a receipt's total, its cells framed as stickers, and the best lineup (`overall` 1) gets a 🏆 sticker. Under it sit two cards: **Waiver order this week** (ESPN's `waiver_rank`, which resets to
  worst-record-first each week) and **Injuries and byes** (`report` on each advice row, from
  `build.injury_report`: every hurt or bye-week player, starters first; its This week / Next week toggle is local to
  the card). Each team's own week lives
  on her **team profile** (`#team-<id>` Game day, `.season`); the old `#coach-<id>`, `#coach-next-<id>`, `.lineup`,
  `.next` and `.league` links redirect to Game day. Once the live week is final the page leads with next week. The browser
  remembers the team picked with the "Viewing as" chip, never the last one opened. The grid and the profile's week sections disappear once the live week's recap is
  published; the rest of the profile stays all season.
- Next week's tab is baked at build time and never refreshed by `/api/live`: those numbers move about once a day,
  and asking ESPN for a second week on every request would double what the Live page costs it.
- **Computed cards** (`team_advice` in `site/build.py`), from the capture alone (ESPN projections, injury
  designations, which NFL games have kicked off), so this week's refresh with the rest of the live data:
  - swap a bench player in (only for a projection gap of 2+ points)
  - a starter is out, doubtful, on IR, or suspended
  - a starter's team is on a bye, or a starting slot is empty
  - a starter is projected zero with nothing better behind him
  - who has newly landed on (or come off) the injury report since last week's capture

  A player whose game has kicked off is locked, so nothing suggests moving him. With no projections published for a
  week, that tab drops the start-or-sit cards rather than comparing zeros, and says so. Neither week ever states an
  injury ESPN didn't report.
- **Written copy for the computed cards.** Each computed card (and the one-line team summary) carries a `key`
  naming its exact situation, e.g. `swap:<starter id>:<bench id>:<his injury status>`. `coach-daily` reads them
  with `scripts/coach_brief.py` and writes voice-checked advice for each key into its snapshot (`coach_cards`,
  `summary`). The page shows the written title and text only while that key is still computed, so advice for a
  situation that has since changed falls back to the computed wording on its own. Written copy never carries a
  decimal or a percentage (the build rejects it); the live number stays in the computed stat pill.
- **The quips and take.** The one-line quip on a team's Game day when her lineup is clean is that team's `summary`, capped at
  110 characters (the build drops a longer one). The week's `league` entry (a "Coach's take" paragraph) is no longer shown anywhere: it belonged to the Coach landing and the league page, both retired in Nov 2026. It's
  filed under `league_key` (a hash of every team's `summary_key`, printed by `coach_brief.py` next to the facts it
  sums up). Both are cached by key: `coach-daily` carries yesterday's entry forward while its key is unchanged and
  writes fresh copy only when the situation moved. Missing, stale, over-length or mismatched copy falls back to
  the page's own wording, so a failed generation never leaves a blank or a wrong card.
- **Authored cards** (`consensus`, `waiver`, `fp_news`, `fp_back`, and the "Worth a look" section) come
  from `coach-daily`'s snapshot. `site/build.py` only decides whether that day's snapshot is fresh enough to merge in.
- **Trade cards** are no longer made: `coach-daily` stopped in Dec 2026, at the trade deadline. The code below is kept for next
  season. They were evaluated proposals, never leads: candidates (including `scripts/trade_eval.py --scan`'s) shipped only if
  the script passed them against its ground rules: both
  lineups gain at least about a point a week, with the next four weeks counted double; the proposer's playoff
  or title odds rise and the partner's fall in neither (`site/playoffs.py`'s `trade_odds`, the same simulated
  seasons with and without each team's lineup gain); no rival (this or next week's opponent, or both teams on
  the playoff bubble) gains more playoff plus title odds than the proposer; the two sides'
  rest-of-season value within 15%; nobody hurt changes hands; 1-for-1 or 2-for-1; nothing past
  `league.json`'s `trade_deadline` (an ISO time with its offset; the build also hides every trade card once it
  passes) or the regular season. Values are FantasyPros' rest-of-season PPR
  projections spread over each player's remaining games, byes at zero (from ESPN's public scoreboard); once
  the week's games have started it scores from next week, since this week's points are already banked. The card
  carries the script's numbers in a `trade` block, which the page prints as the give/get boxes and both sides'
  lineup and playoff-odds changes. The build drops a trade card with no `trade` block, and (`live_trades`) one
  whose players have since changed rosters or been ruled out, so a card never outlives its trade between runs.
- **Player cards** (`player_cards` in `site/build.py`): every lineup row opens into one cheeky line about his week,
  ESPN's scoring broken down stat by stat, and a few notes (his share of your total, what the injury report says
  and whether that's new, where his game is up to, what else you have at that spot). The numbers are ESPN's, the
  jokes are ours, and no card reports news no source gave us. A week nobody has played has no stat line, so its
  cards are the blurb and the notes; with no projections published yet, nothing quotes one.

## Coach snapshot history

`coach-daily` overwrites `data/<season>/fantasypros/latest.json` every day. Step 7 also archives it with
`scripts/snapshot_history.py`, so anything that wants to see how the team shifted over time (a reflection
harness, `recap-write`'s lookups) has a time series. This is the contract:

- **Layout.** `data/<season>/fantasypros/history/<YYYY-MM-DD>.json` is one day, and
  `history/index.json` is a one-row-per-day summary. Read the index first, then open a full day only when needed.
- **A day file** is `latest.json` exactly as that run wrote it, with `"schema_version": 1` added at the top.
  `check.py` validates it with the same rules as `latest.json` (including `player_stats` when present).
- **The index** is `{"schema_version": 1, "days": [...]}`, sorted by date. Each row has `date`, `file`,
  `generated_at`, `fantasypros_reached`, and `weeks`: per week number, the counts `advice_cards`,
  `roster_ideas`, `trades` (the `kind: "trade"` ideas) and `coach_cards`. It is rebuilt from the day files on
  every run, so it can't drift from them.
- **A day is a Pacific-time day** (`America/Los_Angeles`, so daylight time until the clocks change), from the
  snapshot's `generated_at`. A rerun on the same Pacific day, manual ones included, overwrites that day's file;
  earlier days are never touched. `check.py` requires the filename date to match `generated_at`.
- **Days can be missing.** A run that fails to archive still ships `latest.json` (the live site depends on it), and
  the next run fills in its own day. Nothing before the first file exists: history starts 2026-10-13, with no
  recoverable days from 2026-10-14 through 2026-10-19.
- **Advice, not facts.** Every card is Claude-written. `recap-write` may use the history as leads for what to
  look up and never cites or quotes it, and `recap-fact-checker` treats a claim supported only by a card as
  unsupported. Outcomes (actual points, whether the advice was followed) are not recorded yet.
- **Not shipped with the site.** The site build reads only `latest.json`, and `vercel.json` leaves `history/` out
  of the `/api/live` function bundle. Pushes touching `data/` already trigger a deploy, so history adds none.

## Standings page

`#standings`: the table (wins, then points for, recapped weeks only), then the **playoff picture**,
Points by week and the luck report. Lineup rankings moved to the This week / Live tab (below): they're a snapshot of
today's starters, not a season tally.

- **Playoff odds** (`site/playoffs.py`, baked at build time into `season.playoffs`; `/api/live` never touches them):
  the rest of the regular season and the bracket, simulated 8,000 times from each team's recapped scores. The format
  comes from `league.json`'s `playoffs` block. Opponents follow `data/<season>/schedule.json` when it pairs every team
  for a week, and are random otherwise; the page's "How this works" note says which.
- Only regular-season weeks count toward seeding, so a recapped playoff game never moves a seed, a Bye sticker or the
  playoff line.
- The RNG is seeded from a sha256 of the inputs, so the same weeks always give the same numbers, and the result is
  memoized because `render()` runs twice per build.
- Labels come from the odds alone (Near lock, Bye race, Comfortable, Bubble, Long shot, Near out), and In/Out only once
  no regular-season games are left. A simulation proves nothing mathematically, so no label ever claims a clinch.
- The section is skipped without odds; the projected bracket only renders for 6 teams with 2 byes.
- **What-if mode** (four-team, no-reseed format only): `bracket.what_if` carries every semifinal winner probability,
  all four possible finals, and the eight scenarios (`P = P(semi 1) × P(semi 2) × P(final)`, treated as independent;
  they sum to 1). Final odds come from the same Gaussian `win_prob()` as the chalk bracket, so none are estimated
  (`est: false`; the page prints a "~" and a footnote line only if a future source sets it). A scenario's odds run
  lower than the champion's title odds because title odds also count other seeds. Other formats keep the plain bracket.

## Team profile

**Viewing as** (every page): a glowing chip in the site header (`viewingAs` in `site/template.html`) says whose eyes the
site is wearing. First visit with nothing saved asks "Who are you?" (8 teams or "Just looking"). The menu lists all 8
teams and "Open <name>'s team page" (there's no "nobody" entry; with no pick the chip reads "Pick your team"); every change raises an Undo toast. The pick lives in
`localStorage` (`ffg-coach-team`, and `ffg-viewing-asked` so it never nags), with in-memory fallbacks when storage is
blocked. The pick is "who I am", and it decides where Coach goes: the single **Coach** nav item opens `#team-<me>` (the name
picker at `#coach` with no pick), and `#coach` / `#coach-next` redirect to `#team-<me>` once someone is picked. It also
lights the pick's team orange (the "You" badge). Which team is on screen is the URL's, not the pick's, so `#team-<other>`
still shows that team with the same layout, written about as "her" (`herCopy` in `site/coach/pronouns.js` swaps the
second person in the computed and written copy); the hero's **Switch team** sheet is the way to another team. Every change, including the
Coach picker's "Make this page yours" chips, raises the Undo toast, since a wrong pick now changes what opens.
Browsing a team never makes it "you". On phones the header collapses to a 48px bar past 70px of scroll (and reopens
below 20px); `siteHead` adds the height it gave up back as a margin, and `tpSticky` keeps the team tab bar's sticky `top`
equal to the header's measured height (scroll, resize, header resize, fonts).

Both tabs open with the same header: one compact hero (team-name sticker and a **Switch team** pill on its top edge,
manager, record, place, and three chips: playoff odds as a range from the Week hub's `stakes`, "lose → win vs <opponent>",
or today's single number once the week has kicked off; seed, "Seed N of 8"; and her spot in the waiver order, "Nth pick"), then a sticky
**Game day** / **Season** pill bar. Switch team opens a bottom sheet (a modal `<dialog>`: Escape, a tap outside, Close or a
team closes it) listing all eight in standings order, each with the pink count of fixes for the week its Game day shows, and
the viewer marked "you". A live redraw waits while the sheet is open, and puts keyboard focus back on the control it was on. The chips wrap to a second row when they don't fit,
never clipped; with one chip row the homework card starts within the first 330px at 390px.

- **Game day** `#team-<id>` (`.lineup`, `.next` and `.league` redirect here): one week, picked by `gdNext`, with no switch:
  next week once the live week is final and the week-ahead capture exists (or when the live week has nothing for her), else
  the live week. A "Week N" row with its state, then, each drawn only when it has something to say:
  - **Homework**: "Lineup's clean" (lime, with her `summary` quip) or "N to fix" ("before Sunday" until the week kicks off;
    bubblegum-soft) with one swap
    card per fix built from the item's `swap` field (who sits, who starts, the slot and a short reason, a lime gain sticker
    only for a positive gain, the card's own words behind a closed "Coach's full note"; "Nobody on the bench · waiver wire"
    when `swap.in` is null). Fixes without `swap` (empty, hole) render as plain lines. Always drawn. With at least one fix, its last line
    says to make the moves in the ESPN app; a clean card has no such line. Empty states: no capture ("Rosters aren't in yet") and a final week with nothing for her next week ("Week N is in the books").
  - **Heads up** (only while the live week is still in play): next week's starters the week-ahead capture lists out,
    doubtful, suspended or on IR. Questionable never triggers it.
  - From 1040px the tab is two columns: the homework, heads-up and lineup on the left, the matchup, who's next, ideas,
    league link and source on the right. Below that it's one column, with the matchup before the lineup.
  - **The matchup**: ESPN's win chances and tug bar (or "ESPN hasn't posted Week N win chances yet"), both projections,
    starters left, and "What's riding on it": a She wins / She loses (You win / You lose) toggle over the playoff odds
    from `stakes`, remembered per team in `MU_SIDE` across redraws. No stakes pair, no toggle.
  - **Lineup** ("Starters", with the projected total): one card of compact rows (slot, headshot and logo, the name with
    its ESPN status sticker, team and kickoff, the projection as a plain number), each opening to Coach's blurb and scoring lines;
    a starter with a swap fix is tinted pink with "Swap in <name>". The bench sits behind "Bench · N · K on bye · best
    <name>", closed on a phone and open from 860px; a change from that default is remembered in `BENCH_OPEN`; bye and IR rows are dimmed.
  - **Who's next** (live week only, once the week-ahead capture exists): the next opponent, the one player of theirs to
    watch, and a one-line reason: Injury watch, Her engine or Top threat.
  - **Ideas**: FantasyPros' own cards, then waiver and trade ideas; three shown, the rest behind "N more ideas".
  - **How the league looks**: a link to This week (`#live`), where the strength grid, the waiver order and the trade
    matchmaker live, with her spot in this week's waiver order. The old league page (`#league-<id>`, Coach's take, the
    strength grid, waiver order, injuries and byes) was retired in Nov 2026; its links redirect to This week.
  - **Where this comes from**: a closed details with the capture's source line.
- **Season** `#team-<id>.season`: the hero's chips switch to the season (Avg, Best with its week, Vs. everyone). Then, each drawn only when it has something to say:
  - **Report card**: her row of the strength grid (today's starters, ranked by their last three weeks), from the same
    `profile.pos_ranks` as the grid on This week, one tilted sticker per spot (QB, RB, WR, TE, FLEX, D/ST, K) with her rank; the league's top 2 lime, bottom 3 pink.
  - **Coach's audit**: the audit cards (kind tag, title, stat sticker, text, players) as a scroll-snap row with dots on a
    phone, stacked from 860px.
  - **Season story**: one bar per week (cobalt win, bubblegum loss, tangerine tie) with a dashed average line. A white dot on each bar marks her pre-game projection (facts.json's team `projected`, the sum of her starters' projections; 0 or missing means none), the whole-point over/under sits under each week label, and a chip above the chart gives her average points vs projection and how many weeks she beat it (`vs_proj`, `beat_proj`, `proj_weeks` from `season_payload`). The bars are buttons (`aria-pressed`, arrow keys, Home and End move between weeks); the
    picked week (the latest by default, kept per team in `SN_WEEK` across live redraws) shows below in an
    `aria-live` panel: opponent, result, score (linking to that game), her rank that week, her projection and how far over or under it she finished, points benched, that week's
    awards (game ball rows lime-soft, flags tangerine-soft) and a link to its recap. A tap swaps only the bars and the panel's contents, so the live region announces it;
    a live redraw also keeps the audit row's scroll position. Under it, the season's game ball and flag totals, in plain text.
  - **Bench math**: the share of her best possible lineup she started (`points_for / (points_for + bench_left)`) with a
    meter, and the points left on the bench.
  - **Roster moves**: one closed details, "Roster moves · N · latest W<week>", holding the week-grouped moves.
  Before Week 1 is final the tab is one card, "Season starts after Week 1". Audit cards carry `players`; moves carry
  `added_ids` / `dropped_ids`.

- **Audit** (`site/team_profile.py`, from recapped weeks only, except Position strength): Lineup IQ (`lineup:<band>:<benched id>:w<week>`, or `:none` / `:scattered`),
  Position strength (the current-lineup snapshot above; `pos:now:<best><rank>:<worst><rank>`, e.g. `pos:now:RB1:WR8`; the worst group is her `weak_spot`) and Projection vs reality
  (`proj:<over|under>:<top id>:<bottom id>`). The A–D band exists only in the key, never on the page.
  `coach-daily` writes copy per key into `latest.json`'s top-level `audit`; it applies on key match alone, with no
  36-hour gate, since the key already names the exact situation (finished weeks, or for Position strength the exact ranks).
- **Roster ideas** whose optional `pos` equals her `weak_spot` get a "fills your weak spot" sticker.
- **Moves**: adds, drops and trades from every captured week (the live week included), newest first. ESPN's
  "Player 12345" placeholders are filled from `data/player_names.json` when `analyze.py` has looked them up.
