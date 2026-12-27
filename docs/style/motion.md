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
| only while watching | `lib/motion/watchGate.ts` answers it for the table page (`useTableMotion()`); a new moving piece asks it rather than deciding for itself. The first load, a reconnect and a tab coming back arrive still, and so does anything that happened while the tab was hidden. Every change a WebSocket event brings while the table is on screen moves, a phase change included. A re-read of the table that the player is watching passes `'live'` to `loadGameState`; any other read arrives still. A newly mounted piece arrives still |
| each part at its own pace | the ruling's paces, with `ease-out` for what arrives and `ease-in` for what leaves |
| cause before effect | `WORDS_FOLLOW_MS` in `watchGate.ts` holds the ruling's delay between the mark and the words, read through `wordsDelay()` |
| a flourish only for the viewer | the bounce on your own chip's clock (`ChipClock`); changes about others slide or fade |
| nothing jumps, nothing crosses | a chip opens before its clock arrives and closes after it leaves (`ChipClock`); a moving mark stays inside its own container |
| reduced motion | the ruling's fades, `linear`; no slide, bounce, turn or growth |

The pieces so far: the chips' clock (`table/ChipClock.svelte`) and words that
turn over like a ledger line (`shared/LedgerTurn.svelte`: the step heading's
who-line and label, and the table's title). Each has its own timings in a
comment at its top.

**Not built yet, and waiting on the owner:** the roll's reveal (the dice, the
Make or Mar) gets a design board of its own
([question](../work/questions/motion-roll-reveal.md)); so do your own screen
turning into a watcher's copy and a finished step folding shut
([question](../work/questions/motion-own-claim-to-copy.md)). Each arrives in one
frame today. Don't animate one before its question is answered. The red badge, the
blue dot and an arriving chat message don't move: they are other people's
changes (the coordinator's reading of the owner's 2026-12-27 rule).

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
