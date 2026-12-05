# Retinue "Write a secret" field: prompt, hint, who can read it

## What changed and why

The secret editor's placeholder held the three conditions for a secret as a
numbered list. At 375px it cut off after the first, and the whole thing vanished
as soon as the player typed, the moment the conditions matter. Owner ruling,
2026-12-05 (the private decisions file, "Writing a secret"):

- The placeholder is now a one-line prompt: "What is this asset helping you hide?"
- The conditions are one hint sentence under the field, above Cancel/Save, in the
  form-hint look (`--text-small`, `--color-text-secondary`).
- Under it, a fainter line (`--color-text-faint`): "Only you can read it. Whoever
  takes or breaks this asset learns it."
- Both lines live inside the open-editor branch (`writingSecretFor === asset.id`) in
  `RetinueView.svelte`, so a closed card is unchanged. They use a component-scoped
  `.secret-hint` class (`planPanel.css`'s `.form-hint` is only loaded with the plan
  panels, and nothing in `shared/*.css` is named `secret-hint`).

General rule from the same ruling: a placeholder holds a short prompt, never rules.

Rules-fidelity: the copy states the book's conditions for a secret, unchanged in
meaning; the ruling is cited in a comment beside the hint. No server validation
involved (the server doesn't check the conditions).

## How it was verified

- `make check-fast`: green (3637 Vitest tests, lint, hooks, tracker check).
- e2e `retinue_pieces` (all 11) against this worktree's own server (`:8187`, private
  database): green. The existing Escape test now also checks the placeholder, that
  both hint lines are visible, and that they stay once text is typed.
- 375px screenshots of the open editor, empty and with text, from the same server
  (in the PR).
- Not run: `make test-integration` (no Go or server change). No unit test: the editor
  is opened by local `$state` the server-side `render()` can't set, so the e2e
  assertion covers it. Didn't un-fix to watch the e2e fail; the old placeholder
  would fail the `placeholder` attribute check.

## Behaviour changes to look at before merging

Only the open secret editor on an asset card, for the owner of the asset. At 375px
the hint costs about three lines under the field.

## Open questions for the owner

None.

## Noticed, not fixed

- The ruling's text writes "player's" with a straight apostrophe; the brief asked
  for the typographic one, which the code uses.
- Other placeholders in the app may hold rules rather than a prompt; not audited.
