---
title: "Seek Answers sticks when the roll's result is 0"
order: 70
---

**Read from the code, not yet run.** Reproduce it first. When every one of the roller's dice is cancelled the result
is 0, which is always a mar. Seek Answers chooses as many options as the result, so there is nothing to choose, and
the plan can't move on:

- `frontend/src/lib/components/plans/seek/PickOptions.svelte` disables "Apply choices" at zero picks (`drafts.total
  === 0`), and `onApplyChoices` returns early too.
- The resources a mar must break are counted when the choice is applied (`saHandler.ApplyChoice`), and that step opens
  only after it.

The player it waits on has no button that works, so the game stops there. No other plan has a choice sized by the
result on a mar.

**The fix:** the server records the empty choice as the dice land, the way it already does where a roll leaves one
legal pick: give `saHandler` a `ForcedChoice` (`applyForcedChoice`, `handler/plan_resolution.go`;
`plan_make_introductions.go` has one with no picks) that answers no options, forced, when the result is 0. The
breaking step then opens by itself, or the plan closes if no resource can be broken. That matches the book, where such
a mar owes only the flaws. A plan already stuck when this ships has had its dice land, so it needs a way out too: let
the picker apply zero picks when the result is 0.

**Done when** integration tests cover a result of 0 with resources to break and with none, and with a Make Demands
stand-in; a plan stuck from before can move on; and the screen after the roll is right for the chooser and a watcher
at 375px. [roll-sheet](roll-sheet.md) needs this first: its line after such a roll says the breaking comes next.
