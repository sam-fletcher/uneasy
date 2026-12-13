# Seek Answers' truths on the Rumors tab

## What changed and why

The owner's ruling of 2026-12-13: every truth known to the table is listed on
the Public Record's Rumors tab, after the rumours, in a group of its own, and
on the "Laws, rumors and tones" card marked TRUTH. Until now nothing gathered
the truths a new truth must not contradict. Seek Answers gives three kinds:
what the preparer learned before the roll, declared truths and truthful
answers.

Ruled at this PR's review (2026-12-13):

- **No byline, on the tab or the card.** A truth mustn't be read through a
  biased lens, and its "author" is a player, irrelevant to the fiction.
- **No TRUTH label on each tab entry.** The "N truths" heading says it ("I
  don't want to repeat the heading"). The card has no such heading, so it
  keeps the label. The Laws tab stays without a per-entry TREATY.
- **The pre-roll's "one thing you've learned" is a truth,** and its field gets
  the "Laws, rumors and tones" link. No other plan's pre-roll does.
- **The pre-roll asks in two fields,** the research and then what was learned.
  Only the second is the truth; the research is narration. The post carries
  both, research first.
- **Each truth records its author, shown nowhere:** whoever typed it. That is
  the preparer for what was learned, the preparer or a Make Demands winner
  declaring in their stead for a declared truth, and the answering player for
  an answer. Editing, if added, would be for typos, so it belongs to the typer.
  Backfilled declared truths get the preparer: a stand-in can't be told apart.
- **The two fields are labelled with the halves of the book's pre-roll line,**
  with no placeholders.
- **The research field starts from the preparation note.** The note is what
  `seek/PrepForm.svelte` sends as `preparation_notes`: it is stored in
  `plans.preparation_notes`, required by the server and posted to the table,
  and every player receives it on the plan (`GET /plans`, `plan.prepared`). So
  the pre-roll reads `plan.preparation_notes` and passes it as the field's
  `draft`, as Spread Propaganda's does. What was typed in the field, a cleared
  field included, wins over it after a reload. A dev-seeded plan can lack a
  note, and then starts empty.

- **A `truths` table (migration 083)**, not a rev inside `resolution_data`.
  The dot needs every truth to carry a `rev` from `laws_rumors_rev_seq`.
  `resolution_data` is a TEXT column: nothing could make a rev mandatory there,
  and the seen-marker's clamp would have had to parse JSON in SQL. The plan's
  panel still reads its own copy. A truth is never edited, so the two can't
  drift. The schema refuses empty text.
- **What was learned** is recorded by `seek-cast-roll`, in one transaction with
  the preparer's post and the roll. The route takes `research` and `learned`.
  It still accepts the single `narration` a tab opened before this deploy
  sends, and keeps that whole, as it can't be told apart. The research field
  keeps the old field's saved-draft key, so half-typed words survive the deploy.
- **`author_id`** is nullable with `ON DELETE SET NULL`. Player rows are only
  removed with their game (no code deletes one, and an account with players
  can't be deleted), which takes its truths anyway. `rumors.source_player_id`
  cascades; `SET NULL` instead means that a row removed on its own would leave
  the truth, authorless. It is `json:"-"` through `sqlc.yaml`.
- **The backfill draws each rev with `nextval`**, in plan order, one at a
  time. What was learned comes from the preparer's post against the plan: only
  the cast route ever wrote one, and a chat message never carries a plan. During a rolling deploy the old server is still drawing from the same
  sequence, so reading it once and moving it afterwards could have issued a
  rev twice or set it backwards.
- **The marker.** Truths share the Rumors marker, as treaties share the Laws
  one. The clamp includes them, and writing or editing a rumour no longer
  moves your marker past a truth you haven't seen.
- **Who wrote a truth** is its author above, and "your own writing isn't new
  to you" follows them. The asker of a question isn't caught up, because the
  answer is news to them.
- **Live:** a new `truth.declared` event, shaped like `treaty.agreed`.
  `GET /state` and `GET /rumors` carry `truths`.
- **The plan lock.** The brief expected declaring and answering to run under
  it already; neither did. Cast, declare, ask, answer and veto now do
  (`saUpdateLocked`), so the rev is drawn in the same transaction as the
  append, a double tap can't record two truths for one pick, a veto can't
  overwrite an answer, a question asked beside a declaration can't save the
  declaration away (which left the truth listed and the pick unspent), and two
  casts give one roll and one truth.

## How it was verified

- `make check-fast`: lint and type checks clean, Go unit tests pass, 4660
  Vitest tests.
- `make test-integration` on a private database: all nine packages pass.
- New server tests (what was learned, an old tab's one field, two casts at
  once, rev order and authors on a make and a mar, veto, clamp, both marker
  directions, a double declare, an ask beside a declare and an answer beside a
  veto in both orders, game deletion, the migration's backfill and authors over
  two games) and five rollback cases in the held-route table. A unit test that
  a truth's author is in no payload. Unit tests for the two fields, the live
  event, the tab and the card, and one e2e for the field's link, the tab and
  its dot.
- The full e2e suite against this worktree's own server: 454 passed, none
  failed. That was before the last round (the typist as author, the two
  labels); after it, `make check-fast`, the Seek Answers, truths and held-route
  integration tests and 15 e2e (`seek_answers`, `play_steps`, `roll_footer`)
  passed, and the full integration and e2e suites were not rerun. The same
  `make check-fast` (4664 Vitest) and 15 e2e passed again with the prefill,
  which `savedSeeds.test.ts` pins.
- **The new tests bite:** with the row lock taken out of `saUpdateLocked` the
  race tests and the double cast fail; without the cast's event, its rollback
  case fails; without the post branch of the backfill, the migration test
  fails; without the field's link, the e2e fails; with the author sent, the
  answer given the wrong author (in the route or the backfill), or the whole
  post recorded as the truth, a test fails.
- **Not tested:** the backfill running while another server draws revs.
- **Order, one game:** truths read in the order they happened on both the
  Rumors tab and the card.
- **The deploy, for real** (before the pre-roll joined): a game parked mid-Seek
  Answers on the old build (two truths, one answer, a question out), then the
  new build started over the same database. They were backfilled above the old
  rumour, the two caught-up players got no dot, and the open question was
  answered afterwards and joined the list. The pre-roll's backfill and the
  authors have the migration test only.
- Screens at 375px before and after, from one scripted game on `main` and one
  on this branch: the pre-roll fields, the Rumors tab, its dot and the card.

## Behaviour changes to look at before merging

- **The pre-roll is two fields now,** and both are required. The first starts
  from the preparation note, marked as a sketch to change.
- **A watcher's grey copy of the preparer's form shows that note** in the
  first field, as Spread Propaganda's does. The note is already public.
- **Pre-roll texts from before the split stay whole** as truths, the research
  included, because the two can't be told apart. The same goes for a tab that
  was open across the deploy.
- **Backfilled declared truths have the preparer as author,** even where a Make
  Demands stand-in typed one. The chat log names who typed it.
- **Casting now lights the Rumors dot** for everyone but the preparer.
- **The rolling-deploy window:** while the old server still serves after
  migration 083 has run, a cast, declaration or answer it takes gets no truth
  row, so it never joins the tab. Its rumour writes don't know about truths,
  so one can move its writer's marker past a truth they haven't seen.
- **Existing games:** truths are backfilled, what was learned from the
  preparer's post and the rest from `resolution_data`. Both have been kept
  since June 2026; anything earlier stays where it was.
- **Order:** oldest first. Backfilled truths have no times, so within one plan
  it is what was learned, then declared truths, then answers.
- A question shows in the secondary shade and its answer in the main one.
- **A tab still open on the old code** ignores the new event and field.
- **Migration 083 is a one-way door.** The down migration drops the table;
  every truth's words are still in its plan's `resolution_data` or the
  preparer's post.

## Open questions for the owner

- `docs/work/questions/truth-edit.md`: should a truth have an Edit button, who
  may use it, what does an edit post, and does it light the dot again? Wanted
  but not ruled, so not built.

## Noticed, not fixed

- Seek Answers' other routes still save the plan without its lock: recorded in
  `next/plan-state-routes-double-tap-unlocked.md`.
