# Notifications blocked: a warning notice over a plain list

Tracker item `push-blocked-notice` (deleted in this PR).

## What changed and why

- `shared/PushBlockedHelp.svelte` no longer draws the 2px orange rule down the
  left of its steps. The rule was neither a notice nor a list.
- Its first line is now a warning `Notice` (the warning mark and orange text),
  the same drawing as the retinue's "No device set up for reminders". The steps
  follow as the same plain ordered list, in main text colour. This is the design
  ruling of 2026-11-30 for notice marks (the private decisions file, "Screen
  anatomy").
- The first line is a new `lead` prop. Each caller passes its own sentence, so
  the wording is unchanged. Before, each caller drew its lead-in as a muted
  paragraph, and the component had no text of its own to put in a notice. The
  profile's `.push-blocked-row` wrapper and the lobby's `role="status"` wrapper
  stay where they were. Neither caller passed styling that relied on the rule.
- The component's old comment about the rule being "kept as it was" is gone,
  along with the reference to a question file that already isn't on `main`.

## How it was verified

- **Unit (`PushBlockedHelp.test.ts`, 3 tests):** the lead-in is a warning
  notice; the steps follow it as an `<ol>`; the component's stylesheet declares
  no `border-left`. Run before the change, the three tests failed (the notice
  was missing and the `border-left` rule was there). After the change, all
  three pass.
- **`make check-fast`:** passed (exit 0) from this worktree: Go unit tests,
  svelte-check (0 errors), 2892 Vitest tests, the hook tests and the tracker check.
- **Screenshots at 375px**, from this worktree's own server, with
  `Notification.permission` faked to `'denied'` by an init script. Before and
  after for the profile's push row and the open lobby "Turn on notifications"
  row, both on a server built from the base commit and then from this branch.
  Both builds ran on the same private database. The after shots show exactly
  one warning notice in each place.
- **e2e, against this worktree's server** (`E2E_BASE_URL=http://localhost:8196`,
  database `uneasy_claude_push_blocked_notice_2154a0`), all 14 tests passed:
  `profile_tables` (8), `lobby_invite` (1), `start_prologue` (1), and
  `connection_notice` (5). `connection_notice` is in the run because it is the
  other spec whose name mentions "blocked", and it uses the notice components.
  It is about sockets, not push.
- **Not run:** `make_demands` and `make_war` also contain the word "blocked", but
  it is about plan rules, not this component. `make test-integration` was not
  run: the change touches no Go code.
- **Throwaway screenshot spec:** written to take the shots, run against both
  builds, and deleted before the commit. It is not in this PR.

## Behaviour changes to look at before merging

- The lead-in sentence on the profile and the lobby is now orange text with a
  warning mark, not muted grey. It is still small text. The steps are unchanged
  except for the removed left rule.
- The rule's removal changes the spacing: the component's own padding is gone,
  and the list now sits under the notice with `--space-2` above it.

## Open questions for the owner

None.

## Noticed, not fixed

- `docs/work/tracker.py` lists `push-blocked-rule.md` in its frozen
  legacy-questions list, and `docs/work/notes/coord-question-pass.md` and
  `redesign-pages-and-help-1893c6.md` mention it. The file itself is already
  gone from `main`, so the list is the only stale reference. Not touched here,
  because the list is meant to stay frozen.
- `docs/STYLE_GUIDE.md` and `/dev/styleguide` have no sample of the old look
  (they have no mention of the blocked help). Nothing to update there.
