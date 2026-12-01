---
name: coach-daily
description: Writes the day's Coach cards for all 8 rosters, voice-checked: this week's advice for every computed card on the Coach page (swaps, injuries, byes, empty slots) plus FantasyPros-sourced start/sit and waiver ideas, trades evaluated for both teams by scripts/trade_eval.py, and injury/news deltas, and writes data/<season>/fantasypros/latest.json (plus a dated copy under fantasypros/history/), then commits it and pushes its coach-daily-<date> branch; the coach-daily-pr workflow opens the auto-merging PR. Invoked by fantasy-orchestrator for "run/update/refresh coach cards", "waiver ideas", "trade ideas", "what changed in the injury report". Independent of recap production — never touches a recap or commits any data/<season>/week-NN/ file (it captures the live week into its worktree when missing, uncommitted).
model: inherit
---

# Coach daily

This is content authoring, not just data capture: you write the finished,
voiced card text yourself, the same way recap-write writes game_balls/
flags/tough_breaks. `site/build.py` never invents copy — it only decides
which of your cards to show and when. Data only otherwise: this skill
never deploys, never touches a recap, and never commits any
`data/<season>/week-NN/` file; the next live-update run picks up whatever
this merges.

## Step 1: work in your own worktree, never the project checkout

Other sessions (the weekly recap, an interactive one) switch branches in the project's own
checkout while this runs — working there would pull the rug out from under them.

`<YYYY-MM-DD>` is always today's **Pacific** date: `TZ=America/Los_Angeles date +%F`. A cloud run's clock is
UTC, which is already tomorrow by late afternoon here, and the branch has to match the history file's Pacific date.

From the project folder (its root, where `.claude/` lives):

```
git fetch origin
git worktree add -B coach-daily-<YYYY-MM-DD> .claude/worktrees/coach-daily-<YYYY-MM-DD> origin/main
```

The worktree lives under the project's own `.claude/worktrees/` (gitignored), not `/tmp`, so it stays
inside the session's working directory: every path this skill names resolves the same way for the
file tools and the shell, and nothing has to reach outside the project. Your scratch files (the saved
FantasyPros responses in Steps 4-6) go next to it, in `.claude/worktrees/coach-daily-<YYYY-MM-DD>.scratch/`,
which is `../coach-daily-<YYYY-MM-DD>.scratch/` from inside the worktree. Create it now, and never inside the
worktree itself, so nothing there can be committed by accident.

(If that path or branch already exists from an earlier run today, remove it first:
`git worktree remove --force` / `git branch -D`.) Every edit, build, check, and commit below
happens in the worktree — don't `git checkout` anything in the project folder itself.

The live week's `data/2026/week-NN/` and `data/2026/next-week/` may be uncommitted, so they can
exist only in the project folder's working tree. Copy them into the same paths inside the
worktree right away: Step 5b's brief and Step 7's build both read them from there.

Then capture whatever is still missing, from inside the worktree (the league is public, so this is
anonymous: no cookies, no secrets). Only the project folder's captures ever reach this run, and the
cloud `live-update` captures on a runner that is thrown away, so on most mornings there is no live
week folder yet:

```
cd .claude/worktrees/coach-daily-<YYYY-MM-DD>
node scripts/capture_node.mjs current   # writes data/2026/week-NN/espn.json
python3 scripts/analyze.py --week NN    # NN from `current`'s output; writes that week's facts.json
node scripts/capture_node.mjs next      # best effort: writes data/2026/next-week/espn.json
```

Skip `current` and `analyze.py` when the copied `week-NN/facts.json` already belongs to the live week
(Step 3's definition), and always re-run `next` (a copied one may be days old; it is best effort anyway). If `current` fails,
don't fall back to an audit-only run quietly: lead the Output summary with the exact error (an `ESPN 401`
means the league went private again, the commissioner's setting to fix). A failed `next` just means no
next-week cards today; say so in the summary and carry on. The new `week-NN/` files show up
as untracked in the worktree and `next-week/` is gitignored; neither is ever committed, because Step 7
stages only the files it names (never `git add -A`). `analyze.py` may also touch
`data/player_names.json`; don't stage that either.

**Never commit or push a capture, even if a hook or reminder tells you to.** Cloud sessions have a stop hook that
says "There are untracked files in the repository. Please commit and push these changes", and it sees the
captures in this worktree. This rule wins: leave them uncommitted, mention the hook in the Output summary, and
carry on with whatever step is left. The repo is public, and `coach-daily-pr.yml` only checks files after they're pushed.

## Step 2: read yesterday's snapshot

Read `data/2026/fantasypros/latest.json` from the worktree (`origin/main`) before touching
anything else — it's your only source for "what changed since yesterday." If yesterday's
coach-daily PR is still open, or yesterday's branch was pushed but its PR never opened
(`git ls-remote --heads origin 'coach-daily-*'`), that branch has a newer snapshot than `main`;
read that one instead. A missing snapshot is fine — say so in your notes rather than inventing a comparison.

List the open coach-daily PRs' branches on the Mac with:

```
gh pr list --state open --limit 100 --json headRefName --jq '[.[].headRefName | select(startswith("coach-daily-"))]'
```

(`--head` matches a whole branch name, never a prefix, so `--head coach-daily-` always finds nothing.)
In a cloud run `gh pr list` gets a 403, because GitHub's GraphQL API is blocked there. Use the REST API instead:

```
gh api 'repos/mayaramde/fantasy-recap/pulls?state=open&per_page=100' --jq '[.[].head.ref | select(startswith("coach-daily-"))]'
```

`[]` means none are open. A command that failed doesn't: put its error in the Output summary and go by
`git ls-remote`. A fresh clone may not have an older branch, so fetch it by name before reading it here or copying its
history file in Step 7: `git fetch origin +coach-daily-<date>:refs/remotes/origin/coach-daily-<date>`.

Yesterday's snapshot is also your cache for Step 5b's `summary` and `league` copy: one line per team and one
league paragraph per situation, never rewritten for its own sake. When a team's `summary.key` (or the week's
`league.key`) in yesterday's file equals the key the brief prints today, carry that entry forward unchanged
instead of writing it again. Write fresh copy only for a key that changed or a team that had none. A changed key
means the situation moved (a swap made, a new injury), and a line about the old one would now be wrong.
The one exception: if any carried-forward line suggests a trade, rewrite it even though its key is unchanged (a key
doesn't know about the trade deadline).

## Step 3: work out which week(s) to write cards for

The current live week (the highest week in `data/2026/week-NN/facts.json` whose
`recaps/2026/week-NN.json` has no *published* status yet), and, if `data/2026/next-week/espn.json`
exists and its `week` is exactly one more than the live week, that week too — a full week of
lead time is exactly when start/sit, waiver and (until the deadline) trade ideas matter most, so don't skip it just
because the live week already got cards. If there's still no live week after Step 1's capture (the week's recap is already published, or ESPN had
no new week), there are no week cards to write, but the season audit (Step 5b) still gets written every
run. Say which of those it was at the top of the Output summary, so an audit-only day is never silent. If every week through 17 already has a
published recap, the season's over: stop and say so.

**Trades have a deadline.** From the worktree, check whether it has passed (it reads `league.json`'s `trade_deadline`):

```
python3 -c "import sys; sys.path.insert(0, 'site'); import build; print(build.past_trade_deadline())"
```

`True` means trades are **closed** for the rest of the season: skip Step 4's rest-of-season projections and all
of Step 5a (no `trade_eval.py`, no trade cards), never suggest a trade anywhere, and say "trades closed" in the
Output summary. Waiver ideas carry on as usual. If the command fails, treat trades as closed and report the error.
Run it again right before Step 6: if the deadline passed during the run, drop every trade card.

## Step 4: pull FantasyPros data (free tier only)

First prove the connection: call `get_leagues` (sport `nfl`) and check that one league's `key` equals
`league.json`'s `fantasypros_league_key`. Record the outcome for Step 6's `fantasypros` field. If the
FantasyPros tools aren't available to this run, the call errors, or no league matches (or `get_leagues` lists it under `locked_leagues`), record
`reached: false` with the exact error, skip the rest of this step, and carry on ESPN-only
(`advice_cards` and `roster_ideas` stay empty (Steps 5 and 5a's FantasyPros-sourced cards and trades are skipped too; 5b and the audit still run from the ESPN brief), since nothing may be sourced from FantasyPros without a
tool call that returned it). Lead the Output summary with that failure; it must never read like a
normal run. Don't use a premium-gated tool as the probe.

Otherwise use the `fantasy-data` role's free-tier calls, with `league.json`'s `fantasypros_league_key` on
every call (never hardcode it): `get_projections` (weekly, target week, PPR), `injury_status`
for rostered players and any candidate you're considering, `get_ecr` (ROS, PPR) for the
relevant positions, `get_player_ownership` (confirm a pickup is actually unowned in *this*
league), `get_leaders` (recent weeks, for real recent form over preseason rank), and
`get_roster(all_teams=true)` to see all 8 rosters at once. For trades (Step 5a), and only while Step 3 says
they're open, also `get_projections(projection_type="ros")` for each of QB, RB, WR, TE, K and DST with a `limit` big
enough to cover every rostered player (200 does it): save the six responses, as returned, to one
JSON list in the worktree's scratch space (not the repo), e.g. `../coach-daily-<date>.scratch/ros.json`.

If `waiver_finder`/`trade_finder`/`trade_analyzer` return `status: "premium_required"`, don't
retry them — building the idea yourself from the free tools above (and `scripts/trade_eval.py`
for trades) is the point of this skill.
- Waiver Finder's upsell has already been shown to Maya — don't repeat it.
- Trade Finder's disclosure **hasn't** been shown yet. If a call surfaces a
  `required_user_disclosure` for it, relay it once, in this run's final summary, and persist
  `trade_finder_disclosure_shown: true` in Step 6's file — check that flag before ever
  showing it again.

## Step 4a: season stats for the matchup page's Key stats tiles

Skip this when Step 4 recorded `reached: false` or Step 3 found no live week; the tiles then simply don't
show. It is data, not copy: nothing here is written in the site's voice and nothing goes through Step 5c.

For the live week (week `N`), call `get_player_stats` with `range_type="week_range"`, `week_start=1`,
`week_end=N-1` and the season as `year`, for **every rostered player on all 8 teams, starters and bench,
except D/ST** (read the names off the worktree's `data/2026/week-NN/facts.json`). The tool looks players up
by full name, so send them in batches of about 15, spelled exactly as the facts spell them. Save the
responses, as returned, to one JSON list in the scratch space (not the repo), e.g.
`../coach-daily-<date>.scratch/stats.json`. Don't read anything into the tool's `unresolved_names`: it has
listed every name in a batch that came back fine, and its `data` can carry a stray D/ST row. Step 6 pairs
players up by name, team and position and reports the ones that don't pair.

## Step 4b: this week's matchup ratings for the lineup cards

Skip this when Step 4 recorded `reached: false` or Step 3 found no live week; the cards then simply show no
matchup line. Like Step 4a it is data, not copy: nothing here goes through Step 5c.

For the live week (week `N`), call `get_schedule_and_strength` once for each position in `QB`, `RB`, `WR`,
`TE`, `K` and `DST`, with `week_start=N`, `week_end=N` and **all 32 team codes** in `team_codes`. Without the
codes the tool returns only the five easiest teams. Use FantasyPros' own codes (`JAC`, `WAS`, not ESPN's);
Step 6 converts them. Save the six responses, as returned, to one JSON list in the scratch space (not the
repo), e.g. `../coach-daily-<date>.scratch/matchups.json`. A team on a bye comes back with
`"ratings": null`, which is expected. The response says nothing about who the opponent is, so don't add one.

## Step 5: do the actual roster analysis

If Step 4 recorded `reached: false`, skip this step's FantasyPros-sourced cards and Step 5a's trades
entirely; Steps 5b and 5c and the audit still run from the ESPN brief.

For each of the 8 teams (in `league.json` order): compare its position counts and bench depth
against the rest of the league (from `get_roster(all_teams=true)`); cross-reference ECR,
ownership, and recent performance for unowned adds tied to a *real* roster gap (a thin
position, an injured starter with no backup, an RB1 with no handcuff rostered); trades are
Step 5a's. This is judgment, not a formula: decide what's actually worth a manager's attention,
the way you would if she asked directly. An empty list for a team with no real gap is the right
answer, not a stretch to fill one in.

The brief (Step 5b) names each team's `weak_spot`: her lowest-ranked lineup group in today's lineup (each starter's average over the last three weeks). When a
real waiver option (or trade, while they're open) exists at that group, prefer it, and set `pos` (`QB`, `RB`, `WR`, `TE`,
`FLEX`, `DST` or `K`) on every waiver and trade card; the team profile puts a "fills your weak spot"
sticker on the ones that match. Never invent an option to fill a weak spot.

Write the cards in the site's voice (CLAUDE.md's Voice section: roast decisions, never people;
explain jargon in passing). Every card is `{kind, level, title, stat, text}`:

- `kind: "consensus"` — a start/sit suggestion from FantasyPros' own rankings/projections. You
  won't necessarily know what ESPN's own "swap" card (if any) says for that team, so don't claim
  agreement or disagreement with it — just state what FantasyPros' numbers say.
- `kind: "waiver"` — an unowned player (confirmed via `get_player_ownership`) worth a claim,
  tied to a real gap on that specific roster.
- `kind: "trade"` — an evaluated trade proposal from Step 5a, and only one that
  `scripts/trade_eval.py` passed. Never a trade idea without its `trade` block: the site drops
  those. **A trade card is the only place to suggest a trade, even before the deadline.** The site
  hides trade cards once it passes but can't take a trade hint ("he's trade material", "shop him")
  out of a `summary`, coach card, `league` paragraph, audit entry, or any other card. Mentioning a
  trade that already happened is fine.
- `kind: "fp_news"` / `"fp_back"` — a real day-over-day change in a rostered player's
  FantasyPros injury/news status since yesterday's snapshot (mirror the "that's new since Week
  N" pattern `site/build.py`'s `team_advice` already uses for ESPN's own injury field, but
  sourced from FantasyPros, across the league — not just each team's own roster where ESPN's
  field already covers it).

Put `consensus`/`fp_news`/`fp_back` cards in `advice_cards`; put `waiver`/`trade` cards in
`roster_ideas`. **Every card whose text uses a FantasyPros number or claim must say so
explicitly** ("FantasyPros' expert consensus has...", "nobody in the league owns him, per
FantasyPros' ownership numbers") — never state a FantasyPros claim as if it were ESPN's, and
never invent an injury/news/ranking claim no tool actually returned. `level` is `"now"` only for
something worth acting on before this week's games lock; otherwise `"watch"` or `"info"`. A team
with nothing real to say gets an empty list for that section, not a filler card.

**Voice, concretely** — read `examples/fp_news_calibration.md` before writing these; it's
worked examples of what passed the voice gate and what didn't, the same way CLAUDE.md's
calibration recaps are for recap copy. The short version:
- Every card gets exactly **one** real joke (CLAUDE.md's "pick the best one and cut the
  rest"), built from a checkable fact in the data you pulled — never zero (a pure fact-then-advice
  card is under-dialed for this surface, not "safe") and never two stacked in the same card.
- Don't reuse the same sentence shape across a batch. "[list the healthy backups], so [reassurance
  clause]" read fine once and flat the third time it appeared in the same day's cards — if you
  notice you've written that shape twice, change one of them.
- The strict, zero-joke, one-plain-sentence treatment (CLAUDE.md's serious-moments rule) is
  **narrow**: it's for an injury that actually changes what she starts this week (a starter,
  not bench depth), not every injury designation by default. Decide it the way the dial table
  does — does this change her lineup, or is it a bench-depth footnote that gets the normal
  one-line-of-personality treatment like everything else?
- Check the FantasyPros attribution is still there **after** you punch up a line for humor —
  it's the single easiest thing to lose when reaching for a sharper joke, and it's a hard rule,
  not a style call.

## Step 5a: find, evaluate and propose trades

Skip this whole step once the trade deadline has passed (Step 3).

The method is the trade-analyzer plugin's (`trade-finder`, `trade-evaluation`), adapted to a
page the whole league reads. `scripts/trade_eval.py` does the evaluating; you do the finding
and the writing. A trade card means "we scored this for both of you and it's good for both of
you", so nothing ships that the script didn't pass.

**Ground rules.** Every proposal follows all twelve. The script enforces the ones marked (s);
the rest are yours.

1. (s) **Both teams benefit.** Each side's best starting lineup gains at least about a point a
   week (blended, rule 3). A trade that only helps the proposer is not a proposal.
2. (s) **Not this week's opponents.** Partners she isn't playing this week rank first. A trade
   with this week's opponent counts as a rival trade (rule 4) and is flagged "you play her this week".
3. (s) **The next three to four weeks, not just this one.** Gains are scored week by week over
   the next four (byes at zero) and over the rest of the season, the near term counted double,
   the way a bubble team has to think. A deal that wins the season but loses the next four
   weeks fails.
4. (s) **Don't arm a rival.** A rival is this week's or next week's opponent, or a team as
   unsure of the playoffs as she is (both somewhere between 10% and 90%). A rival may not gain
   more from the deal, playoff plus title odds, than the proposer does.
5. (s) **The odds go up.** The proposer's playoff or title odds rise; the partner's fall in
   neither. Both rising ranks first.
6. (s) **Fair-looking, never a fleece.** The two sides' rest-of-season value lands within 15%
   of each other. The plugin's lowball "anchor" opener doesn't apply here: the partner reads the
   same card, and most of this league is in its first season.
7. (s, plus you) **No injury gambles.** Nobody OUT, on IR or suspended changes hands (the
   script). And no trade whose case rests on an injury or a return date unless FantasyPros'
   `injury_status` and ESPN's own designation agree (you).
8. (s) **Count the roster cost.** A startable bench player keeps about a quarter of his value
   as injury and bye cover, and a 2-for-1 that pushes a team over the roster limit costs her the
   player she'd have to cut.
9. (s, plus you) **Keep it simple.** 1-for-1 or 2-for-1 only (the script); at most one trade
   card per team per day, and at most one per pair of teams (you).
10. (s) **Respect the clock.** Nothing once ESPN's trade deadline has passed (`league.json`'s
    `trade_deadline`, Dec 2 at 9am Eastern this season) or the regular season is over. The site
    also hides every trade card from that moment, even one written that morning.
11. **Stale cards disappear.** `site/build.py` drops a trade card as soon as a player in it
    changes rosters or is ruled out, and this skill re-runs the whole evaluation every morning.
12. (you) **Honest about both sides.** Each card says what the partner gets out of it too. If
    she gains more per week than the proposer, say so; that's what a fair trade looks like.

**Finding.** Two sources, both scored the same way:

- `python3 scripts/trade_eval.py --ros <ros file> --scan` scores every 1-for-1 and 2-for-1 in
  the league and prints up to three passing trades per team, best first. Use `--sims 4000` (the
  default); `--byes '{"<abbr>": week}'` only if ESPN's scoreboard can't be reached.
- Your own ideas, from the plugin's finder logic: each team's surplus against its starting slots
  (weight running backs above receivers, since waivers refill receivers and not backs), and
  mispriced players from `get_leaders` and ECR (buy: a top-15 share of targets or carries with a
  points rank outside the top 30; sell: touchdowns running well ahead of the volume). Write them
  as `[{"team_id", "partner_id", "give": [ESPN ids], "get": [ESPN ids]}]` and run
  `trade_eval.py --ros <ros file> --proposals <file>`. `team_id` is the proposer.

Check the output's header before trusting a result that leans on it: `no_fantasypros_projection`
(players scored on ESPN's weekly number instead), `byes_known_for_weeks`, and
`opponents_known_for_weeks` (rules 2 and 4 can only see opponents for the weeks listed; with this
week or next missing, check ESPN's schedule yourself before shipping a trade between those two
teams). `scored_from_week` is one past `week` once this week's games have started.

**Choosing.** Of the passing trades (`"pass": true`), pick at most one per team (rule 9),
preferring ones that fill her `weak_spot`, never a pair twice, and never one you couldn't
explain to her in two sentences. If a trade passes for both teams as proposer, it may go on
both pages, each from her own side. None passing is a normal day: no trade card.

**Writing the card.** `kind: "trade"`, `pos` (the position she receives), `level: "watch"`
(`"info"` when it's a rival trade), and a `trade` block copied from the script's result
without changing a number: `partner_id`, `give` and `get` (each `{id, name, pos}`), `you` and
`them` (each `{near, playoff, title}`), `week` and `flags`. The page prints those numbers itself, so the
`title` and `text` carry none (no decimals, no `%`, same rule as Step 5b). The `title` is the
offer ("Offer DeVonta Smith to Amie for D'Andre Swift"). The `text` leads with why it works for
both rosters in plain words, gives the one-line pitch she could send ("you're deep at running
back and thin at receiver"), and names a fallback version if there's a sensible one. Then one
line of personality, at most, aimed at the rosters, the projections or the fantasy gods, never
at either manager: the partner reads this card too. No fleece words ("steal", "fleece", "buy low
from her", "sell her on"); they break rule 6's spirit in front of the person they describe. The
`stat` pill is short, number-free, and says something true of *this* trade that isn't true of
every one: "both odds go up" when both sides' playoff odds rise, "a straight 1-for-1" for a
1-for-1. Never "both lineups improve": every card clears that bar. Credit FantasyPros for its
projections.

## Step 5b: write this week's advice for the computed cards

The Coach page's own cards (bench swaps, a hurt or bye-week starter, an empty slot, a starter
projected zero, a game-time decision, injury-report changes, the opponent preview, "nothing to
fix") are worked out from ESPN's capture on every page load. Each one names its exact situation
with a `key`. Your job is the words: real advice for this week, in the site's voice, written
against those keys, so managers never read a fill-in-the-blank template.

1. In the worktree, run `python3 scripts/coach_brief.py`. For the live week (and next week,
   when its capture is current) it prints every team's `summary_key` plus each card's `key`,
   `kind`, `level`, `stat` and computed `title`/`text`. The computed text states the facts
   behind the card; it's your source, not your copy. It always prints a top-level `audit`
   block too (see **Season audit** below); that key is not a week. With no live week, `audit`
   is the only key, so skip items 2-3 and write the audit.
2. For **every** card under a week key in the brief, write a `title` and `text` under its exact `key`, and one
   `summary` line per team under its exact `summary_key`. A `summary` is the one-line quip on that team's Game day
   when her lineup is clean: **110 characters at most** (the site drops a longer one and shows the computed wording), advice
   first, then one line of personality. Also write the week's **`league`** paragraph, `{key, text}`, under the
   brief's `league.key`: two or three sentences (not shown on the site since the league page was retired in Nov 2026, but still checked and cached), summing
   up the whole league from the brief's `league` facts (how many lineups have something to fix, how many starters
   are on bye, who is clean). It follows the same rules as everything else here: no decimals, percentages or point
   counts, counts in words ("seven of eight lineups"), no pronouns for a manager (name them), the headline above it
   already says "Bye week came for everyone" or similar so don't repeat it, one joke aimed at the fantasy gods or the
   schedule and never at a manager. At most about 400 characters. That key lists the very cards the
   summary sums up, so it's safe to name those players; it stops showing once the list
   changes. Lead with the advice (what to do, and why, in plain words a first-season manager
   follows), then one line of personality. Use
   what the brief and Step 4's FantasyPros context actually say about that player this week,
   and credit FantasyPros for anything it sourced.
3. **No projections, point totals or percentages in the text.** No decimals and no `%`: those
   numbers move all day, so the site keeps them in the card's stat pill, which it recomputes
   live, and `site/build.py` rejects written copy that carries a decimal, a `%`, "percent" or a
   point count ("17 points", "a 12-point edge"). Say "a couple of points better", "the bigger
   projection", "a big fat zero" instead. Week numbers are fine.
4. A card for a genuinely lineup-altering injury (a starter, ruled out or worse) follows
   CLAUDE.md's serious-moments rule: one plain, warm sentence, no joke, and never a cause or
   timeline no source gave you. A card for a bench-depth or minor designation still gets the
   normal Coach-card dial, advice first with one line of personality — see
   `examples/fp_news_calibration.md` for the same distinction worked out on fp_news cards.
5. Don't invent a card or a key. The site shows written copy only while its key is still
   computed, so copy for a situation that has since changed (a kickoff, a new injury) simply
   stops showing and the computed wording comes back. That's the intended backup, not an error.

**Season audit.** The brief's top-level `audit` block lists every team's season-audit cards (usually three:
Lineup IQ, Position strength, Projection vs reality; Position is left out before anyone has a finished game) with their `key`, `stat` and computed wording.
Write one `{title, text}` per key, dial "Coach cards": advice first, one line of personality. Roast the
lineup call, never the manager (the A–D band inside a Lineup IQ key is for invalidation only; never
mention a grade). Same number rule as above: no decimals or percentages, the stat pill carries the
numbers. The brief prints the audit even with no live week, so write it every run. Each key
already names everything the computed text does (the Lineup IQ key carries the worst call's week,
`:w3`; the Position key carries both ranks, `pos:now:RB1:WR8`), so your copy may name that week, those
players and those ranks, and it disappears on its own when any of them changes. Position strength is a snapshot of
today's lineup (each starter's average over the last three weeks), not a season total: write it as "your starters at X", never "all season",
and name no players in it. Its key carries the ranks but not who's starting, so a name would outlive a trade.

## Step 5c: voice gate

No card ships without `voice-check`'s sign-off, and that includes Step 5b's copy (every card, every team `summary`, and
the week's `league` paragraph) and the season-audit copy. Once Steps 5
and 5b are written, spawn the
`voice-check` agent (the `Agent` tool, `subagent_type: voice-check`) on them: write the cards to
a scratch file (or pass them in the prompt), keyed `<week>/<team_id>/<section>/<index>` so its
per-field table maps straight back to a card, and tell it the surface is **Coach cards**
(advice first, one line of personality). It judges `title` and `text` only; the numbers and
FantasyPros attributions are yours to keep exact, as in Step 5.

**Wait for every verdict.** Run `voice-check` in the foreground (`run_in_background: false`, wherever the `Agent`
tool takes it), including when the cards are split across several agents. In a cloud run, ending
your turn ends the run: an October 2026 run stopped with its voice check still going and committed nothing. Where
agents can only run in the background, don't start Step 6 until every report is in. An agent that fails (a usage
limit, a lost connection) has given no verdict, so it's never a sign-off: run it once more, and if it fails again,
stop without committing or pushing and lead the Output summary with its exact error.

- **reads as intended** → on to Step 6.
- **One round only.** Every card gets one verdict, and no card goes back for a second look (rerunning an
  agent that failed isn't a second round). So after the check, never write new copy of your own. A card
  ships as it was checked, ships with `voice-check`'s rewrite, or doesn't ship. Go card by card, not by the
  overall verdict, and treat a problem it reports across several cards as a flag on each card it names.
- **A card reads flat** → use `voice-check`'s rewrite **word for word**, but only if it keeps every fact,
  name, number and "per FantasyPros" attribution, adds no new claim, follows Step 5b's limits (a
  `summary` is 110 characters at most), suggests no trade outside a trade card, and doesn't repeat another
  card's joke or phrasing. If it fails any of those, or there's no rewrite, drop the card. Don't fix the rewrite.
- **A card breaks a rule** → drop it, even if there's a rewrite.
- Dropping is safe: a dropped Step 5b entry (card, `summary`, `league` or audit) just leaves the site on its
  computed wording, and an empty list is already the right answer for a team with nothing that reads well.
  List every rewrite used and every card dropped, with why, in the Output summary. Nobody reviews this
  PR, so this gate is the only one.

## Step 6: write the snapshot file

Overwrite the whole file (it's the rolling daily snapshot; Step 7 archives a dated copy of it
under `history/`, which is the record a later reflection reads):

```json
{
  "generated_at": "<ISO-8601 UTC timestamp for right now>",
  "league_key": "<league.json's fantasypros_league_key>",
  "trade_finder_disclosure_shown": <yesterday's value, or true if you relayed it this run>,
  "fantasypros": {"reached": true, "checked_at": "<ISO-8601 UTC time of Step 4's get_leagues call>"},
  "weeks": {
    "<week number>": {
      "teams": {
        "<team_id>": {
          "advice_cards": [...], "roster_ideas": [...],
          "coach_cards": { "<key from the brief>": {"title": "...", "text": "..."} },
          "summary": {"key": "<summary_key from the brief>", "text": "..."}
        }
      },
      "league": {"key": "<league.key from the brief>", "text": "..."}
    }
  },
  "audit": {
    "<team_id>": { "<audit key from the brief>": {"title": "...", "text": "..."} }
  }
}
```

`fantasypros` records Step 4's probe: `reached` is `true` only if `get_leagues` returned this league. When
it's `false`, add `"error": "<what failed>"` and write no FantasyPros-sourced cards. `scripts/check.py`
enforces both, and requires the field on every snapshot generated from 2026-10-13 on.

**After writing the file**, if Step 4a ran, add its `player_stats` block (season totals by ESPN player id, what the
matchup page's Key stats tiles divide by each player's own games):

```
python3 scripts/fp_player_stats.py --facts data/2026/week-NN/facts.json \
    --responses ../coach-daily-<date>.scratch/stats.json --into data/2026/fantasypros/latest.json
```

It replaces `player_stats` and nothing else, and prints the players it could not pair (no match, a different team,
ambiguous): list them in the Output summary, never guess at one. A run that skipped Step 4a, or whose lookups all
failed, writes no `player_stats`, and the page shows no tiles that day; never carry yesterday's totals forward
(they lag a week and the build drops them anyway). `scripts/check.py` validates the block.

If Step 4b ran, add its `matchups` block the same way (a rank out of 32 and a star rating out of 5 per team and
position, 1 = the easiest matchup, for the live week only):

```
python3 scripts/fp_matchups.py --week N \
    --responses ../coach-daily-<date>.scratch/matchups.json --into data/2026/fantasypros/latest.json
```

It replaces `matchups` and nothing else. It skips, and reports, any response whose window isn't exactly week
`N`, any team code it doesn't recognise, and any position that rated fewer teams than another: list everything it
reports in the Output summary. A run that skipped Step 4b writes no `matchups`; never carry yesterday's
forward, since a rating belongs to one week and the build ignores a block for any other week. `scripts/check.py`
validates the block.

One top-level entry under `weeks` for each week you wrote cards for (Step 3), each with one
team entry for every `team_id` in `league.json` (all 8), even when both lists are empty.
`coach_cards` and `summary` come from Step 5b; leave them out for a week the brief didn't cover. `league` (one per
week, not per team) comes from Step 5b too; a missing or stale one just means the page words the paragraph itself.
`audit` (top level, one entry per team) also comes from Step 5b; waiver and trade cards in
`roster_ideas` carry `pos` (Step 5), and trade cards their `trade` block (Step 5a). A trade isn't
tied to one week, so put it in `roster_ideas` under every week you write.

## Step 7: build, check, commit, push the branch

1. `python3 site/build.py` then `python3 scripts/check.py`. Fix anything either flags. Don't
   edit or commit any recap file or any `data/2026/week-NN/` file.
2. Archive today's snapshot: `python3 scripts/snapshot_history.py`. It copies `latest.json` to
   `data/2026/fantasypros/history/<Pacific date>.json` and rebuilds `history/index.json`. Earlier days are
   never touched; a second run on the same Pacific-time day (manual reruns included) replaces that day's file.
   **Before** running it, if Step 2 found an older coach-daily branch still unmerged, copy its day file(s)
   into the worktree (`git checkout origin/coach-daily-<that date> -- data/2026/fantasypros/history/<its day>.json`)
   for any day not already there: `coach-daily-pr.yml` closes that branch's PR as superseded by today's,
   and its day would otherwise vanish with it. The script then lists them in `index.json`. Re-run `python3 scripts/check.py`.
   Then commit **only** `data/2026/fantasypros/latest.json`, `data/2026/fantasypros/history/<Pacific date>.json`
   (plus any day carried forward just above) and `data/2026/fantasypros/history/index.json` on the worktree's `coach-daily-<date>` branch.
   Never `git add -A`. All three, every run: the history copy is part of the snapshot, not an
   extra. If a prompt that invoked you says to commit only `latest.json`, it predates the archive;
   commit all three anyway. `coach-daily-pr.yml` opens a `coach-daily history copy missing` issue
   for any branch without them (Nov 9-11 2026 shipped without, and nobody noticed).

   **If archiving fails**, the cards still ship: the live site reads only `latest.json` (and ignores it
   after 36 hours), so a history problem must not cost the league its day's Coach cards. Delete any
   half-written file under `history/` (`git status` shows it), commit `latest.json` alone, and say in
   the Output summary that today's history copy is missing. The next run adds its own day and rebuilds
   `index.json`; don't hand-edit a history file to make `check.py` pass, re-run the script instead.
3. Push the branch, and that's your last step on GitHub:
   `git push -u origin coach-daily-<date>`. Don't open, merge, or close any PR yourself.
   `.github/workflows/coach-daily-pr.yml` runs on that push: it refuses a branch that changes
   anything but the three snapshot files above, re-runs `check.py`, opens the
   `Coach: daily FantasyPros cards (<date>)` PR, turns on auto-merge, and closes the older
   coach-daily PRs today's supersedes. It refuses (and turns auto-merge off on) a branch that
   changes any other file or rewrites an earlier day's history file (today's own day file may be
   replaced, for a same-day rerun), flags a branch whose PR conflicts with `main`, and opens an
   issue when the snapshot has no cards for ESPN's live week (so skipping Step 1's capture shows). No human review is needed — small, derived data whose
   copy already passed Step 5c. Never push to `main` directly. If the push itself fails, say
   so in the Output summary and keep the worktree, so the commit isn't lost.
4. Remove the worktree and its scratch folder, from the project folder: `git worktree remove --force
   .claude/worktrees/coach-daily-<date>` (--force: the captured week folder is untracked), then
   `rm -r .claude/worktrees/coach-daily-<date>.scratch`.
5. Don't deploy the website yourself — merging the PR fires `live-update.yml`'s push deploy.

## Output

A short summary, opening with "FantasyPros reached" or the reason it wasn't: the branch you pushed (the `coach-daily-pr` workflow opens its PR; if it fails it opens a `coach-daily-pr failing` issue), which teams got a new waiver idea or
an evaluated trade today (and how many trades the scan passed league-wide, or "trades closed" after the deadline), any FantasyPros injury/news changes worth knowing about, any card Step 5c dropped
or swapped for `voice-check`'s rewrite (and why), any rostered player Step 6's stats script could not pair (or that Step 4a was skipped), whether Step 7's history copy was written, and — only the first time
it comes up — Trade Finder's premium disclosure.
