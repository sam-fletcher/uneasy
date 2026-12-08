# Liaise "Look at partner's secrets": mark, don't filter

Branch `claude/liaise-look-mark-1a5dd3`. Item `liaise-look-at-secret-filter-reader` (deleted).

## What changed and why

The look grants the secrets to the **preparer's seat** (`applyLookAtSecret` → `choice.PlayerID`), but a Make Demands
perform-steps winner who stands in for the preparer was shown a list filtered by what the **stand-in** can read. The two
could disagree. The owner ruled on 2026-12-08: show the stand-in every partner asset that holds a secret, and mark, without
hiding, the ones the preparer already reads in full. A marked asset stays pickable (wasting the look is the demander's call).

- **Server** — new `GET /api/plans/{planId}/liaise-look-marks`
  ([plan_clandestinely_liaise_look_marks.go](../../../handler/plan_clandestinely_liaise_look_marks.go)). Whoever fills the
  preparer's seat (`actsForPreparer`) gets `{seat_id, reads_all_asset_ids}`: the assets with `secret_count > 0` whose secrets
  the preparer's seat reads in full. One yes/no per asset. No text, no count. Anyone else gets 403, and it answers 409 unless the plan is resolving and the liaison is in Things We Share (the same two checks as `share-choice`), so a former stand-in can't keep reading it. `look_at_secret` still
  accepts any live partner asset (`clValidateShareTarget` is unchanged).
- **Client** — `ThingsWeShare.svelte`: a stand-in's list is by existence (`secret_count > 0`), as a watcher's copy already
  was; the preparer's seat's marks come from the endpoint and show as "<preparer> already reads every secret here" under the
  card (new `noteFor` prop on `CardPicker`). The empty line reads "<partner> has no assets with secrets." The preparer's own
  picker, and the partner's for their own seat, keep today's filter by what *they* read (same code path, `listByExistence`
  is false for them).
- **Freshness** — the picker asks again on `secret.visibility_grant` and `secret.created` (the page now dispatches both as
  window events, as it already does for war events). A new secret on a marked asset un-marks it; a grant marks it. The old
  marks stay on screen until the new answer lands, and an older answer never overwrites a newer one.

**Where the field lives (rejected alternatives).** The plan payload (`ListPlans`, the WebSocket plan events) is the same
bytes for every viewer, so a per-seat field cannot go in it, and a per-seat copy in `resolution_data` would have to be
rewritten on every grant anywhere in the game. A field on the plan payload for the stand-in only would have meant a
viewer-scoped branch in the one serializer every table member shares. A dedicated GET, scoped to the seat-holder and asked
only while the picker is open, keeps the shared payload viewer-free, and follows `war-state` / `duel-state`. The set covers
every asset in the game rather than only the partner's, so a take mid-step changes what is pickable without making the
answer stale.

**Why it is allowed.** Who reads which asset's secrets is already broadcast to the table (`secret.created` and every
`secret.visibility_grant`, carrying the asset and player ids). One yes/no per asset about the preparer says nothing the
table doesn't know. Secret text and known counts never go to the stand-in.

**An old tab** ignores the new endpoint and keeps today's behaviour (a filtered list, no marks); the server still accepts
every pick. **A new tab on an old server** gets a failed fetch and shows the full list unmarked (never shortened). **Two at
once** — the pick itself is unchanged (same `share-choice`, same transaction), so no new race.

## How it was verified

All against this branch's code, on private databases (never `uneasy_test`):

- `make check-fast` — passes.
- `make test-integration` — whole suite passes. New: `TestMakeDemandsRulings_StandIn_LiaiseLookMarksNameWhatThePreparerReads`
  (the preparer reads one partner asset in full, the stand-in reads another; the payload marks only the preparer's, for the
  preparer's seat; a half-read asset and a secret-less one are not marked; the body holds no text; a bystander, the partner and
  the locked-out preparer get 403; a new secret on a marked asset un-marks it) and `..._LiaiseLookMarksWithoutAStandIn`.
- `standInLines.test.ts` — renders the picker for the stand-in, the preparer and the partner and pins each list, the mark and
  the empty line.
- **Both new tests fail without the change**: with the marks computed for the typist's seat instead of the preparer's, the
  server test fails on `seat_id` and the marked id; with the old `ThingsWeShare.svelte`, 8 vitest cases fail (the four new
  stand-in cases and the four "two sides" grid cases that now say "<partner> has no assets with secrets."). The preparer and
  partner cases pass on the old code too, which is the point: those pickers are unchanged.
- e2e: `clandestinely_liaise*.spec.ts` (14 tests) pass against a server built from this worktree on `:8171`. The new test
  `perform_steps: the stand-in's look picker …` lists a holding bob can't read, marks the one alice reads, then lets alice read
  the other mid-step and sees its mark appear with no reload, and picks the marked one.
- 375px screens, before (the pre-change commit, on its own server) and after, opened and read: the stand-in's picker (before:
  an asset bob reads is hidden although alice doesn't read it; after: all three listed, "alice already reads every secret
  here" on the one she reads), the stand-in's empty state, and the preparer's own picker (identical).

Not run against this branch: the rest of the e2e suite beyond the two Liaise specs.

## Behaviour changes to look at before merging

- A stand-in now sees assets they can already read themselves (previously hidden), and no longer sees the preparer's names
  in the empty line ("<partner> has no assets with secrets.").
- A **watcher's copy** of the stand-in's screen lists by existence as before but carries no marks: the endpoint answers only
  the seat-holder, and a copy is mechanical. Marks appear on the stand-in's own screen only.
- The marked card is taller (the line wraps to two lines at 375px).

## Open questions for the owner

None new. Still not ruled, so not built: whether the log line for a look that grants nothing new should say so.

## Noticed, not fixed

- A watcher's copy of a **preparer's own** Things We Share screen (no stand-in) lists by existence but still says "you can't
  already read" in its empty line. Pre-existing; the same sentence is shown to the preparer themself.
