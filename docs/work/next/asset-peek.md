---
title: "Asset peeks: tap an asset's name to read its card in a small pop-up"
order: 340
---

Ruled on the Asset peeks design board (2026-12-11). The rulings are in the
private decisions file (Screen anatomy, "Asset peeks"); the board's cards are
named below as `AP…` codes, so open the ones each part points to.

The problem it solves: the Prologue's take step asks you to write about
another player's asset, and opening their retinue closes the claim sheet and
loses your place. A peek shows the asset without leaving the screen.

This item builds the peek and makes names press wherever the call site has
(or is given here) the asset's id. `asset-peek-ids` covers log lines and the
rest. **Ruled** marks what the owner decided; **build** marks this session's
guidance for the builder, which you may improve on.

## Which names press (ruled, `AP1-04`, `AP2-02`…`04`)

The general rules decide; the lists below illustrate them. Where a case
isn't listed, apply the rule (a name in text presses; a name inside a
control, a title, a draft or a player's own words doesn't).

**Pressable:** an asset or peer name in a sentence, a field's question and
its hint, a heading that is only text, notes, warnings and faint text; and
the same names in a watcher's copy (a copy still opens anything that only
reads).

**Not pressable, italic as today:** a name inside a control (a button, an
option card, a chip, a row that opens: that includes every Public Record
line, which is a `tap-row` button: plans and players' entries, not log
lines); an asset's own card or sheet title; a live
draft's name before the asset exists; a set piece's deep-gold peers; and
anything inside a player's own words, which are never parsed.

**Scene chat:** the peer a player speaks as and a peer they @-mention press.
Both carry the id already (`speaking_as_asset_id`; the `<@a:id>` token in
`MentionedText`). In the Says voice that is the byline's name; a Does has no
byline, and its grey frame begins with the peer's name (`ChatPanel.svelte`
around the `voice === 'does'` branch): that name presses too. Not pressable:
the composer's persona chooser, an out-of-character line's byline (that's the
player), and any name in a message while it is being edited.

A tap on a message shows its time, and holding it opens its actions. A tap
on a name opens the peek and must not also toggle the time; holding a name
still opens the message's actions.

## The name (ruled, `AP1-11`, `AP1-21`, `AP1-40`…`46`)

- It keeps its italic and gains a dotted underline: 1px dots, 3px offset,
  `color-mix(in srgb, currentColor 50%, transparent)`, so it works on any text
  colour. Nothing changes colour in any state.
- Hover (mouse only): the dots go solid. Pressed, and while its peek is open:
  it lifts onto the raised surface (chip radius, a 3px halo of the same fill)
  with a solid line. Focus: the usual bright-gold ring.
- The hit area is the word's own box (about 25px in body text, 20px in a small
  hint). An inline name is the one exemption from the 44px tap minimum:
  padding would overlap the lines above and below. Add this exemption to the
  style guide's touch-target note.

**The element (build).** `<span role="button" tabindex="0">`, not a
`<button>`: a button stays inline-block, so a long name couldn't wrap
mid-sentence. It needs:
- Enter and Space to open;
- `aria-expanded` and `aria-controls` (the peek's id);
- focus back on the name when the peek closes;
- `box-decoration-break: clone` (with the `-webkit-` prefix) so the pressed
  halo survives a line break.

`aria-expanded` also keeps the name working in a watcher's copy:
`copyGuard.ts` disables every `[role=button]` that has neither
`aria-expanded` nor `data-reads`, so without it the ruled "a copy still
opens" fails silently.

**Knowing it's inside a control (build).** Don't use `closest()`: component
tests run under `svelte/server` with no DOM. Make it explicit, a prop or a
context the controls set (`AssetName` already takes `setPiece` the same way).

**The id at the call sites this item covers (build).** Most `AssetName` uses
pass only a name (61 of 77 `<AssetName` tags in `.svelte` files had no `id=`
or `assets=` on 2026-12-11, counted by grepping the tags). This item threads
the id through every call site its "Done when" lists, starting with the take
step: `phases/ClaimChoiceModal.svelte` passes `takeOf.name` alone in the
question and in the hint.

**A name inside a `<label>` (build).** The take step's question and hint sit
inside the modal's own `<label class="field">` (`ClaimChoiceModal.svelte`,
the `takeNeedsNote` block), and `phases/prologue/PeerTrackPick.svelte` does
the same. A pressable name there is a button inside a label, and tapping it
would also focus the field. Move the question and hint out of the label and
tie them to the textarea with `aria-labelledby` and `aria-describedby`.
(`plans/FormField.svelte` is already a `<div>` and needs nothing.)

## The pop-up (ruled, `AP1-50`, `AP1-60`…`64`, `AP1-70`…`71`)

- Anchored to the name, not a bottom sheet. On a phone it is the column's
  width less the 8px gutters; on a wide screen at most 360px, under the word.
  It opens below the name and flips above when there is no room. A small arrow
  points at the name. It casts the sheet's shadow (this amends the style
  guide's "only sheets cast shadows": add the peek).
- **When it fits neither below nor above** (a 375×667 phone with the keyboard
  up, a card with four notes and several secrets): it goes on the side with
  more room, capped at the visible screen above the keyboard less a margin,
  and scrolls inside with its title line fixed at the top.
- A peek is not a sheet, so it may open over one: the claim sheet keeps the
  typing. It never opens over Help (build: Help is the one sheet allowed over
  others, and nothing goes over Help).
- It closes on a tap outside (the field included), a tap on the name again,
  Escape, or the phone's Back. One at a time: tapping another name moves it.
  No close button. Nothing inside a peek opens another peek. No hover preview
  on a desktop.

**Positioning (build).** The Play pane and the chat feed scroll inside
themselves, so the peek either follows its name or closes when that pane
scrolls (closing is simpler and fine). Keep it above the phone keyboard with
`visualViewport`. The claim sheet is `aria-modal`: render the peek inside the
dialog's subtree, or a screen reader treats it as outside the modal.

**Closing (build).** Every close path goes through one function.
- Escape: the peek joins `createSheetStack` (`sheetEscape.ts`) and calls
  `preventDefault`, or the same Escape also closes the claim sheet under it.
- Back: a history entry via `overlayHistory.ts` / `dismissOnBack.svelte.ts`,
  like the sheets. Watch the hand-off trap: one tap can close the peek and
  open a sheet in the same flush (the same trap the sheets hit; see the
  comments in `overlayHistory.ts`).

**Motion (build).** It follows the house rule for reduced motion: drop the
travel, keep the feedback (a 120 ms fade at most).

## The card inside it (ruled, `AP3-01`…`04`, `AP4-21`…`23`)

Its own small card, read-only for everyone (your own assets too), marking
nothing seen. The retinue's card doesn't change.

- **Title line: the retinue card's own, in its order:** the owner's shape,
  the type glyph, the name, then the main-character star, the leveraged die and
  the struck eye with its count of hidden secrets. No open eye, no note count,
  no caret, no blue dots. A destroyed asset keeps the card's grey and
  "Destroyed".
- **The name: IM Fell English at `--text-title`, upright, centred in the space
  between the marks, in the main text colour** (grey when destroyed). Centred
  between the marks, not on the card, so with three marks it sits a little
  left; a long name wraps, centred. This is the one flourish. Record it in the
  style guide twice: in the Typography section ("IM Fell English is the hero
  only" gains "and an asset's name in a peek, at the title size, never
  smaller"), and as a row in the Inline text exceptions table, next to "An
  asset's own card or sheet title" (upright Fell: the card is the thing), which
  `inlineText.test.ts` guards.
- **Notes run on as numbered senses** ("1 … 2 …"), the number in gold at the
  label size. They are upright and never parsed (they are players' words); a
  torn note is struck through in red, as on the card. No heading, no count, no
  "?".
- **Secrets the viewer can read follow, one per line, each behind an open
  eye, in secondary grey.** Hidden ones show only as the title line's struck
  eye. Count them with `secretCounts.ts` (`knownCount`, `hiddenCount`) through
  `secretCountsContext.ts`, the one place that counts secrets; never ship
  secret text the viewer can't read.

## Done when

- At 375px, with screenshots: the claim sheet's take step (the question's and
  the hint's names open the card over the sheet, and the typed text survives);
  Exchange Courtiers' target step; a scene's chat (a Says byline, a Does name,
  an @-mention). One wide screen. The states: rest, open, focus. A long card
  flipping above, and a card too tall for either side scrolling inside on a
  375×667 phone with the keyboard up.
- **e2e (Playwright):** Escape over the claim sheet closes only the peek, and
  the typed text survives; Back does the same; a tap outside closes it; a tap
  on a name in chat opens the peek and doesn't show the message's time.
- Unit tests: the pressable-or-not rule (inside a control, set piece, no id,
  own words), and the take step's field keeping its accessible name and
  description after the label restructure.
