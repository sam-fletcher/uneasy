# Motion & the deck

**Reduced motion.** Every animation and transition needs a
`@media (prefers-reduced-motion: reduce)` guard in the same file
(`reducedMotionGuard.test.ts` fails a file without one, or with a reset that
another rule in the same stylesheet outranks; `reducedMotionCascade.ts` says
which rules it can compare, so read the computed value in a browser for the
rest). The rule the guards follow
(`adr/PROLOGUE_UX_ROUND2_PLAN.md` §3c, owner's ruling 2026-08-04): `reduce`
removes **motion**, not **feedback**. A guarded interaction still scrolls to
its target, still changes state, still shows its confirmation — it just
arrives instead of travelling. For the part CSS can't reach, ask
`lib/reducedMotion.ts` (`scrollBehavior()` for `scrollIntoView`); never
hard-code `behavior: 'smooth'`.

**When something moves.** The rules are the owner's, with the paces and
durations the owner chose, their reasons and what lost:
[Motion](../decisions/screen-anatomy/motion.md), "General rules". A new moving
piece takes its timings from there. Here is how each rule is built:

| rule | as built |
|---|---|
| only while watching | `lib/motion/watchGate.ts` answers it for the table page (`useTableMotion()`); a new moving piece asks it rather than deciding for itself. The first load, a reconnect and a tab coming back arrive still, and so does anything that happened while the tab was hidden. Every change a WebSocket event brings while the table is on screen moves, a phase change included. A re-read of the table that the player is watching passes `'live'` to `loadGameState`; any other read arrives still. A newly mounted piece arrives still, except a step's panel or card after your own move ("A new panel", below) |
| each part at its own pace | the ruling's paces, with `ease-out` for what arrives and `ease-in` for what leaves |
| cause before effect | `WORDS_FOLLOW_MS` in `watchGate.ts` holds the ruling's delay between the mark and the words, read through `wordsDelay()` |
| a flourish only for the viewer | the bounce on your own chip's clock (`ChipClock`); changes about others slide or fade |
| nothing jumps, nothing crosses | a chip opens before its clock arrives and closes after it leaves (`ChipClock`); a moving mark stays inside its own container |
| reduced motion | the ruling's fades, `linear`; no slide, bounce, turn or growth |

The pieces so far: the chips' clock (`table/ChipClock.svelte`), words that
turn over like a ledger line (`shared/LedgerTurn.svelte`: the step heading's
who-line and label, and the table's title), and the roll's fall
(`roll/RollDice.svelte`). The first two have their timings in a comment at
their top.

**The roll's fall** ([The roll's sheet](../decisions/screen-anatomy/the-rolls-sheet.md))
is the one piece that runs from a script of its own rather than from a change on
the page: `lib/roll/rollSteps.ts` says when each die shows its number and when it moves,
pure and unit tested; `roll/rollLayout.ts` says what any moment of that looks like;
`RollSheetCard.svelte` runs the clock. So "Skip" jumps to the end by drawing the
last moment, and CSS transitions run only while the clock does, which is why a
second look arrives still. Under reduced motion the clock and its pauses are the
same, and each step is a 120 ms fade.

While the dice fall, the chips' clocks (and what each chip is read aloud as) and
Play's red badge keep what they showed, since each would tell the result first: the
page hands them the list of who is waited on as it stood (`heldWaiting` in
`lib/table/waiting`). The hold ends when the sorting is done, when the sheet goes, or after 20 s
whatever happens. The title isn't held: it names only the row and its step.

**Right after your own move**
([Motion](../decisions/screen-anatomy/motion.md), "Right after your own move")
moves only for the player who tapped. The server's messages don't say who
moved, so the tab goes by its own requests (`lib/motion/ownMove.ts`): every
write `apiFetch` sends is a move unless `NOT_A_MOVE` lists it, and
`ownMove.test.ts` fails a new write that is in neither list. A listed route's
write that ends a step on screen says so where it is sent (`apiFetch`'s third
argument: the main-character choice panel's promote, among the asset edits). The
retinue's promote can end that step too and isn't marked: the retinue is a sheet
over Play, and nothing moves behind a sheet. The window is open
while the write is out (ten seconds at most) and for at least a second after
the server takes it, up to three while the API is busy, or for as long as a
phase-change read that starts inside it is held. So another player's change
that lands in that window moves too.

| what moves | as built |
|---|---|
| the copy dims as the move passes on | `motion/copyDim.ts`, on the phase column, sets `data-dimming` on a `data-watching` switch that turns on; `app.css` fades it in |
| the next step settles into your place | `shared/StepCell.svelte`, in the plan's card and the Shake-Up: a picture of the old body (`leavingCopy`, inert) fades over the new one as it rises, from 80 ms. It moves only if the step was yours when the tap went out. The Shake-Up's cell also lets go of the scroll as a step is replaced (`releaseScroll`), moving or not |
| a new panel's body rises into place | `motion/stepRise.ts`, in the Main Event: see "A new panel" below |
| your name lands on the tile you claimed | `PrologueView`; the clock and the heading wait there for the claim sheet to close, so they go as the page dims |

**A plan panel with more than one body says which it is drawing** (`…Body` in
the plan's `shared.ts`), and its `{#if}` chain reads the same value. The key
changes when a different body takes the old one's place, never when a line in the
same body is ticked off. `bodyKeys.test.ts` holds each key's values and that
each plan card is handed its panel's key; nothing checks that a branch of the
chain matches. A new step inside a plan needs its key there, or it arrives in
one frame. Host Festivity and the re-aim step have one body and never settle;
Make War has no card and only dims.

**A new panel.** When your tap opens a different panel (a scene, scene setup, the
preparation step, a plan's card or the re-aim's, a delay or ending vote, the main
character choice, a late arrival, a war's takeover), its body rises as it mounts:
8px and a fade, 220 ms, ease-out, from the first frame; under reduced motion a
120 ms fade. The old panel goes in one frame. Headings and finished lines arrive
still, and someone else's step rises already grey. The timings are in
`motion/stepRise.css`.

- **Mounting is the trigger,** so a new panel asks for it where it is drawn:
  `{@attach fromAction(riseIn, () => stepRise.due)}` on a box of its own (`data-watching` has none
  to animate), inside any `{#key}` that means a new step and outside one that
  only means a new copy. A plan's card needs nothing: its `StepCell` does it,
  and a card that mounts with its roll open stays still.
- **Whose step it was** is noted once, in `MainEventView` (`provideStepRise`), as
  the tap goes out. With nothing providing it, nothing rises: the Shake-Up's
  cell mounting, and every view a new phase brings, arrive still.
- **A body drawn after its panel** (a plan panel still `Loading…`, the plan rows
  when the panel had to ask for them) takes the answer from when the panel arrived
  (`StepRise.later`). A card's `Loading…`, the eligibility wait and Refresh stay
  still; so do the rows (one box, with the help row above them) if Refresh has
  been opened meanwhile. A takeover whose code isn't loaded yet rises with
  `Loading…` in it, since its box is what mounts.
- **Not a new step, so nothing rises:** a war's sheet opening, a pane or tab
  switch (panes stay mounted), a resync (the watch gate is closed).

**Nothing moves behind a sheet:** what covers the table calls `ownMove.cover()`
and calls the function it returns when it goes. The table page does, for as long
as the roll's sheet is up.

The red badge, the blue dot and an arriving chat message don't move: they are
other people's changes (the coordinator's reading of the owner's 2026-12-27
rule).

**No playing cards.** Suits and card faces were retired from the game UI on
2026-08-04 (`adr/PROLOGUE_UX_ROUND2_PLAN.md`, decision 1 + the Session 3
ruling). A suit was a strict alias for two facts the UI can state directly —
the asset type it makes (`AssetTypeIcon`) and the ranking track it feeds
(`trackCode.css`) — and the two readings collide, so a player who learned one
was misled about the other. A card's face is never drawn: the screen shows the points it
scores, never "king" or "ace" (DECISIONS, "Points replace ANY: the screens"). The API still speaks suits and values; that is the
server's storage format, not vocabulary for the screen. `SuitGlyph.svelte`
and `cardGlyph.css` are gone — don't reintroduce them.

**Three layers, three words for the wild.** The API says `heart` (and
`card_suit: 'H'`) — storage. The code says `wild`
(`SheetTrackProfile.wild`) — the concept, a
card with no track yet. The screen says **`ANY`** — the label. Each layer keeps
its own word on purpose (`adr/PROLOGUE_UX_ROUND3_PLAN.md`, decision 2); don't
rename one to match another. (A code is plain text now, so the dashed `.wild`
box it once wore is gone.)

**A code in a sentence needs different words than a code on a tile.** `ANY` is
a real English word, so in running prose it parses as the quantifier before it
parses as the label: "your ANY cards" is broken grammar on first read. Beside a
glyph, as on a tile's slot, it needs nothing. In prose, write the code styled
(`.track-code`) and give it no noun, no "an" and no plural "s", as the board's
line for another player's sealed peer does: "+94 ANY when the round ends"
(owner, 2026-12-10, replacing Round 3's "a card marked ANY"). Nothing is held or
spent in ANY, so no count of it is written
([the Prologue's rulings](../rulings/prologue.md)).
