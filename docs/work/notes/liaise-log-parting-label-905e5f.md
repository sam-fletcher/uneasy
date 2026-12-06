# Liaise advance log: name the last phase "the parting"

## What changed and why

- `liaisePhaseLabel` (`handler/plan_clandestinely_liaise_phases.go`) returns
  `"the parting"` for the last phase instead of `"When Will I See You Again"`. The owner
  ruled on 2026-12-05 that the log names the phase as its step heading does, since the
  heading was ruled "the parting" on 2026-12-03. It stays lowercase because it lands
  mid-sentence in the stand-in advance line. The other two labels are unchanged.
- The function's comment no longer says all labels are the rulebook's own words: the
  first two are, and the last follows the step heading.
- New `handler/plan_clandestinely_liaise_phases_test.go` pins all three labels. No test
  covered `liaisePhaseLabel` before.
- The item file `docs/work/next/liaise-log-parting-label.md` is deleted.
- Question filed: `docs/work/questions/liaise-parting-in-screen-title-and-ends-note.md`
  (the in-screen section title and Things We Share's ends-note, which the ruling leaves open).

## How it was verified

- The new test was run against the old string first and failed:
  `expected: "the parting"`, `actual: "When Will I See You Again"`. After the fix it passes.
- Log line, before and after, from the format string at `:66-69` (the names are
  placeholders): before, "Alice, the Make Demands winner, moved Bob's liaison on to When
  Will I See You Again."; after, "Alice, the Make Demands winner, moved Bob's liaison on to
  the parting."
- `make check-fast` passes in this worktree (exit 0).
- `make test-integration` passes in this worktree, on a private database
  (`uneasy_claude_liaise_log_parting_label_905e5f`, now dropped).
- **Not run:** e2e and any browser check. Nothing in the frontend changed, and no e2e spec or
  Go test asserts the log text (searched). The change is text only, so there is no 375px
  look to do.

## Behaviour changes to look at before merging

- A stand-in advance of the last Liaise phase now writes "... moved X's liaison on to the
  parting." Log rows already posted keep their old text. Nothing else changes.

## Open questions for the owner

- Should the in-screen section title "When will I see you again?" and Things We Share's
  ends-note ("When Will I See You Again? begins") also say "the parting"? Filed as
  `docs/work/questions/liaise-parting-in-screen-title-and-ends-note.md`. They are out of
  scope here: the ruling leaves them open, and the title is asserted by
  `frontend/src/lib/components/plans/planPanelsB.test.ts:379` and the Liaise e2e spec.

## Noticed, not fixed

- `handler/plan_clandestinely_liaise_phases.go:517` (a comment on `clShareChoiceResult`)
  says the phase is "When will I see you again?". It describes the phase, not the log
  line, so it was left alone.
