# Liaise labels and the Rumors who-can-read line

## What changed and why

Two wording changes, both settled by the owner on 2026-12-06. No server code, no logic, no payload.

1. **Clandestinely Liaise, Things We Share.** The two peer options now read "Update partner's peer"
   and "Break partner's peer" (`ThingsWeShare.svelte`). They drop the "a" to match their siblings.
   "A partner's" hinted at more than one partner. "Partner's", not "your partner's", because a
   Make Demands winner reads these labels for the preparer's seat. The three e2e clicks in
   `clandestinely_liaise.spec.ts` follow. The Help panel's wording (`plans/buffets.ts`) is unchanged,
   as the brief asked.
2. **Spread Rumors, hide the source.** Under the "What the Secret says" box, and above the split
   hint, a faint line (`choices-note muted`, the split hint's class) says who can read the secret:
   - the actor, on a make or a mar: "Only you can read it. Whoever takes or breaks this asset learns it."
   - a Make Demands winner hiding the preparer's source: "Only you and <preparer> can read it.
     Whoever takes or breaks this asset learns it." The name is `scene.shelterID`, as the hide label
     uses it.
   - not in a watcher's copy (`ctx.copy`), whose "you" is the actor's.

   The owner ruled that the box carries this line because splitting the source only works if
   players know each piece is found by taking or breaking its asset.

## How it was verified

- **Component test first.** `SpreadRumorsHideSource.test.ts` gained a "who can read the secret"
  block (plain line on a make, on a mar, the stand-in's "Only you and ravi", line above the split
  hint, none in a copy). Before the component change, four of those cases failed: the plain line on
  a make and on a mar, the stand-in line, and the position check. The copy case passes on both
  sides because it asserts absence. After the change, the file passes 15 of 15.
- `make check-fast` passes in the worktree: Go unit tests, lint, svelte-check, Prettier, Vitest
  (188 files, 3815 tests), tracker check, actionlint and the hook tests.
- **e2e against the worktree.** I built the worktree on its own server (`:8192`, private database
  `uneasy_claude_liaise_labels_rumors_line_752354`). `clandestinely_liaise.spec.ts` and
  `spread_rumors.spec.ts` passed 16 of 16 there.
- **Screenshots.** Before and after at 375px, the Liaise Things We Share chips and the Rumors hide
  step as the preparer. The "before" build is `main`'s two `.svelte` files, built and served on `:8193`
  against the same database.
- **Not run:** `make test-integration` (no Go changes) and the full e2e suite. The e2e specs assert
  the chips' clicks, not the new who-can-read line. The component test covers that line.

## Behaviour changes to look at before merging

- The Liaise labels change. A tab still open across the deploy shows the old text until it reloads.
  The option keys are unchanged, so no payload changes.
- The hide step shows a new line to the actor on every hide, and to nobody in a watcher's copy.

## Open questions for the owner

None.

## Noticed, not fixed

- `frontend/src/lib/plans/buffets.ts` (the Help panel) still says "Update a peer" and "Break a peer",
  with "any one of the partner's peers". The brief left it alone. It may be worth aligning the Help
  wording with the new labels in a later pass.
