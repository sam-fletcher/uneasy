# Asset peeks board

A design board, run with the owner in one session on 2026-12-11. Its rulings are in the private
decisions file (Screen anatomy, "Asset peeks", plus a line under "Sheets never nest"), and its
canvas is listed in the private design README. There were no question files to close.

## What was decided

- An asset's name in text can be tapped to read the asset in a small pop-up anchored to the name.
  It never leaves the screen, so the Prologue claim sheet keeps your typing while you read the
  asset the take step asks about.
- A pressable name stays italic and gains a dotted underline in its own text colour at half
  strength. Hover makes it solid; pressed or open, it lifts. Names inside controls, card titles,
  live drafts, set-piece peers and a player's own words don't press.
- In a scene's chat, the peer a player speaks as and a peer they @-mention press too (the owner's
  idea). A tap on a name opens the peek instead of showing the message's time.
- The pop-up is not a sheet, so it may open over one. It flips above the name when there's no
  room below, closes on a tap outside, the name again, Escape or Back, and opens no other peek.
  No hover preview on a desktop.
- The card inside is its own small card: the retinue card's title line (shape, type glyph, name,
  star, die, struck eye), then the notes run on as numbered senses, then each readable secret on
  its own line. The name is the one flourish: IM Fell English at the title size, centred.
- Rejected along the way: a bottom sheet, the full open card, compact lines, paper notecards
  (they clash with the app, and their notes run sideways), and six other name treatments. The
  reasons are in the decisions file.

## For the build

Two items, in order:

- `next/asset-peek.md`: the pop-up, the underline and its states, the card, and pressable names
  wherever the id is already known (`AssetName` callers that pass one, the chat bylines and
  mentions). It includes moving the form field's question out of its `<label>`, so a name there
  isn't a button inside a label. That's the claim sheet's take step, the case that started this.
  It also amends the style guide's "IM Fell English is the hero only".
- `next/asset-peek-ids.md`: ids for the rest. Most `AssetName` uses pass only a name, and log
  lines carry `**name**` with no id. The ids go in each post's `system_data`, leaving the bodies as
  they are, so a tab still on old code shows no stray ids. Old rows stay plain.

## After the coordinator's review

The review sent the first draft back. The items now spell out what the builder needs: the element
(an inline `role="button"` span with `aria-expanded`, without which a watcher's copy disables it),
Escape and Back over the claim sheet with e2e checks, the real paths of the `<label>` the take step
sits in, and the style-guide exceptions to record (upright Fell, the shadow, the inline 44px
exemption). Two more owner rulings came out of it:

- Names in the Public Record stay plain: every line there is a row that opens. The board's list
  had named it by mistake; the owner's point is that the general rules are more reliable than a
  list of cases.
- A card too tall for both sides goes on the roomier one, capped above the keyboard, and scrolls
  inside with its title line fixed.

## Open questions

None.

## Found in passing

- `next/torn-line-runs-on.md`: a torn-note log line has no full stop before its "<owner>, how
  has the asset changed?" prompt, so it reads "…on *Seal of the Ninefold* wren, how has…". A tear
  that destroys the asset ends on its name with no full stop.

## How the board was shot

Real screens from the dev stack with candidate CSS and pop-ups injected by a Playwright script,
which lives in the private design folder with the round files. Dev games 82–87 were made for it
and deleted at the end.
