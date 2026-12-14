# Motion & the deck

**Reduced motion.** Every animation and transition needs a
`@media (prefers-reduced-motion: reduce)` guard, written in the same file as
the keyframes so the two can't drift. The rule the guards follow
(`adr/PROLOGUE_UX_ROUND2_PLAN.md` §3c, owner's ruling 2026-08-04): `reduce`
removes **motion**, not **feedback**. A guarded interaction still scrolls to
its target, still changes state, still shows its confirmation — it just
arrives instead of travelling. For the part CSS can't reach, ask
`lib/reducedMotion.ts` (`scrollBehavior()` for `scrollIntoView`); never
hard-code `behavior: 'smooth'`.

**When something moves** (owner, 2026-12-11, the Motion board):

- **Only for a change made while the player is watching.** The first load, a
  reconnect and a tab coming back show the state as it is, still; so does
  anything that happened while the tab was hidden. Every change a WebSocket
  event brings while the table is on screen moves, a phase change included.
  `lib/motion/watchGate.ts` answers this for the table page (`useTableMotion()`);
  a new moving piece asks it rather than deciding for itself. A re-read of the
  table that the player is watching passes `'live'` to `loadGameState`; any
  other read arrives still. A newly mounted piece arrives still.
- **Each part at its own pace.** A mark (a clock, a badge) 150–200 ms, a line
  of words 200–250 ms, a flourish up to about half a second. Ease out for
  what arrives, ease in for what leaves.
- **Cause before effect.** The mark that says who moves first; the words follow
  300 ms after it (`wordsDelay()`).
- **A flourish only for the viewer.** Bounce or ring only when the change is
  about them; changes about others slide or fade.
- **Nothing jumps and nothing crosses.** A row makes room before something
  arrives and closes after it leaves; a moving mark stays inside its own
  container.
- **Reduced motion keeps the feedback as 120 ms linear fades.** No slide,
  bounce, turn or growth.

The pieces so far: the chips' clock (`table/ChipClock.svelte`) and words that
turn over like a ledger line (`shared/LedgerTurn.svelte`: the step heading's
who-line and label, and the table's title).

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
(`SheetTrackProfile.wild`, `isWild()`) — the concept, a
card with no track yet. The screen says **`ANY`** — the label. Each layer keeps
its own word on purpose (`adr/PROLOGUE_UX_ROUND3_PLAN.md`, decision 2); don't
rename one to match another. (A code is plain text now, so the dashed `.wild`
box it once wore is gone; the dash survives on the ranking board's marks for an
ANY, which have no word to read.)

**A code in a sentence needs different words than a code in a chip.** `ANY` is
a real English word, so in running prose it parses as the quantifier before it
parses as the label: "your ANY cards" is broken grammar on first read. In a
chip (`[ANY] 3 in hand`) it needs nothing. In prose, write the code styled
(`.track-code`) and give it no noun, no "an" and no plural "s": "Each ANY counts
toward whichever track you spend it on", "ANY 3" in a label, "2 ANY" in a
sentence (owner, 2026-12-10, replacing Round 3's "a card marked ANY").
