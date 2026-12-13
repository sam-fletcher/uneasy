---
title: "Laws, rumors and tones while writing: a small link that opens them in a peek"
order: 350
---

Ruled on the "Laws, rumours and tones while writing" design board
(2026-12-12). The rulings are in the private decisions file (Screen anatomy,
"Laws, rumors and tones while writing", next to "Asset peeks"). The board's
cards are named below as `LR…` codes, so open the ones each part points to.

The problem it solves: a playtester wanted to check the table's laws, rumours
and tones while writing a new law, rumour or marginalia. Laws and rumours
live only on the Public Record's tabs and tones only in the Tones sheet.
Sheets never nest, so neither can be opened from the claim sheet or the
retinue.

**Ruled** marks what the owner decided. **Build** marks this session's
guidance for the builder, which you may improve on.

## The link (ruled, `LR5-00`…`LR5-13`)

- The words "Laws, rumors and tones", at `--text-label` (12px), in
  `--color-text-secondary`.
- An asset name's dotted underline and states: solid on hover, lifted while
  its card is open, the usual focus ring.
- Not italic, because italic means an asset.
- It is words, not a glyph. The 44px button, a mark after the label, a tap
  row, a centred line of three words and a bar of three marks were all
  turned down.

## Which fields get it (ruled: the test; the list is not)

Every field whose words become a law, a rumour or a marginalia. Not an
asset's name, a secret, or narration (Spread Rumors' "How you are spreading
it"). **The test (ruled):** will the words end up on the record's Laws or
Rumors tab (a treaty counts, under Laws) or on an asset's notes? Other words
that reach the Public Record, such as Seek Answers' declared truth or a
scene's line, don't qualify.

**Sweep every writing field in the app with the test.** The list below is
what the board and the coordinator's review found. It is examples, not the
ruling, and it may be incomplete:

- **A new asset's first marginalia**, in every `AssetCreationForm` caller:
  - the claim sheet (`ClaimChoiceModal`);
  - `MainCharacterChoicePanel`;
  - `prologue/ClosingStage`;
  - `propaganda/CreateArtifact`;
  - `decree/Enact`;
  - `festivity/HostChoosing` and `SocializingTurn`;
  - `introductions/Arrival`, `AuthorMarginalia` and `ResolvePeer`.
- **Other marginalia:**
  - adding one in the retinue (a picker), and editing one (a plain field);
  - the claim sheet's take step and its Titles marginalia;
  - a made peer's marginalia (`prologue/PeerTrackPick`);
  - Liaise's rewritten marginalia (`liaise/ThingsWeShare`).
- **Laws and treaties:**
  - Propose Decree's decree: preparation, the debate, amendments, the
    addendum;
  - Make War's peace terms (`war/BattleCostForm`), which become a treaty;
  - the claim sheet's Laws & Rumors tiles' new law.
- **Rumours:**
  - the claim sheet's Laws & Rumors tiles' new rumour;
  - Spread Rumors' rumour: preparation, the pre-roll, a mar's
    counter-rumour;
  - Host Festivity's three rumour fields (`HostChoosing`,
    `SocializingTurn`, `HostPendingMar`).
- **Not the name pickers,** which share `SuggestionPicker` with the
  marginalia pickers.

## Where it sits (ruled)

- **Under its field, at the right, with no space added above or below.** If
  the field has a hint, the link shares the hint's line. Otherwise it gets a
  line of its own, only as tall as the text.
- **It moves to the left** when, at the right, it would sit beside or
  directly above another control, or directly above another line of small
  text. The hint then takes the right. What this gives on the board's
  screens:
  - **Take step and new rumour:** link left, hint right, because Next sits
    under the right (`LR5-00`, `LR5-01`).
  - **Suggestion pickers:** the link goes under the picker on the left,
    because the reroll owns the right (`LR5-11`, `LR5-13`).
  - **The decree:** the link stays right, because its main button is at the
    left (`LR5-03`).
- **Spread Rumors' pre-roll (ruled copy change, `LR5-02`):**
  - Drop the hint "Starts from your preparation note, which was only a
    sketch — change whatever the last few rows have changed."
  - Its instruction now reads "State the rumor you plan to spread and
    explain how you're spreading it. You can edit your draft."
  - The link then sits alone at the right, away from "How you are spreading
    it".
  - The hint comes from the shared `PreRollStep`. Drop it for Spread Rumors
    only, and keep it in the shared component for the others. Seek
    Answers', Make Demands' and Propaganda's pre-roll fields are narration,
    so they get no link and the clash can't arise.
- **The tap box hangs down from the text** (the owner's). It starts at the
  text's top, is at least 44px wide and 24px tall, and reaches into the
  space below. It never covers another control. The left/right rule is what
  keeps that space clear.
  - Like the "?" marks' boxes, it is an exception to the 44px rule. Unlike
    theirs, the text sits at the top of its box, not centred.
  - In `docs/STYLE_GUIDE.md`, the touch-target lines (the token table near
    the top, **Inline text**'s "Its hit area is the words", and the
    exemption line near 819) still say an asset name is "the one
    exemption". The "?" exception is only under **Help marks**. Reword
    "one exemption" in all three places so it names the asset name, the "?"
    marks and this link.

## The peek (ruled)

- **Placement and closing are an asset peek's** (`LR1-70`, `LR3-20`):
  - It is anchored to the link, with the arrow pointing at it. It opens
    below, else above, else on the side with more room, capped and
    scrolling.
  - With the keyboard up there is usually no room below, so `placePeek`
    puts it above the link, over the field. That is `placePeek`'s natural
    result, not a forced side: a short card that fits below stays below.
    Add no special case.
  - Tapping the field closes it and puts the caret there. Typing doesn't
    close it.
  - It closes on a tap outside, the link again, Escape or Back.
  - One peek at a time, and nothing inside it opens another peek.
- **Reading it marks nothing as seen.** The record's tabs keep their dots.

## The card (ruled, `LR3-30`…`LR3-32`, `LR1-55`, `LR1-60`)

The card's look (deep-gold headings at the label size, the tone lines' small
capitals and " · ") is as drawn on those cards. The decisions file rules the
content and order. Match the cards for the look.

- **Fixed order:** Laws, Rumors, Tones.
- **No title line.** Each section's heading (label style, deep gold) sticks
  to the top while you scroll through that section.
- **Laws:** numbered, each with its addendum. Treaties follow the laws,
  marked TREATY, as on the record's Laws tab.
- **Rumors:**
  - Numbered.
  - A rumour about an asset leads with "About ◆ *name*:" in faint text. The
    owner's shape goes before the name, which is italic only and doesn't
    press.
  - **No source, not even "Unknown", and no bylines.**
- **Tones:**
  - Only the Include and Never groups. Each is its swatch, its label in
    small capitals, then its topics run together on one line, separated by
    " · ".
  - No Avoid detail group, and no "N more with no opinion" line.
  - Before tones lock, the heading adds "not locked yet" and the list is
    built from the current settings.
- **Empty sections** say "No laws yet." / "No rumors yet.".
- **Build (not settled on the board):** when Include and Never are both
  empty, the Tones section says "No tones set yet." Say so in your note,
  so the owner sees the wording.

## Build notes

- Reuse the asset-peek machinery: `assetPeek.ts` (`placePeek`),
  `assetPeek.svelte.ts` (`togglePeek`, `openedPeek`) and
  `components/peek/PeekLayer.svelte`. The peek is a second kind of card that
  a link can open. Keep "one peek at a time" true across both kinds, and
  across `logPeek.svelte.ts`, which opens peeks for names in log lines.
- The card needs the same lists as `LawsRumors.svelte` and the tone groups
  from `toneGroups.ts`, filtered to Include and Never.
- Keep the field's keyboard up when the link is pressed, as an asset name
  does (`nameMouseDown`).
- Verify at 375px with the keyboard up (a 375×667 viewport less the
  keyboard) on Spread Rumors and in the retinue, with a table whose card is
  too long to fit below the link. Check that the card opens over the field
  and that a tap on the field closes it and leaves the caret.
