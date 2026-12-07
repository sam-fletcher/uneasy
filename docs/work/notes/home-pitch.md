# home-pitch

## What changed and why

The owner asked for a version of the share poster on the homepage, below the
sign-in form, and for the subtitle to change. A friend who follows a shared
link now finds the same words and pictures they were sent.

- **Subtitle:** "Royal court intrigue in your pocket", the preview card's and
  the poster's line, replacing "Competitive GMless Royal Court Roleplaying".
- **`lib/components/home/HomePitch.svelte`**, below the form:
  - the poster's hand of paper notecards;
  - its sentence and the twelve plans under their three rankings;
  - "No book. No GM. No scheduling." and who it's for;
  - a "Sign up free" button where the poster has its address.
- **The cards are redrawn for a phone, not scaled down.** The app allows five
  type sizes, so the poster at phone width would have 9px notes. Here they are
  12–22px, placed by hand for a 375px screen. On a narrower one their outer
  edges run off the screen, and the page clips them. The torn strip peels at a
  shallower angle than on the poster, so it doesn't hide the castle's note.
- **"Sign up free"** switches the form to Sign up, scrolls back up to it, and
  focuses the Sign up tab. The name field isn't focused, so a phone's keyboard
  doesn't open before the player has seen the form.
- **Layout of the page (`routes/+page.svelte`):**
  - The title and form fill the first screen less 7rem, so on a tall phone the
    tops of the cards show below the form and say there's more.
  - `.screen` now reaches the screen's edges through `<main>`'s gutter, with
    the gutter put back as padding. The form keeps its 311px at 375, and the
    cards can use the full width.
  - The credits moved from a pinned foot into the flow, after the pitch.
  - This also fixes two overlaps on a 375×667 phone: on `main` the top links
    sit on "Adam Bell's", and the credits sit on "Can't log in?".
- **Guards:**
  - `watchingColour.test.ts` lists `lib/components/home/` beside the landing
    page, because no watcher's copy ever draws it.
  - `inlineText.test.ts` lets the pitch use italic for the cards'
    handwriting. That is an exception to "italic means an asset"; there is an
    open question on it. The sentence under the cards is upright.
- **The e2e console allow-list** was at its cap of 10. One entry may now name
  several specs: the identical signed-out 401 entries for the style guide,
  passkeys and join-link specs became one entry, which also names the new
  `home_pitch.spec.ts`. That leaves 9.

## How it was verified

- `make check-fast` passes.
- Against this worktree's own server (port 8151, a private database):
  - `home_pitch.spec.ts`, `passkeys.spec.ts`, `join_link.spec.ts`,
    `styleguide.spec.ts`, `fixtures.spec.ts` and `rankings_sheet.spec.ts`
    all pass.
  - The new spec fails against `main` (port 8090), where there is no pitch,
    and on this branch with the button disconnected (the Sign up tab stays
    unselected).
- Looked at 320, 375×667, 390×844 and 1280×800. At 375 every note on the
  cards reads in full, and the page has no sideways scroll. At 320 the
  castle's and the crown's outer notes run off the edges.
- Clicked "Sign up free" by hand: the Sign up tab is selected and focused, and
  the form is scrolled into view.

**Not checked:**
- Safari or a real iPhone.
- The nightly e2e run as a whole.

## Behaviour changes to look at before merging

- The homepage is now about 1,600px tall at 375 rather than one screen. The
  form is still first.
- The credits are at the very end of the page, not pinned to the first
  screen's foot.

## Open questions for the owner

- Whether the drawing may keep its italic handwriting, its shadows and its
  palette primitives, each a departure from the app's UI rules
  (`docs/work/questions/home-pitch-drawing-exceptions.md`).

## Noticed, not fixed

- The poster (`scripts/share-image/poster.html`) and the pitch draw the same
  cards in two places, at different sizes. A change to the story needs both
  edited.
- `README.md`'s opening still says "competitive GMless tabletop RPG".
