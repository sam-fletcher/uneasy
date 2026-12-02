# seek-answers-mar-spec — hand-over note

Branch `claude/focused-payne-97e94a`. Started from the coordinator's brief: the
nightly e2e run was red on `frontend/tests/e2e/seek_answers.spec.ts:347` (the
"Stepper picks … no secret reaches them" test), failing the same way on `main`.

## What changed and why

**The cause is a stale spec, not a product regression.** One assertion at the
end of that test looked for the asset card on the reloaded "Where" picker by its
accessible name, `"bob's holding Holding 1"`: name first, then the type glyph,
then the note count. The shut asset row no longer draws it that way.

The asset card was rebuilt in ca99a875 ("One asset card everywhere", PR #225,
merged 2026-12-01). Its shut row now puts the type glyph before the name, and
the accessible name became `"Holding bob's holding 1"`. That order is the ruled
one: DECISIONS "Screen anatomy" (the shut row) says the type glyph "leaves the
right-hand cluster for the front of the name". The spec line was written on
2026-11-01 (a7c3f083), before the rebuild, and nothing updated it. The other
specs the rebuild touched were fixed in edfc86cc; this one was missed, so the
nightly was the first place it showed.

**Change (test only, no product code):**
- `frontend/tests/e2e/seek_answers.spec.ts`: the selector becomes
  `"Holding bob's holding 1"`, with a comment naming ca99a875 / PR #225.
- The comment above it said the picker shows the asset's "public count of 1".
  That "1" is the intact-note count. `SceneSetupForm` never passes a known
  secret count to its cards (`git log -S knownSecretCount` on that file finds
  no commit that adds it), so the picker has never drawn a secret eye. The
  comment now says so, and the secrets-API check stays the one that proves
  existence.

**Why not the app:** the glyph-first row is deliberate and ruled, so changing
the app to match the old spec would undo a ruling. The product code is unchanged.

**Hypotheses checked (diagnosing-bugs):**
1. App regressed in the reveal step. Ruled out: the reveal, break and penalty
   steps all pass their assertions up to the reload, and the failing line is
   the only one that fails.
2. The picker lost the asset. Ruled out: the failure snapshot shows
   `Holding bob's holding 1` present on carol's reloaded page; only its name
   order differs.
3. The asset's name or type changed. Ruled out: the seed names are unchanged
   (`bob's holding`, one intact note).

## How it was verified

All against this worktree's own server (`make build`, `UNEASY_DEV=1`, port 8110,
private database `uneasy_claude_focused_payne_97e94a`), not `:8090` or `uneasy_test`:

- Before the fix: `seek_answers.spec.ts` — 9 passed, 1 failed, at line 508
  (`"bob's holding Holding 1"` not found; the snapshot shows
  `Holding bob's holding 1`).
- After the fix: `seek_answers.spec.ts` — 10 passed.
- Full e2e suite (`E2E_BASE_URL=http://localhost:8110 npx playwright test`,
  every spec, after the fix): 306 passed, 0 failed (5.9 min).
- Not run: `make check-fast` and `make test-integration`. This change touches
  only one e2e spec file and no Go or unit-tested frontend code.

## Behaviour changes to look at before merging

None in the app. One e2e assertion and its comment changed.

## Open questions for the owner

None blocking. One possible product question, filed as a noticed item below.

## Noticed, not fixed

- The "Where" picker in `SceneSetupForm` passes no `knownSecretCount` to its
  asset cards, so an asset with secrets shows no eye there. The shut-row ruling
  shows the eyes on a card, and `AssetCardSelectable` says the picker should
  show them when a known-count source exists. This is a product gap, not a
  regression. It may be deliberate, since the picker is for choosing a place and
  not for reading secrets, so it needs the owner's word before anyone changes it.
