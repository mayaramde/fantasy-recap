---
name: fantasy-orchestrator
description: Entry point for ALL Fantasy Recap work — invoke this before responding to any request about drafting, redoing, tweaking, or publishing a weekly recap; running or updating the Coach page's start/sit or waiver cards (it no longer makes trade ideas); or why the Live page, a capture, or a deploy looks stale/broken. Triggers on "draft the recap", "write week N", "redo the recap", "update the Cambri matchup blurb", "publish/ship the recap", "run the coach cards", "refresh waiver ideas", "is the live page stale", "re-run coach-daily", and everyday phrasing like it — including follow-ups ("tweak that", "redo this one", "supplement with X", "improve that blurb"). Does NOT trigger on generic football/fantasy questions with no repo action attached ("what does PPR mean"), or on a change to scripts/, site/, or CI unrelated to recap content — those go through the normal engineering flow with code-reviewer, not this skill.
model: inherit
---

# Fantasy orchestrator

Coordinates recap production and shipping, and the daily Coach snapshot.
Doesn't write recap content, capture data, or review code itself — it
triages the request and runs the right skill(s) in order, in this same
session, passing along whatever the next step needs.

## Execution model

The four skills (`recap-capture`, `recap-write`, `recap-ship`, `coach-daily`)
run in this session, one after another, because each step needs the
previous one's output. The two read-only judges, `recap-fact-checker` and
`code-reviewer`, are spawned as real subagents (via the `Agent` tool) from
inside `recap-write` and `recap-ship`, because their value is being
independent of whatever produced the thing they review. `voice-check` is a
third read-only judge, spawned the same way but by this orchestrator itself,
right after `recap-write` writes the draft and before the final fact-check (Phase 2).

## Team

| Member | Type | Role | Skill it uses | Output |
|--------|------|------|----------------|--------|
| (this session) | — | capture | `recap-capture` | `data/<season>/week-NN/{espn.json,facts.json}` |
| (this session) | — | write | `recap-write` | `recaps/<season>/week-NN.json` (`status: draft`), draft PR, preview URL |
| recap-fact-checker | custom agent | fact-check | (invoked by recap-write) | PASS/FAIL + claim table |
| voice-check | custom agent | voice review | (invoked by this orchestrator, Phase 2, and by coach-daily) | per-field verdict (recap mode: 1-5 scores, pass bar, scans) + rewrites |
| (this session) | — | ship | `recap-ship` | published site + publish PR |
| code-reviewer | custom agent | code review | (invoked by recap-ship, conditionally) | findings list |
| (this session) | — | daily snapshot | `coach-daily` | `data/<season>/fantasypros/latest.json`, plus a dated copy in `fantasypros/history/` |

## Workflow

### Phase 0: intake & triage (always entered first — this skill is the repo's entry point)

Before anything else, sort the request:

- **Trivial / conversational / no fantasy-football domain knowledge needed to answer** ("what does PPR mean", "who's Ja'Marr Chase") → answer directly. Stop.
- **A change to `scripts/`, `site/`, `.github/`, or any other engineering work not about recap *content*** → this is the normal PR flow, not this skill. Use `code-reviewer` the way any non-trivial change would, per CLAUDE.md. Stop.
- **"Why is the live page stale / ESPN 401 / deploy failing"** → answer from `docs/vercel.md`, `docs/architecture.md`, and the relevant GitHub Actions run logs. No skill writes anything for this; it's a diagnosis, not a production step. Stop.
- **Anything else about a weekly recap, the Coach page, or coach-daily's cards** → continue to the context check below.

**Context check** — figure out which stage of the pipeline the request is actually asking for:

1. Identify the target season/week. Default to the most recent week that's final but has no recap yet (check the Live page / most recent `data/<season>/week-NN/` capture against `recaps/<season>/`); use an explicit week if the user names one.
2. Look for `recaps/<season>/week-NN.json` on an up-to-date `main` (`git fetch origin`, then
   check `origin/main`) and on any open `recap-week-NN` PR (drafts auto-merge, so a stale local
   checkout can miss one). Read its `status` if it exists:
   - **Absent** → this is a new recap. Go to Phase 1 (recap-capture), then Phase 2 (recap-write).
   - **Present, `status: "draft"`** → a revision. If the request implies the underlying data might have changed (re-capture explicitly asked for, or the data looks stale), go to Phase 1 first; otherwise skip straight to Phase 2 (recap-write) with the existing draft as input.
   - **Present, `status: "published"`** → nothing left to draft or revise. A request to "redo" a published week is unusual — confirm with the user what they actually want (a correction PR is different from a normal draft cycle) rather than assuming.
3. A request to **publish, approve, or ship** → Phase 3 (recap-ship) directly, using whatever draft already exists. If no draft exists yet, say so — there's nothing to ship.
4. A request about **coach cards, waiver ideas, or "run coach-daily"** → Phase 4 (`coach-daily`), independent of the recap pipeline above. For **trade ideas**, say that `coach-daily` no longer makes them (the 2026 trade deadline is Dec 2).

### Phase 1: capture — runs `recap-capture`

Input: target season/week. Output: `data/<season>/week-NN/{espn.json,facts.json}` on disk,
`complete: true` confirmed. See `recap-capture`'s own SKILL.md for the exact steps (Chrome
capture, the headless fallback, `analyze.py`) — this orchestrator just confirms the output exists
and is complete before moving on. If capture fails and the documented fallback also fails,
**stop and tell the user** — don't proceed to writing a recap from data that isn't there.

### Phase 2: write — runs `recap-write`

Input: `data/<season>/week-NN/{espn.json,facts.json}`, FantasyPros context, (if a revision)
the existing draft. Output: a voice-checked, fact-checked `recaps/<season>/week-NN.json` with
`status: "draft"`, the `Week NN recap draft` PR, and a review preview URL for the user.

Order, **voice first, truth gate last**: `recap-write` Steps 1-2 (joke-first write, `check.py`),
then the voice gate below, then `recap-write` Step 3 (one final fact-check), then Step 4 (draft
PR and preview). Why this order: the old one (fact-check, voice, re-fact-check every round) ran
each joke through a literal fact-check after every rewrite, and the recaps came out reading like
box scores. The fact-checker now runs once, flags only false claims, and fixes them with the
smallest change that keeps the joke. If it still FAILs after two fix rounds, stop and show the
user its last report. Voice rounds are capped separately (below).

**Voice gate.** Once the draft passes `check.py`, spawn the `voice-check` agent on it (the
`Agent` tool, `subagent_type: voice-check`), passing the draft's path and, for a partial
revision like one blurb or the glossary, which fields changed so it judges those rather than
re-litigating the whole recap. It reads CLAUDE.md's Voice section and the Week 11 calibration
recap itself and scores recap fields 1-5; a scoreboard-led field (one that opens with the
winner, score or margin, or has no joke without them) scores at most 2.
The fact-checker doesn't judge tone, so this is the only voice check, and `recap-write`'s joke
pass (Step 1b) is what it's checking against.

- **reads as intended** → on to `recap-write` Step 3 (the final fact-check).
- **reads flat** or **breaks a rule** → hand its report back to `recap-write` to revise the
  fields it scored low (its rewrites, the missed callbacks, the reused phrases), re-run
  `check.py`, then the voice gate again. Don't fact-check between voice rounds; the final
  fact-check catches anything a rewrite got wrong. **The voice cap is two `voice-check` runs in
  total** (the first review plus one re-review after revisions; `coach-daily` has its own one-round rule),
  separate from the fact-check's two fix rounds.
- **Voice cap spent, still flat** → do not stall the unattended Tuesday run. First, a **breaks a
  rule** verdict (em dash, joke on a real injury, roast at a person, invented injury or motive)
  is not waived: if one survives the voice cap, cut the offending field's joke back to plain fact
  (or drop the field if it's optional), re-run `check.py`, and note which field was stripped;
  don't loop. This happens **before** the final fact-check, so the stripped line gets checked
  too. Then run the final fact-check, open the draft PR and the preview anyway (`recap-write`
  Steps 3-4), put `voice-check`'s last report in the PR body, and tell Maya "voice: reads flat,
  report attached" (and which field, if any, was stripped). Nothing publishes without Maya's approval, so a flat draft only ever
  reaches a preview.
- **Fact-check** still FAILing after its two fix rounds: stop and show the user the
  fact-checker's last report (and `voice-check`'s, if the voice cap was spent).

### Phase 3: ship — runs `recap-ship`

Input: `recaps/<season>/week-NN.json` (status `draft`, voice-checked and fact-checked, or carrying a "reads flat" voice report in its PR body, which `recap-ship` shows Maya with the preview). **Nothing
publishes without the user's explicit approval of the preview.** Then `recap-ship` flips
`status` to `"published"` and opens the `Publish week NN recap` PR — CI deploys the live
site automatically once that PR merges (`live-update.yml`'s `push` trigger), not this skill.

### Phase 4: coach-daily (independent of the recap pipeline)

Input: none beyond the target date. Output: `data/<season>/fantasypros/latest.json` and its dated
copy `fantasypros/history/<Pacific date>.json` (plus `history/index.json`), committed and
pushed on its own `coach-daily-<date>` branch; `.github/workflows/coach-daily-pr.yml` opens the PR
with auto-merge. `coach-daily` runs its own `voice-check` gate on the cards before writing the
file (its Step 5c, one round), since that PR merges without a human reading it. Doesn't touch any recap or any `data/<season>/week-NN/` file — see
`coach-daily`'s own SKILL.md.

## Error handling

| Situation | Strategy |
|-----------|----------|
| ESPN capture 401s and the documented fallback (`capture_node.mjs`) also fails | Stop. The league has likely gone private again: tell the user (the commissioner switches it back to public) — don't guess at data. |
| FantasyPros MCP is unavailable or gated (premium tool) | `recap-write` proceeds on ESPN data alone, notes the gap; never invents an injury/bad-luck cause it can't source. |
| The user approves a preview, then asks for a change before shipping | Loop back to `recap-write` for that change, then re-run the voice gate and the final fact-check and re-deploy the preview — don't skip re-verification because "it was already approved." |
| Maya supplies her own copy | It's the calibration standard, so skip the voice gate for her lines. Run `check.py` and a fact-check limited to claims of fact, flag anything false or against a hard rule to her, and change her wording only with her OK. |

## Test scenarios

- **Normal:** "draft the week 4 recap" → no `recaps/2026/week-04.json` yet → capture → joke-first
  write → `check.py` → voice-check "reads as intended" → final fact-check PASS → draft PR open,
  preview URL shared, waiting on approval.
- **Flat voice:** blurbs that open with "X won by N" and save the joke for the end →
  `voice-check` "reads flat" (scoreboard restatements score <= 2) with joke-first rewrites → up
  to two voice rounds back through `recap-write` → final fact-check → draft PR and preview.
  Still flat after two: draft PR and preview anyway, report in the PR body, "voice: reads flat,
  report attached" to Maya.
- **Fact fix keeps the joke:** the final fact-check finds "finally started Kelce" is false (he
  started earlier weeks) → smallest true fix ("started") applied, re-checked, no extra voice round.
- **Revision:** "tweak the Cambri blurb in this week's recap" → draft already exists → straight
  to `recap-write` with the existing draft, skipping capture → voice gate on that field → final
  fact-check → updated draft.
- **Triage:** "what does PPR mean" → answered directly, no skill invoked. "make the standings
  table sortable" (`site/`) → the normal engineering flow, not this skill.
- **Ship:** "publish the recap" with an existing fact-checked draft → straight to `recap-ship`,
  which confirms approval before touching `status` or the live site.

## Tools

Skills name tools by role (see `references/tools.md`); when a role's preferred tool is
unavailable, use its listed fallback rather than failing.
