# join-links

## What changed and why

The owner's rulings of 2026-12-04 (private DECISIONS, "Sharing": join links,
and the lobby's invite button).

- **A table's invite is a link, `/join/<code>`** (`routes/join/[code]`). Signed
  in, it seats you and opens the table. Signed out, it sends you to Sign up
  with the link kept in `?next=`, so you land seated after signing up or
  logging in. No confirm tap: the server only takes joins in the lobby, so an
  old link can't seat anyone in a game under way. A refused link says why in
  the player's terms (`lib/joinLink.ts` `joinRefusal`: started, full, no such
  table) and offers "Your tables"; an offline or 5xx failure also offers "Try
  again". Opening the link of a table you already sit
  at just opens it (the join is idempotent).
- **The entry screen** says "Sign up or log in to take your seat at the
  table." when it came from an invite link, and opens on Sign up.
- **`?next=` is checked** (`lib/safeNext.ts`): only a path on this site, and
  never the entry screen itself. It resolves the value as a browser would and
  compares origins, because a prefix check misses `/\t/host`, which a URL
  parser reads as `//host`. SvelteKit's `goto` already refused another site's
  address, so this was never an open redirect, but a bad value left a
  signed-in player stuck on the entry screen.
- **Every redirect from the entry screen replaces it in history**, so Back
  from the table doesn't land on the sign-up form and bounce forward again.
- **The lobby's invite is a button by the sentence**, not the dashed chair in
  the roster. A host alone gets a filled "Invite friends" with Start Prologue
  greyed beside it; once someone joins, Start is filled and Invite is the
  secondary; a guest gets the secondary. On a phone (coarse pointer with
  `navigator.share`) it opens the share sheet; otherwise it copies the link and
  says "Link copied." If the browser refuses the clipboard, the link itself
  shows in plain text for 15 seconds, to copy by hand. The code is a line under it, "Or tell them the code
  ABC234.", for reading aloud. Both go once the table is full. The host's
  sentence lost "Share the join code.", which the button now says.
- **What's shared is the bare link**, no sentence: the preview card pitches.
- **Profile's Join box takes a pasted link** and turns it into the code as you
  paste. It used to stop at six characters, which cut the old copied invite
  ("https://… Table code: ABC234") to "https:".
- **`og:url` is gone from `app.html`**: Facebook and Messenger treat it as the
  page's real address, so an invite could have opened the homepage.
- `TableRoster` lost its `inviteSeat` slot (the lobby was its only user).

## How it was verified

Against this branch's own server (`make build`, port 8171, private database
`uneasy_claude_join_links`):

- `make check-fast` passes.
- New unit tests (`lib/joinLink.test.ts` for the code parser, `joinRefusal` and `safeNext`,
  the lobby's button states in `lobbyShakeupEnd.test.ts`, no `og:url` in
  `linkPreview.test.ts`) each failed with their fix undone, and pass with it.
- New e2e `join_link.spec.ts`: a signed-out friend opens the link, signs up
  with a passkey (Chrome's virtual authenticator) and lands seated; links to a
  started table and to no table say why; Profile's box takes a pasted link. The
  first test failed against a build whose join page dropped `?next=`. It also
  checks that Back from the table, after signing up, doesn't return to the
  sign-up form.
- `lobby_invite.spec.ts` rewritten for the button: filled while alone,
  secondary after a join, the clipboard holds the bare link, a phone (stubbed
  `navigator.share`) gets the share sheet with the link and no text, and a full
  table shows neither.
- The full e2e suite against port 8171: 331 passed (before the rebase onto
  #298; the specs this PR touches were re-run after it).
- Screenshots at 375px, before (main, the dev stack) and after: host alone,
  host with a guest, the guest, "Link copied.", the invited entry screen, and a
  link to a started table.

**Not run:** `make test-integration` (no Go file changed; CI runs it). A real
phone's share sheet, Facebook or Messenger's handling of the link, and
in-app browsers.

## Behaviour changes to look at before merging

- The secondary Invite is the deep-gold outline that #298 gave every
  secondary (rebased onto it; the screenshots are after it).
- A laptop copies the link even where the browser has a share sheet (desktop
  Safari, Chrome): a fine pointer is the test.
- After any sign-in (not only from a link), Back from where it lands skips the
  entry screen. Before, Back reached the form, which bounced a signed-in player
  forward again.
- The join page's refusals are its own words, not the server's: "This game has
  already started, so no one new can join.", "This table is full: it seats
  five players.", "No table has this code. Check the link, or ask for a new
  one." They show in the error red, as Profile's Join box shows its refusal.
- The entry screen's line "Sign up or log in to take your seat at the table."
  is new copy that wasn't ruled on.
- Old links shared before this merge (`https://uneasy.up.railway.app/ Table
  code: ABC234`) still work as before: the site plus a code to type.

## Open questions for the owner

None.

## Noticed, not fixed

- The old copied invite ("https://uneasy.up.railway.app/ Table code: ABC234")
  pasted whole into Profile's Join box still fails: it has no `/join/`, so the
  box sends the whole text as a code. Typing the code works, as before.
- The join page copies Profile's wordmark CSS rather than sharing it.
- If a session expires between the join page's `getMe` and its join, the
  server's "log in first" shows with only "Your tables" to go on, not a way
  back to the entry screen. A narrow race.
- For a signed-in player the site header (an empty title, The Book, and the
  header's other links) shows above the join page, because `+layout.svelte`
  hides it only on the entry screen and tables. Harmless while it seats you;
  on a refusal it sits above the page's own wordmark.
- Real phones and chat apps are unchecked: `docs/work/next/join-links-on-real-phones.md`.
