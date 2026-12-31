---
title: "The twelve preparation forms: one set of rules for labels, hints, boxes, notes and difficulty"
order: 21
---

Ruled 2026-12-31: [Preparing a plan](../../decisions/screen-anatomy/preparing-a-plan.md), "One set of rules for the
twelve forms", which holds the rules. **The words below are a draft: draw all twelve forms with them and settle them with the owner
before the PR is ready**, then record the final ones there. Boards:
[all twelve, built beside proposed](https://claude.ai/artifact/L1DByBwiNYge6iGgamiLQ4#page-p1) (rows 6 to 8, drawn before the labels turned gold),
[gold labels on Propose Duel](https://claude.ai/artifact/L1DByBwiNYge6iGgamiLQ4#artboard-PP3-01-duel-gold),
[and on Clandestinely Liaise](https://claude.ai/artifact/L1DByBwiNYge6iGgamiLQ4#artboard-PP3-11-liaise-gold).
Can run beside `plan-list-holds-still`, which owns `PlanPanel.svelte`; this one owns `DifficultyList.svelte`.

**For the owner, in one go.** Everything still open, for both builds. Show it on all twelve drawn forms:
1. The words in the table and the labels below it.
2. The Make Demands targets with no rank behind their difficulty ("Make Demands", below).
3. Spread Rumors showing a watcher the ordinary empty box ("Spread Rumors, a watcher", below).
4. The plan a watcher keeps open showing a blank form (`plan-list-holds-still` builds it so).
5. Make War's Involves line in "About this plan".

Build the recommendation for each as the draft. **The PR stays a draft until the owner has answered this list.**

**Files.** This item owns `plans/*/PrepForm.svelte`, `DuelTermsFields.svelte`, `DifficultyList.svelte`,
`shared/DifficultyPiece.svelte`, `lib/plans/difficulty.ts`, `planSummaries.ts`, the "Sub-headings and labels" paragraph of
`docs/style/components/play-steps.md` and, in `planPanel.css`, only rules scoped to `.plan-form-fieldset`. `plan-list-holds-still` owns `PlanPanel.svelte`,
`holdInPlace.ts` and the `.track-line` and `.column-word` rules.

**The draft words.** The first table the owner approved, changed only where a word was unclear, off the game's terms, or
different from the same choice on another form, or where a hint could start the player off (marked •). A hint offers ideas
unless the plan's own line, just above the form, already gives them: Seek Answers (contacts, old books, an expert),
Clandestinely Liaise (a shared meal, under a bridge), Spread Propaganda (pamphlet, sermon, town crier) and Host Festivity
(a feast, a ball, a hunt) do, so their hints are the question alone. The other eight lines give none for what the box asks.

| Plan | Label over the box | Hint |
|---|---|---|
| Make Demands | Reason | • Why are you getting involved? To help, to hinder, to profit? |
| Propose Decree | Decree | • What law are you drafting? A tax, a ban, a holiday? |
| Exchange Courtiers | Approach | • How will you bring them into your retinue? Flattery, favors, a threat? |
| Make War | Casus belli | • Why are you going to war? An insult, a debt, a border? |
| Make Introductions | Their role | • What role will they fill? A rival, a physician, a distant cousin? |
| Seek Answers | Research | What are you learning, and how? |
| Chronicle Histories | Area of study | • What problem are you looking to the past to solve? A feud, a curse, a lost claim? |
| Clandestinely Liaise | The meeting | • Where will they meet, and what will they do there? |
| Spread Propaganda | Message and methods | What are you spreading, and how? |
| Spread Rumors | Rumor | • What are people starting to say? A scandal, a curse, a forgery? |
| Propose Duel | Location | • Where will the duel take place? A courtyard at dawn, the council chamber? |
| Host Festivity | The event | What are you hosting? |

Labels over anything else: "Target plan"; "Target player" and "Target peer" (Exchange Courtiers); • "Target player" and
"Target asset" (Spread Rumors, for "Asset owner" and "Asset the rumor is about"); "Opponents, one or more" (Make War);
"Opponent" and "Duel of" (Propose Duel); "Number of peers"; "Partner", "Your peer" and "bob's peer" (Clandestinely
Liaise); • "Held by" (Spread Rumors, for "Hide the rumor under").

**Every form** (`plans/*/PrepForm.svelte`, `plans/planPanel.css`)
- Labels in the gold sub-heading look, 16px between fields. `.plan-form` and `.form-label` are used by many resolution
  steps too, so scope this to `.plan-form-fieldset`: those steps keep the grey label.
- `docs/style/components/play-steps.md`, "Sub-headings and labels", says a field's prompt is a 14px grey label and a
  sub-heading is 12px. Write both exceptions there: preparation forms' gold labels, and the plan list's 16px track names
  (`plan-list-holds-still` leaves that paragraph to this item).
- Every text box `rows={3}`; no player or asset picked at the start. Fields that follow from a pick appear once it is made.
  A form's own defaults stay: 1 peer (Make Introductions) and "Arms" (Propose Duel). A blank form shows them too, and that is fine.
- The error lines use the new names: "Pick an opponent.", not "Pick a challenger."

**Plan by plan**
- **Make Demands:** the target plans use `DifficultyList.svelte`: a row shows its rank chip and "Diff. X", and the chosen
  one opens to the difficulty piece ([board](https://claude.ai/artifact/L1DByBwiNYge6iGgamiLQ4#artboard-PP1-60-make-demands)).
  - The way in is `planDifficulty` in `lib/plans/difficulty.ts` (`demandFormula` is private). It takes a `Plan`, so pass
    a stand-in demand with the target, the preparer and the plan type.
  - The list needs two additions: an optional second line under the title ("Row 8"), and `readerID` passed on to
    `DifficultyPiece`, so that the preparer's own line about the gap says "you".
  - **Targets with no rank behind their difficulty: a question for the owner.** `PP4-01` drew them as a bare "Diff. 3" and
    "Diff. 1", and the owner asked where the 3 came from. A demand's difficulty is the target plan's own, plus the places
    by which its preparer outranks the demander in Power, kept to 1 to 6. For these two targets:
    - Make Introductions' own is 2, plus 1 for each new peer: 3 for one peer. Opened, the piece already says why
      ("+1 from peers introduced").
    - Clandestinely Liaise has no roll, so only the gap counts. Opened, the piece explains a gap ("+2: dan outranks
      you"). With no gap the difficulty is 1, the lowest there is, and nothing says why.
    - Recommended: closed, no number, as the list does today for a row with no rank; opened, the piece. For a liaison with
      no gap, a few words under the 1, such as "This plan has no roll of its own". Never a number without its reason.
- **Make Introductions:** the DIFFICULTY row alone replaces "Difficulty will be 3."
  ([board](https://claude.ai/artifact/L1DByBwiNYge6iGgamiLQ4#artboard-PP1-70-make-introductions)).
- **Make War:** the note goes. "About this plan" already gives the delay ("1 to 6 rows, set by vote"), so leave that line
  alone. Draft for Involves: "Any number of opponents and allies; others can join later" (in the delay vote, or when a
  row's cost of battle is paid).
- **Clandestinely Liaise:** "Talk it over with them in chat first." under "Partner"; the partner's peer appears once a
  partner is picked. The other notes go.
- **Spread Rumors:** the same hint whether or not the rumor is kept secret. Under the box, only when it isn't: "You can
  leave this blank until the roll." Under "Keep it secret for now": "One of your assets holds it as a secret until you
  spread it." With no asset to pick: "You have no intact asset to hold it."
- **Spread Rumors, a watcher:** draft, for the owner to confirm: the ordinary empty box, in place of "alice is preparing
  the rumor." and "Kept secret for now. Only alice can read it." It follows from no sentences for watchers alone. The form
  drops the comment beside those lines too, which argues the other way (an empty box reads as a rumor not yet written).
  - Once confirmed, amend both rulings in [Spread Rumors](../../rulings/plans/spread-rumors.md): the 2026-11-16 bullet, which
    says there is a line, and the 2026-12-02 one, which has its exact words.
  - The rumor's text must still never reach a watcher.
  - **This PR merges before `plan-list-holds-still`'s.** That one draws a watcher's own plan with no draft, where the old
    line would say alice is preparing a rumor when she is on another plan.
- **Propose Duel:** the duel type and location fields (`DuelTermsFields.svelte`) are also a festivity challenge's, in
  `HostChoosing` and `SocializingTurn`: check all three.

**Tests and copies of the old words.** `git grep` every old label, hint, note and error line across `frontend/` before calling
it done. CI runs no e2e on a PR, so a missed one breaks the nightly run. Known so far:
- Hints: Make War's in `make_war`, `delay_reveal_follow_turn`, `draft_reconnect` and `step_handoff`; Exchange Courtiers' in
  `exchange_courtiers` (with the pre-picked player), `prep_copy` and `saved_text`; Chronicle Histories' in `chronicle_histories`.
- Labels: "Event type" in `lost_answer_forms`; "Hide the rumor under" in `checkbox`.
- The watcher's line: `spread_rumors_open_blank` and `spread_rumors_secret_draft`.
- Unit: `prepCopy.test.ts` and `prepMirror.test.ts` ("meeting peer", "Challenger", and Make Demands' option cards, lines 219-250).
- `routes/dev/styleguide/+page.svelte`, around line 964, repeats the old Spread Rumors sentence.

**A watcher sees** the same form, faded, with the focus player's picks. With nothing picked for the focus player, it opens
with no player marked.

**Verify** all twelve at 375px as the focus player and a watcher, with no hint cut off, plus a resolution step that
uses `.form-label` to show it hasn't changed.
