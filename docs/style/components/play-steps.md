# Play steps

The Play pane reads as the steps of whatever is happening, in order. Finished
steps are one line each; only the open step is expanded, and it starts with a
heading that states the current ask. Nobody presses a plan as a whole, so it has
no box and no tint: it is a run of lines, a heading and some space. The pieces,
all on `/dev/styleguide` under "Play steps":

| piece | what it is |
|---|---|
| `shared/StepHeading.svelte` | the open step's heading, in two lines: the **step alone**, capitalised, in deep gold at heading size, under a **who-line** at 14px. The one place the ask is stated in words |
| `lib/table/stepHeading.ts` | the wording, pure and tested. It reads the same derivation as the clocks on the player row (`lib/table/waitingOn.ts`), so the two can't disagree |
| `plans/shared/SetPiece.svelte`, `plans/shared/QuotedText.svelte` | the two centred pieces of an open step: the set piece (two named pieces face to face) and the player-written text the step is about. Both are described below |
| `lib/plans/stepLabel.ts`, `lib/plans/stepLabels/*` | what each plan calls the step it is on: one pure function per plan, registered in `plans/registry.ts` and read by `waitingOn.ts` through the row state's `plan_id`. The server knows only that a plan is resolving; the plan's own data says which step. A plan that can't tell says "the next step" |
| `plans/shared/FinishedStep.svelte` | a step that is over, **always as one line** with its mark; it never wraps. A line that does not fit is cut with an ellipsis and opens on tap, in place, to the whole text (the row stops cutting and wraps; then its `detail` opens beneath, if any); one that fits and has nothing more to say presses nothing. One whose words hold a line break (`breaks`, the preparer's note) counts as cut however short, since one line runs the break together. A pressable line is a disclosure row: the caret flips and the closing line moves under what opened. Whether it is cut is measured where it renders, so a line can be a button on a phone and plain on a desktop |
| `plans/shared/DieTile.svelte` | one die: a 44px game piece whose edge is its owner's colour. The die mark before it is rolled, its face after; cancelled and repeated dice are dashed, never faded. With `status` (the duel's bouts only) it is the 32px tile whose edge is its state, and `call` puts a `CallArrow` in place of the face |
| `plans/SimultaneousRevealInput.svelte`, `plans/RevealedFaces.svelte` | a die-face reveal (Liaise's delay and parting, Make War's delay). The picker's faces are `Chip`s in the SHAPE of a die tile (`--size-tap` square, `--radius-piece`, the numeral at body size, weight 600), not a `DieTile` inside a chip: that is wider than the tile, and six no longer fit one row at 375px. They carry no player colour (a choice is no one's die yet). Revealing no die is not a face: the parting adds a separate "Part ways" text chip under the dice (0 on the wire). Once revealed, each face is a real `DieTile` edged in its player's colour, and a part-ways is the words "parted ways" with no tile. No pips anywhere but `DieMark` |
| `shared/CallArrow.svelte` | the up or down arrow of a bout's call, drawn as SVG: on the opener's die, before its word, and in the sentence "hal calls ↑ higher with …" |
| `plans/shared/stepFrame.ts` | the context `PlanPanel` gives the plan's card, so the roll slots in between the finished steps and the open one |
| `plans/shared/CompleteButton.svelte` | **the** press that completes a plan (the preparer's Complete, or a Chronicle Histories actor's `Wrap the scene`): one busy flag (the label reads `…` while the call is out), and a failure lands in the panel's error line. Takes `label` and `disabled`; nothing else copies the busy-and-error wrapper |
| `plans/shared/headingSlot.ts` | who draws the heading. The page draws it at the top by default, so no state is left without one; a card, the preparation step or an open roll **claims** it while it draws it in its own open step |
| `roll/RollSheet.svelte`, `roll/RollSheetCard.svelte`, `roll/RollDice.svelte` | the roll's sheet: a resolved plan roll's dice fall over Play, once for each player ([The roll's sheet](../../decisions/screen-anatomy/the-rolls-sheet.md)). `lib/roll/rollSheet.svelte.ts` decides which roll it holds and when it shows |
| `lib/roll/rollDraft.svelte.ts` | the side and the dice a player has picked on the open roll but not sent, keyed by roll, so they survive the roll moving between the page and a plan's card |
| `plans/ResolvingCard.svelte` | the plan's frame. All twelve panels wrap their body in it |

**Play is covered while a roll's dice haven't fallen**: the column is `inert` and not painted
(`.phase-column.covered`), so neither a look nor a screen reader gets the result before the dice.
It is covered only while something is really in front of it (the roll's sheet, or another sheet
over Play) or Play is away, so a sheet that never opens or crashes leaves Play as it was. Someone
typing on Play keeps the page as it is, and the sheet waits for them to leave the field. A new way
a result can reach the page has to go through the roll setter of the table page's socket context (`wsContext.svelte.ts`), which is
where a roll is held.

**The order is decided once**, in `ResolvingCard`: who prepared the plan, what
they wrote, the roll (open it is the open step and carries the heading; resolved
it is one finished line that opens to show the dice), then the heading, then the
panel's own body. A panel never draws its own heading, box or "Resolving" badge.

**The step heading is two lines.** The line above is the **who-line**, at 14px: **"Your move"**
in bright gold when the game waits on you (the nudge, so it takes the colour that means you;
the heading itself stays deep gold), or faint **"Waiting on"** followed by each owed player's
shape and name in their colour. At most two names, then "and others". When you are one of
several owed it names one other, then "and others": **"Your move · also ◆ alice and others"**.
**When the player a step waits on is acting under a Make Demands draw** (a stand-in doing the
preparer's steps, or the Make Demands winner who still owes the demand's target or leverage choice), a red
hand and **"demanded from ravi"** ("demanded from you" on the preparer's own screen) follow
that name, on "Your move" and "Waiting on" alike: **"Waiting on sol ☞ demanded from ravi, kit and
others"**. The server says who (`demanded_player_ids` on the row state; the client only draws
it), and the hand, the two words and the name are one nowrap piece (`.who-demanded`), so a line
that doesn't fit wraps with all of it on the second line. The hand is a button that opens the demand's card
(`shared/DemandHandButton`, `variant="inline"`; the heading carries `demand: { planID, demander }` from
`WaitingOnState.demand`): its tap box is a `::after` 44 wide and 24 tall from the glyph's left edge and top, so
it never reaches up into the finished line above or off the screen at a wrapped line's start. With the button
inside it the `<h2>` is named by its words alone (`headingName`), and a line turning over is `inert`. On an open roll the Make Demands winner who still
owes the choice is named first.
Under it, the heading is the step label alone: **"Aid or interfere"**. It reads aloud as
"Waiting on alice and bob. The plan’s delay." The rulings, with what lost: [Inside a
step](../../decisions/screen-anatomy/inside-a-step.md) and [Tighter names and the title bar's
edge](../../decisions/screen-anatomy/tighter-names-and-the-title-bars-edge.md).

**A step's label** (`stepLabel` in `waitingOn.ts`; a plan's own steps come from its function in
`lib/plans/stepLabels/`) is a lower-case phrase that names the step; the heading capitalises
it. It never has to finish a sentence, so it can say anything a step could be called, but it
still never speaks to the reader ("what have you learned?" fails for a watcher, since every
viewer reads the same words), and never names the plan: the title bar (while the plan is
being played) and the first finished line already do. When several things are owed at once and no one of them is the step, it
names what they share ("carry out the picks").

**Say it once.** The who-line says who the game is waiting on and the heading says what for,
and the roll is a step with its own heading, so a panel prints no "otto is resolving…", "Dice
roll in progress…" or "Waiting for otto to …" under it, and a sub-step's title that is the
heading's own words ("Enact the law", "Things We Share") is left out. A line that says more
than the heading does (it names the asset: "Asking sol to give up Dame Orr") stays. A role is
said once, beside the name ("alice · signatory"); a picker's label names what it lists and
never repeats the sentence above it. `plans/headingSaysIt.test.ts` holds the first two.

**Sub-headings and labels.** A sub-heading names one part of the step: **12px, uppercase,
letter-spaced, deep gold** (`.choices-header`). It is named once, with no colon, question mark,
count or separator ("The decree", not "Proposed decree being debated:"); a count is a plain
sentence under it ("2 remaining."). **There are two exceptions.** The Public Record's "Treaties" and "Truths" (`LawsRumors.svelte`) title a list, not a part of a step, and the owner asked for their totals beside them like the tab's own headings ("Truths 2"), so each carries a plain number in a span outside the sub-heading (public-record-lists). An open asset card's "Marginalia 1/4" (`AssetCardSelectable.svelte`) carries its count too, because it says marginalia are limited ([Concepts, where they're met](../../decisions/screen-anatomy/concepts-where-theyre-met.md)). The sentences under it stay at body size, because
players read them to act. A **field's prompt is a label, not a heading**: 14px, secondary
(`.picker-label`, or the label `FormField` and `CardPicker` print, with no colon added). Sub-steps
are separated by space and these labels, never by a rule. `plans/subHeadings.test.ts` fails a
sub-heading written the old way.
**Two exceptions to those sizes** (2026-12-31, [Preparing a plan](../../decisions/screen-anatomy/preparing-a-plan.md)):
on a preparation form each field is a part of the form, so its label is drawn as the gold
sub-heading, 16px from the field above (`.plan-form-fieldset .form-label-text`); and the plan
list's track names are 16px, because they
divide a long list and don't name a part of a step.

**A set piece** stages the moment the game brings two named pieces face to face: Clandestinely
Liaise's meeting and Propose Duel's pairing (`plans/shared/SetPiece.svelte`). It is centred: the
scene in quotes at body size, each player's name in their colour, the peers in italic deep gold at
18px (`<AssetName setPiece>`), the connector ("meets", "faces") a small faint uppercase label,
and 24px around it. It bends three of a step's rules on purpose (centring, deep gold and the
18px size), so keep it rare ([Inside a step](../../decisions/screen-anatomy/inside-a-step.md), "A set piece"). It
carries no difficulty line: the difficulty piece shows that. This is one form of set piece. A war's
two sides are another (`plans/war/WarOpening.svelte`), "a mildly artistic way to display
information" (owner, 2027-01-01): on every war step, above the casus belli, a column of names
either side of war's barbute over a small "against", each name at body size with its shape, and
"surrendered" in faint text under a name ([The war's screens](../../decisions/screen-anatomy/the-wars-screens.md)).
Make Introductions' newcomer was considered and dropped (owner, 2026-12-24).

**A pairing shows in its own step only.** Later steps carry what it settled as plain text in the
finished line of the step that settled it, drawn by `ResolvingCard` (its `finished` snippet): Propose
Duel's bouts and final roll show "Stakes set: alice's *Ser Ott* faces bob's *Dame Orr*" among the
finished lines (names through `<PlayerName>` and `<AssetName>`, no set-piece styling).

**Player-written text the step is about is centred** (`plans/shared/QuotedText.svelte`): the
decree in debate, the rumor, the law being written, and Make War's casus belli ("alice's casus belli", which is never a finished line: [Finished lines that run long](../../decisions/screen-anatomy/finished-lines-that-run-long.md)). A small deep-gold label names it and the
player, whose name is in their colour ("alice proposes", "The rumor"); under it the words are
16px main text in their own quotation marks, at most 320px wide. A finished step keeps it to one
line; text being typed stays left-aligned in its field.

**Finished lines sit above the open step's heading, never under it** ([Finished lines that run long](../../decisions/screen-anatomy/finished-lines-that-run-long.md)).
What an open step is about goes in a quote (above); what it has settled goes in a finished line before
the heading. So Make Demands'
draft draws no line per pick: its cards say what is taken, and "N of 4 picked" keeps the count.

**A demand against the plan is one finished line** (`demand/DemandLine`, drawn by `ResolvingCard` between the
preparation line and the roll's), marked with the demand's red hand: "sol's demand: sol makes
ravi's choices". It is a record, so third person on every screen. Open, it lists the four draws
and who holds each ("N/A" for one that does nothing on this plan). No step repeats it in prose;
the two forms the demand adds (the target and the leverage) are steps and open with their own
step label as a sub-heading.

**A red hand beside what the keeper now receives** (`demand/DemandHand`, `DemandHandBeside`). Where a pick or
step would give the preparer an asset and a "keep assets" winner is not the preparer, a 44×44 red hand button
sits beside the pick's own control (never inside it), named "About sol's demand", and opens the same card as
the who-line's. The box is centred on its row and hangs out of a short one, so the row is no taller for it;
among wrapped chips the pick and its hand take a line of their own. The step's words are unchanged, except a duel's claim where they would name the wrong receiver
(`duel/RollPhase`); with no hand the row has no wrapper at all. "The preparer" is the demanded plan's: a festival
duel finds that demand through `keptDemand` (`plans/shared.ts`), and a delayed newcomer's arrival, which is no
plan's step (`LateArrivalStep`), is handed the introduction with `secondPlace`. Which picks are
those is one table, `demand/assetGains.ts` (checked against each plan's list of picks where it has one, and a
hand can be given only to a `gives: true` key); a gain that comes from the step and not from one option gets one hand on the
step's own sub-heading line. The finished line's own hand stays part of its open/shut control: opening it
already shows the same four rows, and a button inside a button is not reachable.

**What was fixed at preparation is in the preparation line**, drawn by `ResolvingCard` with its
`against` snippet: "bob prepared Make Demands against alice's Seek Answers (row 5)". It is a
finished line like the rest (one line, no wrap): at 375px it is cut with an ellipsis and opens on
tap to the whole of it. The open step carries no "Targeting:" or "vs" lead line of its own, and
still says everything a player needs to act.

**A finished step is always one line** (the `FinishedStep` row above). The cut is measured on the
device (`lineFit.ts`, the text's `scrollWidth` against its `clientWidth` as one line, re-checked on
resize), not guessed from the length of the words; a line break is the one other thing that cuts. If the window grows until an open line fits, it
closes and becomes plain, and focus it held moves to the line's own step. A caller therefore never
passes a `detail` that only repeats its line: a long note is one line that opens to itself, and a
`detail` is for more than the line says (the dice of a roll, the sentence a tie adds).
`tests/e2e/finished_lines.spec.ts` holds the rule. The rulings, with their reasons and what lost:
[Finished lines that run long](../../decisions/screen-anatomy/finished-lines-that-run-long.md) and,
for the preparation line and finished lines carrying what was settled, [Inside a
step](../../decisions/screen-anatomy/inside-a-step.md).

**A pending roll** splits its dice into **For** and **Against** (labelled only when
there is an Against), and a choice in it (aid or interfere, easier or harder) is a
chip with no meaning colour. The one main button names what it commits ("Commit aid",
"Commit and roll"), and the way through with nothing committed is "Pass" (the roller's
is "Roll").

**A watcher's copy is muted as a whole, by one switch.** See ["A watcher's copy"](../colour.md#a-watchers-copy) under
Text. The copy draws the actor's own controls, and `copyGuard` (`lib/plans/copyGuard.ts`) makes
them do nothing for the viewer; the mute (30% grey, 80% opacity) comes from the switch on the
step's container, never from a panel's own styles.

**Groups in a step.** With no boxes, a group is a group because of the space around it, so
the gap between groups has to be visibly bigger than the gap between a group's own lines:
**24px (`--space-5`) between groups, 12px (`--space-3`) inside one.** `ResolvingCard` puts the
panel's body in a `.step-groups` column once, so every panel's groups are 24px apart; the
frame's own parts (the finished lines, the roll, the heading) are set apart by the step gap, 16px (`--space-4`),
wherever an open step starts: the finished lines' list adds 4px to the frame's 12px, and an open roll takes the
same 16px above it (`.roll-slot.open`, planPanel.css). A panel
that nests groups inside one of its own (the festivity's body, the duel's setup, the demand
overlay) wraps them in `.step-groups` too. A line that belongs to a group goes inside it: a
line left outside, next to the group it belongs to, now sits 24px away from it.

**What a player presses in a step is a shared piece:** a choice among a few words is a `Chip`
(`PlayerChips` is a row of them, each a player's shape and their name in their colour: the
colour is on the name, never on the chip); an option with a sentence is an `OptionCard`; the
buttons are `.action-btn`s, centred on their own, two side by side in a `.form-actions` or a
`.step-actions` row ([Recipes](recipes.md)); a warning is a `Notice`. `planPanel.css`
holds what is left: the frame, the groups, the forms and the preparation rows, and
`plans/sharedRecipes.test.ts` fails on a panel that writes one of these out again.
