# 3. A gate must buy more than it costs

The generalisation of 1 and 2, and the thing to reach for when a new
interactive step is proposed.

**The cost of a gate is a stall.** Someone has to notice it's their turn,
come back, and act, and everyone else waits. In an async game that cost is
real and it compounds — several small gates in one plan's resolution can
mean the plan takes a week.

**What a gate can buy:**

- a decision that is genuinely the player's (not one the server can derive)
- information another player's decision depends on (principle 1)
- fiction that would be wrong if committed earlier (principle 2)
- a consent point — something that shouldn't happen *to* a player without
  their say-so

**What a gate must not be bought with:** symmetry with another plan,
faithfulness to the tabletop staging for its own sake, or an acknowledgement
of something already decided. Where the outcome is fully fixed and the actor
would only be clicking to agree, resolve it automatically — this is exactly
why `AutoCompleter` and `AutoApplyChoiceOnRoll` exist in the plan contract,
and Propose Decree's auto-applied roll and Exchange Courtiers' auto-complete
are the precedents.

**The test.** For any step: *name the decision*. If you can't, it isn't a
step.

**Three limits on removing a gate (owner: the first two 2026-10-30, during the
gate-removal pass; the third 2026-11-03).** Having no decision to name is necessary but not sufficient. A step that
fails the test above may still have to stay:

1. **A plan with an embedded scene stays open until the players have finished
   playing it out.** "Wrap the scene after making the final choice" (Chronicle
   Histories, p.54) doesn't mean the scene ends on the last choice; it means the
   players steer towards a satisfying close in the chat. So the last owed *action*
   must not end the plan. A closing action the players take does. The plans that
   open a plan-scene are Host Festivity, Propose Decree, Chronicle Histories and
   Clandestinely Liaise.
2. **Never give the impression that agency was taken; show the options that can't
   be chosen.** Where a menu exists and the dice or earlier picks narrow it to one
   legal option, the player still sees and takes the pick, with the unavailable
   options visible and the reason ("needs −2"). Players learn what is possible for
   next time. Applying a step automatically is reserved for steps with **no
   theoretical choice at all**, such as a one-item picker the app itself invented.

   **The purpose is understanding, not maximum choice.** Players must always be
   able to tell why something happened, so they never feel like the victim of
   something arbitrary, or think the app bugged out or skipped a choice that was
   theirs. Blocking a choice is fine when the reason is on screen.

3. **A removed gate's punctuation needs a replacement.** A click does two jobs: it
   records a decision, and it is the beat that tells the table this part is over.
   Removing the click loses the beat too, unless something else does that work, and
   extra button presses are not the replacement. **The returning-player test:** a
   player who was away can tell that this part ended, why, and whose move it is now;
   the player who triggered it knew it was the last step and could finish what they
   were doing.

   The surprise comes in four kinds that want different fixes (owner, 2026-10-30):
   *unforeseen* (the actor didn't know it was the last submit), *unexplained* (nothing
   says what finished or who's next), *unmarked* (a natural beat was skipped) and
   *preempted* (the view swapped while someone was reading or typing). Bystanders feel
   a change of who's being waited on; the actor feels a loss of control. The menu, none
   of it another button: say beforehand that it's the last step; name the change after
   it; let the result stand for a beat; put the beat where the fiction has one; keep the
   Waiting On bar honest through the seam.

**The amended test.** A gate may be removed only if it names no decision, hides no
menu, doesn't close a scene the players are still in, and passes the
returning-player test.

**Worked cases (2026-10-30).**

- *Kept for the scene.* Host Festivity's "End the event": the host's call that the
  party is over is the decision. Propose Decree's "Enact the law" on a mar: it is
  the closing beat. Chronicle Histories' button, relabelled "Wrap the scene".
- *Kept for agency.* Exchange Courtiers' margin-0 make and margin-1 mar keep their
  picker, with the higher options greyed. Make Introductions' last forced mar
  outcome stays a visible pick. Make Demands' last draft card stays the second
  drafter's to take.
- *Removed, no theoretical choice.* Make Introductions' make ("peers arrive") and
  mar ("Begin resolving"), and Spread Propaganda's make ("create the artifact").
- *The exception that isn't one.* Clandestinely Liaise needs no closing action,
  though it auto-resolves after its fourth step: its scene ends before the "When
  will I see you again?" phase, so the plan legitimately outlives its scene. The
  app may not be built for an embedded scene that ends before its plan; that was
  left alone.

**Worked cases (2026-11-03).**

- *Propose Decree's make stays self-resolving after the law is enacted.* Enact-law
  is a real closing act that names the resource, so it meets the scene limit. Decree
  is the one scene plan that ends on an action rather than a wrap.
- *Replacing the punctuation (ruled, built 2026-11-05).* The post that ends a plan says
  what comes next and who acts, and names anything the plan caused, such as a lost
  main character. Every submit that ends a plan or sub-flow says so first, in a line
  under the button: a sentence, not a tap.
- *Severity is part of the punctuation (ruled, built 2026-11-05).* Make Demands draft
  picks and Host Festivity's "earns a make" rise from Minor to Default: the book
  treats the back-and-forth draft as the exciting part (p.67), and the host's later
  spoil would otherwise appear from nowhere. A break of another player's asset logs
  at Important, which colours its line deep gold for every player; Chronicle
  Histories is the case that raised it. *Amended 2026-12-02:* this sentence used
  to promise the owner an important-unread marker. Since round 14's marks there is
  none, and none is wanted: chat has the blue dot, and Important is a colour. A
  break the owner's own choice caused stays at Default (Host Festivity's unclaimed
  disagreement peer).
