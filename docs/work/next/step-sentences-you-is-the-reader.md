---
title: "Step sentences on demanded plans: no \"your\" that isn't the reader's, facts as names"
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
  Read each of the ten plans' steps after the roll, whether or not the grep names the file. Apply principle
  10's test to each "you" and "your": one that says what the reader does stays; one that says something is the
  reader's becomes a fact with the name. A sentence doing both jobs is split. Put a name where no verb has to
  change with it. Keep the active voice: never turn a sentence passive to lose its "you" (principle 10,
  "Narrowed").
- **Every sentence saying who acts "in their place" goes**, with "As the Make Demands winner…": the who-line and
  the finished line say it.
- **Leave everything else.** Preparation forms, the Prologue, the Shake-Up and steps no demand can split keep
  their words until they are next edited.

**The typed prompts the old question listed**, so none is lost. The list is that question's cases, not every
text box: `rumors/AfterChoices.svelte`, `propaganda/CreateArtifact.svelte`, `festivity/HostChoosing.svelte`,
`festivity/HostPendingMar.svelte` and `liaise/SecretsWeKeep.svelte`'s "What happened when you met?" have prompts
too, and the rule applies to them the same way. Where this list says "stays", the "you" names the one doing,
which is true of a stand-in too. For any prompt not listed, choose the wording by the test and show it in the
PR's screenshots; the owner left wordings inside the rule to the coordinator.

- `seek/AskQuestion.svelte`: the label "Your question" becomes "Question for kit" (board `ST3-20`, ruled). The
  question is asked under the preparer's name, so "your" claimed it for the reader; it is not "ravi's question"
  either, the shape the owner found confusing in "Add ravi's rider". The pending line "{Your/The} question for
  kit, to answer or veto:" and "{Your/The} last question was vetoed by…" take their "The" form for every reader,
  for the same reason.
- `seek/DeclareTruth.svelte`: "The truth you declare" stays (ruled 2026-12-19: the reader declares it; "The
  truth" was turned down).
- `decree/Addendum.svelte`: "Add a rider to the final law's text.", with "Signed by ravi" beside the field
  (ruled; principle 10's worked case).
- `histories/PickMake.svelte`: "Summary (optional, you can expand in the chat)" and "The scene stays open for you
  to play out; the plan ends when you wrap it." Both stay: the stand-in is the one who expands, plays and wraps
  (principle 9, "Wrap the scene"). The line others read, "The scene stays open until sol wraps it"
  (`histories/MakeStep.svelte`), stays too: it is third person and already true for every reader.
- `liaise/SecretsWeKeep.svelte` and `liaise/ThingsWeShare.svelte`: "You hold ravi's side of this meeting — pick one
  of ravi's assets" becomes "Pick one of ravi's assets." (board `ST3-21`, ruled).
- `courtiers/Riposte.svelte`: one version, as in principle 10's worked case (ruled).

**Clandestinely Liaise's last phase is "the parting" in Things We Share's ends-note too** (RULINGS,
Clandestinely Liaise, 2026-12-19), in this item because it edits the same file. Today the `EndsNote` in
`liaise/ThingsWeShare.svelte` (lines 364 to 367) has two hand-written versions: "When you have both chosen,
When Will I See You Again? begins. It is the last step." and, for a stand-in, "When both sides have chosen, …".
It becomes one, for every reader: "When both sides have chosen, the parting begins. It is the last step."
`standInLines.test.ts` (near lines 1289 and 1293) asserts both old versions. The panel has no title of its own
for the phase (`planPanelsB.test.ts`, "Clandestinely Liaise phases"), the e2e helper's `'When will I see you
again?'` is only a lookup key, and the dev styleguide's sample is not a player's screen: leave all three.

**Files other items edit.** `next/resync-refetch-for-reaim-options-and-look-marks.md` adds one listener to
`liaise/ThingsWeShare.svelte`. `seek/shared.ts` also holds Seek Answers' last-step line; the stand-in targets
work has already rewritten the comment above `revealableAssets` there, so rebase if that line moved.

**A watcher's copy** still shows the actor's words. A fact's name in a copy reads as it does on the actor's
screen; whether it should read from the watcher's seat is `questions/copy-facts-from-the-watchers-seat.md`.

**Done when** each of those steps has one version of each sentence, true for the preparer with no demand, for a
stand-in, and for the preparer watching the stand-in; the two versions that existed are gone; and no sentence
was made passive to get there.
