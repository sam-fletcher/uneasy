# Open tensions

Things not yet settled, recorded so they don't get silently decided by
whoever touches the code next.

- **How much prep-time text to carry forward.** *Decided for the SP/SR
  pre-roll* (principle 2's worked case: pre-fill when the prompt asks for the
  same thing, blank when it asks for something new). Still open for every other
  plan that asks the player to restate a draft — Chronicle Histories' pre-roll
  is written from scratch today. *Decided for Seek Answers* (owner, 2026-12-13,
  at #473): its "restate your methods of research" field starts from the
  preparation note, by the same worked case, and "one thing you've learned" starts
  blank, since it asks for something new.
- **Whether every plan's pre-roll should look the same.** Spread Propaganda and
  Spread Rumors now share one component (`PreRollStep.svelte`) and one handler
  seam (`plan_preroll.go`). Seek Answers' pre-roll is the same kind of thing (pure
  narration, preparer casts) and adopts only the posting helper so far; its panel
  step is untouched, for the shared-component pass to fold in. Chronicle Histories'
  invokes artifacts and thereby sets the difficulty; Propose Decree's seats a
  council — unlike things that probably should *not* share a shape.
- **Principle 6 is not yet unambiguous.** Its second test ("is there a
  political reason to decline?") can be argued either way for many cases —
  the owner said so of Exchange Courtiers itself, which is only settled
  because test 1 (the option's name) gets there first. Each new "may" ruled
  under it should be added as a worked case until the pattern is clear
  enough to restate the test more sharply.
- **How to make an expressive option feel like it did something.** Spread
  Rumors' "relish in its glory" has no mechanical effect. Built 2026-10-28: an
  extravagant log line at `Important` severity (so it stands out from the
  `Default` bookkeeping around it), naming the gloater. The owner wasn't sure a
  line is enough; a mark on the Rumors-sheet card itself is the obvious next thing
  to try, and is not built.
- **Prep notes in the log don't look like drafts.** Principle 2 says prep text
  should never read as final to other players, but `plan.prepared` posts the notes
  to the log with no draft label. The launch audit kept that on purpose before this
  principle existed, and the two were never reconciled.
- **A narration beat on a plan's final step.** Where the fiction already has a
  natural close, the last step could carry a narration field, so the story supplies
  the punctuation (principle 3's third limit). It has to be judged plan by plan, so
  nothing is ruled.
