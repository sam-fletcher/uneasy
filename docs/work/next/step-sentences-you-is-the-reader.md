---
title: "Step sentences on demanded plans: instructions without \"you\", facts as names"
order: 122
after: next/demand-hand-buttons-and-card.md
---

Build from [design principle 10](../../design-principles/10-you-is-the-reader.md) and, in
[A demand on someone else's plan](../../decisions/screen-anatomy/a-demand-on-someone-elses-plan.md), the bullets
"No sentence in a step…" and "A fact's name…" and the paragraph on typed prompts; boards `ST3-20` to `ST3-22`
and `ST2-30` to `ST2-32` on the canvas it names (not `ST2-42`, whose "Add ravi's rider" lost). It waits for the
hand buttons only because both edit the same step components.

**Today.** A step's sentences say "you" for the chooser, the plan's owner and the receiver alike, so the steps a
stand-in can take carry a second hand-written version, or a wrong one: "You hold ravi's side of this meeting"
(`liaise/SecretsWeKeep.svelte`), "{Your/The} question for …" (`seek/AskQuestion.svelte`), "Add your rider to
the final law's text." (`decree/Addendum.svelte`), "As the Make Demands winner you decide…"
(`courtiers/Riposte.svelte`).

**What to build.**

- **A name that reads "you" or "your" to the player it names.** `shared/PlayerName.svelte` says today that
  "you" and "your" are plain words outside it; this adds a way to write a fact once ("one of <ravi's> assets")
  and have ravi read "one of your assets". "You" stays in the plain text colour, never the player's own
  ([Colour](../../decisions/screen-anatomy/colour.md)); the possessive is "your", not "you's".
  `shared/SlotText.svelte` already fills name slots in strings from `plans/buffets.ts`. Update
  `docs/style/inline-text.md`, whose table says "You" and "your" stay plain words.
- **Rewrite the sentences on the steps a demand can split**: the steps after the roll in each of the ten plans
  that can be demanded (Seek Answers, Propose Decree, Clandestinely Liaise, Spread Rumors, Host Festivity,
  Exchange Courtiers, Spread Propaganda, Chronicle Histories, Propose Duel and Make Introductions; the ten
  panels that mount `TargetPlanDemandOverlay`), and Clandestinely Liaise's meeting. The ten plans are the list; a grep is only a starting point, because a stand-in's branches are not spelled
  alike: `git grep -n -i "perform_steps\|deciderID\|standIn\|standingIn\|amChoiceActor\|actingForPreparerSeat\|resolutionActorID\|actorID\|amHost" -- frontend/src/lib/components/plans`.
  Read each of the ten plans' steps after the roll, whether or not the grep names the file. Each sentence becomes an instruction (a command, no "you", no owner), a fact (the name), or is
  already a record. A sentence doing two jobs is split. Put a name where no verb has to change with it.
- **Every sentence saying who acts "in their place" goes**, with "As the Make Demands winner…": the who-line and
  the finished line say it.
- **Leave everything else.** Preparation forms, the Prologue, the Shake-Up and steps no demand can split keep
  their words until they are next edited.

**The typed prompts the old question listed**, so none is lost. The list is that question's cases, not every
text box: `rumors/AfterChoices.svelte`, `propaganda/CreateArtifact.svelte`, `festivity/HostChoosing.svelte`,
`festivity/HostPendingMar.svelte` and `liaise/SecretsWeKeep.svelte`'s "What happened when you met?" have prompts
too, and the rule applies to them the same way. The wordings marked "proposed" are this
item's reading of principle 10, not ruled: show them in the PR's screenshots for the owner.

- `seek/AskQuestion.svelte`: the label "Your question" becomes "Question for kit" (board `ST3-20`, ruled). It
  is an instruction's label, with the target as its name; it is not "ravi's question", the shape the owner found
  confusing in "Add ravi's rider". The pending line "{Your/The} question for kit, to answer or veto:" and "{Your/The}
  last question was vetoed by…" keep their "The" form for every reader (proposed: that form exists today).
- `seek/DeclareTruth.svelte`: "The truth you declare" is a field's label. Proposed: "The truth".
- `decree/Addendum.svelte`: "Add a rider to the final law's text.", with "Signed by ravi" beside the field
  (ruled; principle 10's worked case).
- `histories/PickMake.svelte`: "Summary (optional, you can expand in the chat)" and "The scene stays open for you
  to play out; the plan ends when you wrap it." Proposed: "Summary (optional; it can be expanded in the chat)" and
  "The scene stays open to play out; the plan ends when it is wrapped." The line others read, "The scene stays
  open until sol wraps it" (`histories/MakeStep.svelte`), is a fact whose verb changes with the name; proposed: "…until wrapped by sol".
- `liaise/SecretsWeKeep.svelte` and `liaise/ThingsWeShare.svelte`: "You hold ravi's side of this meeting — pick one
  of ravi's assets" becomes "Pick one of ravi's assets." (board `ST3-21`, ruled).
- `courtiers/Riposte.svelte`: one version, as in principle 10's worked case (ruled).

**A watcher's copy** still shows the actor's words. A fact's name in a copy reads as it does on the actor's
screen; whether it should read from the watcher's seat is `questions/copy-facts-from-the-watchers-seat.md`.

**Done when** each of those steps has one version of each sentence, true for the preparer with no demand, for a
stand-in, and for the preparer watching the stand-in; and the two versions that existed are gone.
