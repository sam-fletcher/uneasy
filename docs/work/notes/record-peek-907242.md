# Laws, rumors and tones while writing

## What changed and why

A writer could not check the table's laws, rumors and tones while writing: the
first two live on the record's tabs, tones in a sheet, and sheets never nest.
A small link under each field that states a new fact now opens all three in one
peek. Ruled on the design board of 2026-12-12 (the private decisions file,
Screen anatomy). Client only: no server, API or migration change.

- `RecordLink` (the words and their tap box), `RecordField` (places them, right
  or left) and `peek/RecordCard` (the card).
- An open peek now says what it holds (`PeekSubject`: an asset, or the
  record), so one peek at a time holds across names, log lines and the link.
- The `.peek-card` shell moved to `peek/peekCard.css`, shared by both cards.
- Spread Rumors' pre-roll: the ruled copy, and no "Starts from your
  preparation note" line. `PreRollStep` keeps that line for the other plans.
- The style guide's touch-target lines name all three exceptions to 44px.

The owner widened the field test on 2026-12-12, after the tracker item was
written. The field list follows the decisions file's wider test, not the item's
wording: does the field state something new that later play has to agree with?

### Fields that got the link

| Field | Side |
|---|---|
| A new asset's first marginalia (every `AssetCreationForm` caller) | left |
| Retinue: add a marginalia, edit one | left |
| Claim sheet: the take note, a made peer's marginalia, a title's, a new law or rumor | left, with the hint |
| Liaise's rewritten marginalia | right |
| Make Introductions' replacement for a torn note | right |
| Shake-Up title's marginalia text | right |
| Propose Decree: preparation, debate, amendment, addendum | right |
| Make War's peace terms | right |
| The record tab's rumor editor, and its law editor (one link, under the addendum) | right |
| Spread Rumors: preparation, pre-roll | right |
| Spread Rumors: counter-rumor | right; its hint takes the left |
| Host Festivity's three rumor fields | right |
| Seek Answers: the declared truth, the truthful answer | right |
| A scene's situation | right; its counter takes the left near the cap |
| Make Propaganda: "The changes society undergoes" | right |

Where buttons sit under both ends (an amendment, an answer with a veto), the
link stays right.

### Fields checked and left out

| Field | Why |
|---|---|
| Asset names, the main character's name, rename boxes | labels |
| Secrets: the retinue, Liaise's Secrets We Keep, Spread Rumors' hidden source | the owner's |
| Seek Answers' question | a question |
| Chat composer | chat |
| A scene's line for the Public Record | ruled out: it sums up what was played |
| "How you are spreading it"; Make Demands' and Propaganda's pre-rolls | how you act |
| Seek Answers' pre-roll, "one thing you've learned" | open question: [seek-preroll-learned-truth](../questions/seek-preroll-learned-truth.md) |
| Chronicle Histories' pre-roll "Set the scene" | open question below |
| Chronicle Histories' summary on each pick | an optional note on what was just chosen |
| Preparation notes (courtiers, demand, festivity, histories, introductions, liaise, propaganda, seek, war's motivation) | a plan for what you will try, which the pre-roll may change |
| A duel's location | where this duel is fought, like a scene's "Where" |
| A new tone topic | the card's own source |
| Account, sign-in and feedback fields | not the fiction |

## How it was verified

- `make check-fast`, and `make test-integration` on a private database.
- New unit tests (the card, the link, the pre-roll line) and three e2e tests in
  `asset_peek.spec.ts`. `make bite` showed each fails without its fix.
- e2e: the whole suite against this worktree's own server.
- Screenshots at 375px, before and after: the claim sheet's steps, the
  retinue's add and edit, Spread Rumors' preparation, pre-roll and counter,
  the decree's preparation, debate, addendum and enactment, two festivity
  rumors, war's peace terms, Seek Answers' truth and answer, a scene's
  situation, Make Propaganda's changes. The card: empty, full and scrolled,
  tones not locked, and with a 375x407 viewport standing in for the keyboard.
  The decree's amendment step and the record tab's editors were looked at
  after only.
- Not screenshotted: the main character choice, the closing stage, the Make
  Introductions forms, Liaise's rewrite, the Shake-Up title.
- Not tried on a real phone. The keyboard was imitated by a shorter viewport.

## Behaviour changes to look at before merging

- **Make Propaganda's changes field has the link** by applying the test. The
  ruling's list doesn't name it.
- **"No tones set yet."** is the builder's wording for a table with no Include
  or Never topic. The board didn't settle it.
- **With the keyboard up the card covers the field.** A tap on the link again
  closes it and keeps the caret (question below).
- **A watcher can open the card** from a greyed copy, as with an asset's name.
- **A law edited on the record tab has one link,** under the addendum: the two
  fields write one law.
- Spread Rumors' pre-roll says "You can edit your draft." even when there was
  no preparation note to start from.

## Open questions for the owner

- `docs/work/questions/record-card-covers-field.md`
- `docs/work/questions/histories-past-scene-truth.md`

## Noticed, not fixed

- None.
