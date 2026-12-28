---
title: "A roll's dice fall in a sheet: what it says, and how they land"
order: 341
after: next/roll-who-has-seen-it.md
---

**What to build is ruled:** [The roll's sheet](../../decisions/screen-anatomy/the-rolls-sheet.md) (owner, 2026-12-27),
under the general rules in [Motion](../../decisions/screen-anatomy/motion.md). Read both first. They name boards
(`D7-…`); the canvas is private, so what those show is described here.

**One shared branch with the chat's half,** which is built. `main` deploys on every merge, and from two columns up the
chat sits beside Play: with the sheet alone, the chat's line would give the result away while the dice fall. The chat
leaves this item: pass `ChatPanel` its `openRoll(rollID)`, safe to call twice and while a sheet is up; ask
`rollsSeen.state(rollID)` (`lib/rollsSeen.svelte.ts`) for dice down (`seen`, `revealed`) or the button; call `reveal`
when the dice land, which changes the line on this page, and `mark` when the sheet is closed, which tells the server.

**The branch carries a migration that marks every roll resolved by then as seen by everyone in its game.** Without it,
games under way would open sheets and hide results they have long shown. A tab left open on the old code marks
nothing, so its next reload may offer a sheet for a result already known. That is harmless, and one tap ends it.

**This item:** every plan's roll and a festivity guest's roll, live and for a player who comes back. The Shake-Up's
rolls are [roll-sheet-shake-up](roll-sheet-shake-up.md).

**Today.** `roll.resolved` arrives and the whole result is on Play in one frame: the finished line "Rolled MAKE · 4
distinct faces, difficulty 4", with the dice behind a tap (`DiceRollPanel.svelte`), and the next step under it. That
line stays.

## What the boards show, at 375×664 (Safari on an iPhone 14)

- **Before** (`D7-01`): `RetinueSheet`'s surface at its full 90%, the title bar still visible above it. Top to bottom:
  die mark, "The roll · Seek Answers" and ✕; "alice asks" (14px deep gold) over the quoted question (16px, centred, at
  most 320px wide); "DIFFICULTY: 4" over four empty dashed 48px spaces, centred; "FOR: ◆ alice ■ carol" over their
  dice; "AGAINST: ▲ bob" over theirs. Headings are 14px deep gold spaced capitals, names in lower case in their
  colour. Dice are 48px with 8px between them, six to a row, each row centred, the asset's type glyph (16px) 3px below
  its die, and 14px or so clear between the glyphs and the next heading. Fixed at the foot: the gold "See the roll",
  then the "What can happen?" disclosure.
- **After** (`D7-02`, `D7-03`): the counting dice fill the spaces. The For row is empty and keeps its height, so
  nothing jumps. A struck pair sits in the opposing die's place at 60% size, one up and left of the other, both dashed
  and struck, each keeping its owner's edge and glyph. A repeat sits behind its twin, further up and right for each:
  5px, or less in a tall stack, which shares the 12px under the heading (`D8-01`). At the foot, in the same 128px:
  MAKE or MAR (28px), "Three different faces, one short" (14px), the "Next, …" sentence and the button.
- **Timings as drawn.** Shaking starts on the tap. The dice against stop from 0.7 s, 0.25 s apart (closer if there are
  many). After a 0.35 s pause the dice for stop, 0.62 s apart for up to five and closer for more (3.3 s shared out,
  never under 0.33 s), plus 0.14 s after a struck one. A deciding last die waits 0.5 s more. Once the outcome is
  certain, 0.15 s apart. A die goes up over 0.24 s (fast, then settling) and down over 0.2 s (gathering speed), and a
  pair shrinks over 0.18 s. The word rises 8px over 0.24 s.

## What to build on

- `cancelled_by_die_id` on each die says which die took which. Dice are in the order they were added (`id`). The
  difficulty is `adjusted_difficulty ?? difficulty`. `DiceRollPanel`'s `duplicateDieIds` finds the repeats, and
  `dieLabel` has the words for a screen reader.
- Live, `roll.resolved` carries the roll and its dice. On opening the table, ask for the roll that waits:
  `GET /api/tables/{id}/rolls/waiting` answers in the shape of `GET /api/rolls/{rollId}`, with `roll: null` when
  there is none, and `GET /api/rolls/{rollId}` gives any other. Closing the sheet marks the roll:
  `PUT /api/tables/{id}/seen/rolls/{rollId}` (`handler/roll_seen.go`). A duel's final roll also sends
  `roll.resolved`: it opens no sheet. The marks are rows of `player_roll_seen`, which the migration above fills.
- Put the order and the timings in a plain `lib/*.ts` module that takes the dice and the difficulty and returns the
  steps, so every case is unit tested. The sheet only plays them; a tap jumps to the last. The module also says when
  the outcome is certain.

## The "Next, …" sentences

**Drafted by the design session, not read by the owner yet:** show them the list before building it. The words "you"
and "your" stand for whoever is looking; everyone else reads the name ("Next, alice chooses four options."). Where the
step is the preparer's, the chooser is `planActors`' `deciderID`, so a Make Demands stand-in is named, never the
preparer they stand in for. **At a festivity it is the guest who rolled** (the roll's `actor_id`): `deciderID` would
name the host or their stand-in. The button is the next step's own heading when that step is yours, else "Back to the
table".

| Plan | Make | Mar |
|---|---|---|
| Seek Answers | Next, you choose four options. | Next, you choose three options, and break a resource. ("two resources" if two short; a stand-in "breaks one of alice's resources") |
| Chronicle Histories | Next, you choose four options as the scene plays out. | Next, every player chooses one option. |
| Spread Propaganda | Next, you create an artifact. (if someone else keeps it: "for carol"; if a demand's winner both creates and keeps it: "and keep it") | Next, you choose two options from the mar list. (as many as it fell short, or as many as have a valid target if that is fewer) |
| Spread Rumors | Next, you choose four options. | Next, bob writes the rumor that spreads about you instead. (bob owns the asset the rumor was about) |
| Exchange Courtiers | Next, you say how the trade went. | Next, bob chooses how to respond. (bob is the plan's target, never a stand-in) |
| Make Introductions | Next, you describe each newcomer. | Next, you settle what became of each newcomer. |
| Propose Decree | Next, carol adds an addendum to the law. (the signatory; when that is the preparer, their stand-in: `addendumActorID` in `decree/shared.ts`) | Next, the council may amend the law, starting with bob. (with nobody to amend it, the make's sentence) |
| Make Demands | Next, you and alice take turns choosing, starting with alice. (the higher on the power track) | Next, alice may make a demand of you in return. |
| Host Festivity, a guest's roll | Next, you choose one option from the make list. | Next, you choose one option from the mar list. |

The numbers in the table are samples, from a result of four on a make and three against four on a mar, except where a
sentence says "one". Seek Answers, Chronicle Histories (make) and Spread Rumors (make) choose as many as the result;
Spread Propaganda (mar) the count its own picker asks for, `marPicksNeeded`, so "two" there is a roll two short with
two valid picks. Who starts (alice, bob, carol) is a sample too. Counts are words up to six, "one option" in the
singular. If the result is 0, leave the options out ("Next, you break four resources."). If there are fewer resources
left than owed, name only what can be broken, and nothing if there are none. If the plan has moved past that step by
the time someone looks, leave the sentence out: the button alone says where they are going. The festivity's step
heading is "The festivity", which names nowhere to go, so its button reads "Choose one option".

## Traps

- **Nothing may show the result before the dice do.** This is for suspense, not secrecy: the result is in the browser
  as soon as the dice land, and that is fine. Play itself moves on at once behind the sheet and is **not** masked line
  by line (rejected). What matters is what a player can see or hear:
  - From the frame the dice land, or the first paint on opening the table, until they have fallen, the Play pane is
    `inert` (except under someone typing there, below), which takes it out of a screen reader's reach too.
    `RetinueSheet`'s `aria-modal` alone doesn't. Not painting the pane either (`visibility: hidden`) also covers two
    gaps: the sheet's 200 ms rise, and the strip above a 90% sheet in a wide column, where the finished lines are.
  - The dice carry neutral words until they have fallen. `dieLabel` says "cancelled by interference" as soon as the
    data is there.
  - The spaces are centred for the difficulty alone, never placed from the result or the number of dice. When more
    faces count than the difficulty asks, each one past it slides the row 28px left as it lands, so it stays centred
    (`D8-02`; the design session's drawing, not yet confirmed by the owner). The make is certain by then.
  - The label and the words are the ones from before the roll. Two change on a mar: Spread Rumors' label
    (`SpreadRumorsPanel.svelte`) and a decree's `law_text`, which the amendments rewrite, so a later look reads
    `debate_text` in the plan's `resolution_data.propose_decree`. A debate opened before that was kept has none: use
    `law_text` while `amended_by` is empty, and the preparation line after. The other plans' were checked and don't.
- **The sheet keeps its own copy of the roll.** `activeRoll` moves on while a player is still watching: a roll whose
  plan leaves no choice is applied in the same request (`applyAutoChoiceOnRoll`), and someone else may finish the next
  step.
- **Ways out.** Today a tap on the backdrop, a swipe down, Escape and Back all close a sheet. While the dice fall, a
  tap (on the sheet or the backdrop) and Escape show the end, and a second one closes; ✕, a swipe down and Back close
  at once. Before and after, all of them close, as everywhere. Closing marks the roll seen. (The design session's
  reading of "a tap at any moment shows the end".)
- **A sheet over a sheet, or over someone typing.** Sheets never nest, and at a festivity others can be writing on
  Play while a guest rolls. The sheet waits, with its button, until the other sheet is shut or the field is left.
  **Someone typing on Play keeps the page:** it is not made `inert` or hidden under them, although the finished line
  may then show the result behind their field. Losing their words or their keyboard is worse than losing the suspense.
  (The design session's reading.)
- **On the Chat or Public Record tab when the dice land:** the sheet waits on Play, with its button. So does a phone
  that was asleep (`watchGate`). (The design session's reading.)
- **Two devices:** seen on one, it doesn't open on the other, but a sheet already open there stays. (The design
  session's reading.)
- **The tap that skips must not also press what appears under the finger.** As drawn, the button comes in half a
  second after the word. After a skip it can show at once but should ignore that same tap.
- **Tap targets.** A struck pair, or a stack of repeats, shares one 48px place, so its dice can't each have 44px: the
  whole place is one target and opens the card of names (ruled), only once the dice are down. It closes as any asset
  peek does, and the place's spoken name is the card's first line. As drawn (`D8-11`, `D8-12`), it is the app's
  floating card at the column's width, 14px: a deep gold line saying what happened, then a 24px row for each die, the
  counting one or the opposing one first: the face, the player's shape and name in their colour, the asset's 16px
  glyph and its name in italics without the pressable underline. `TrackCard.svelte` is the nearest card today.

**Done when** unit tests cover the steps for a make, a mar, an early certainty either way, several repeats, a pair
struck, two dice matching one opposing die, a changed difficulty, one the dice can't reach, and a roll with nothing
against it; the sentences are rendered for each plan from every seat, a stand-in's, a keeper's and one player who is
both included; an integration test covers the migration on a game with old rolls; browser tests cover a live roll with
two players watching, one who returns hours later (one sheet, for the newest roll, once, and none after a reload), a
reload in the middle, a skip, each way out, reduced motion, a duel that opens none, and that no result is **visible or
exposed to a screen reader** before the dice stop, except under someone typing on Play. Update [the style guide's
motion page](../../style/motion.md) and [play steps](../../style/components/play-steps.md) with what is built.
