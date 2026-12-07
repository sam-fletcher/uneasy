# share-image

## What changed and why

The owner wanted something a player can send a friend who has never heard of
the game: a picture that looks good on a phone and makes them curious. The link
preview card says what the game is called; this poster says what it's like.

- **`frontend/scripts/share-image/poster.html`** draws a 1080×1920 poster (a
  phone screen's shape) from `app.css`'s tokens and fonts, like
  `scripts/og-image/card.html`. From top to bottom:
  - the preview card's title;
  - a hand of asset cards drawn as the book's paper notecards: a queen whose
    "Monarch" margin is being torn away, with her secret on the back;
  - one sentence about leveraging assets;
  - the twelve plans under their three rankings;
  - "No book. No GM. No scheduling." and the address.
- **`npm run share-image`** (`render.mjs`) renders it to
  `frontend/static/share-image.png`, so the site serves it at
  `/share-image.png`. Re-run it after editing the poster or the tokens it uses,
  and commit the PNG.
- **The README** shows it centred above the screenshot.
- The poster's HTML is in `.prettierignore` beside the OG card's: it's a
  drawing, not app markup.

The owner chose the paper cards over the app's own asset card. The reasons, and
what was cut from the wording (jargon such as "the Shake-Up", rules such as
tearing margins, a separate Laws and Rumors line), are in the comment at the
top of `poster.html`.

## How it was verified

- Rendered and checked at full size and at phone size (390px wide); every line
  reads. In a chat thumbnail only the title and the cards come through, which
  is enough to make someone tap.
- `make check-fast` passes.
- On the pushed branch, GitHub draws the README's poster centred at 360×640
  above the screenshot, and the full 1080px image loads.
- `render.mjs` checks each face the poster uses, by style. With
  `spectral-italic.woff2` hidden for one run, it stopped with "fonts did not
  load: Spectral italic" rather than rendering a fake slant or hanging.

**Not checked:** how chat apps compress the image when it's sent.

## Behaviour changes to look at before merging

- A new static file, `/share-image.png` (about 0.5 MB), embedded in the server
  binary like the other static files. It wasn't asked for: it came from
  following the OG card's pattern, and gives the image a stable address to
  share. `docs/images/` beside the README's screenshot would keep it out of
  the binary instead.
- After the deploy, check `/share-image.png` by its content type (`image/png`),
  not its status: the SPA fallback answers any missing path with 200 and the
  app's HTML, which is what it returns today.

## Open questions for the owner

None.

## Noticed, not fixed

- This worktree's `node_modules` predated ESLint, Prettier and knip, so
  `make check-fast` needed an `npm ci` first. Worktrees reused across sessions
  may need the same.
- `scripts/og-image/render.mjs` has the weak font check this script had: it
  passes if any IM Fell face loads, and a missing font file leaves its request
  unanswered rather than failing.
- `docs/work/questions/share-moment-cards.md` recommends the torn Monarch
  margin as the first shareable moment. This poster stages that image as a
  still, which bears on its first two questions without answering them.
