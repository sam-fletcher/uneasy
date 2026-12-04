# Link preview: the card a shared URL unfurls into

## What changed and why

Pasting the site's URL into a chat showed a bare link, because the served
`index.html` had no title, description or image. The app is a static SPA
(`ssr = false`), so the title it sets from Svelte only exists after the
JavaScript runs, and iMessage, WhatsApp, Discord and Slack never run it.

- `frontend/src/app.html` now carries a static `<title>`, a meta description,
  Open Graph tags and `twitter:card`. Every path serves this same file, so a
  shared table link shows the same card. The image and `og:url` are absolute
  production URLs, which is all crawlers ever see.
- `frontend/static/og-image.png` (1200×630, 64 KB) is the card: the hero's
  title in IM Fell English, and "Royal Court Intrigue / In your Pocket" in
  parchment underneath, all within the middle 630px so WhatsApp's square crop
  keeps it.
- `frontend/scripts/og-image/` draws it: `card.html` uses `app.css`'s tokens
  and fonts, and `npm run og-image` renders it with Playwright. Re-run it after
  editing the card, and commit the PNG.
- `frontend/src/lib/linkPreview.test.ts` guards the tags. The image must exist
  at the size the tags state, the URLs must be absolute https, the title must
  have no " - " or " | " (iMessage cuts there), and the description must be at
  most 80 characters (where WhatsApp cuts) and match the meta description.

The owner picked the wording and the layout from drafts drawn at chat size.
The reasons, and what lost, are in the private decisions file under "Sharing".

## How it was verified

All against this worktree's code:

- `make check-fast` passed. `make test-integration` passed on a private database.
- `make build`, then the server on :8147 with a private database:
  `curl -A WhatsApp/…` on `/` and `/table/abc123` returns every tag, and
  `/og-image.png` serves 200 `image/png`, 64000 bytes.
- In a browser, the landing page renders as before, and there is exactly one
  `<title>` element: Svelte's `<svelte:head>` title updates it rather than
  adding a second one. The only console errors (service-worker registration in
  the Browser pane, and the logged-out `401`) also appear on `main` at :8080.
- The new test fails when the image is missing, when the title gets a " | ",
  and when the description passes 80 characters.

**Not verified:** a real unfurl in a real chat app. The image URL points at
production, so that can only be checked after the merge deploys (see below).

## Behaviour changes to look at before merging

- Every shared URL, including a table's, now unfurls into the card.
- After the deploy, paste `https://uneasy.up.railway.app/?v=1` into iMessage,
  WhatsApp and Discord. Chat apps cache a URL's preview, so the bare root may
  keep showing the old blank one for a while; the `?v=1` makes it a URL they
  haven't seen.
- The browser tab shows the title before the JavaScript loads, not after.

## Open questions for the owner

- `docs/work/questions/share-moment-cards.md`: which dramatic moment becomes
  the first shareable card (a Duel, a Propose Decree, the Monarch marginalia
  torn), and whether it is staged for an advert or generated from real games.

## Noticed, not fixed

- `/og-image.png`, like every non-hashed static file except fonts, is served
  `no-cache` with no ETag or Last-Modified (`cacheControlFor` in
  `cmd/server/main.go`), so a revalidation always re-downloads it. Harmless
  here: chat apps fetch it rarely and cache it themselves.
- A worktree made with Claude Code's own `EnterWorktree` tool (rather than the
  app) arrives without `.claude/settings.local.json`, which is the tripwire
  the private CLAUDE.md describes. This session copied it in by hand.
