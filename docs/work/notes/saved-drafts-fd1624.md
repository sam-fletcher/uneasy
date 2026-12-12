# Typed text is saved on the device until it is sent

## What changed and why

The owner kept losing typed text when they left a step to look something up.
Text lived only in component state, so a closed sheet, a refresh, a redeploy
reload or phone Back threw it away.

- `frontend/src/lib/savedText.svelte.ts` is the one helper. A field binds to a
  `SavedText` in place of `$state('')`, kept in `localStorage` under
  `uneasy:text:<game>:<player>:<scope>`. Nothing is sent to the server. It is
  named "saved text" because "draft" already means the live mirror watchers see
  (`prepDraft`) and the in-memory festivity and Seek picks.
- The scope names the step (`row:5:prep:…`, `plan:12:counter`,
  `prologue:r2:claim:…`, `game:chat`), so text can't turn up elsewhere.
- A field that opens on existing text (a law, a note, a name, the hide-source
  sentence) stores what it was edited from. If that has changed since, the saved
  text is not offered, so an old wording can't be saved over a newer one.
- Fields that save more than one thing check the stored JSON's shape and fall
  back to empty, so a change of shape can't break a screen in browsers that
  hold the old one.
- A watcher's copy has no key: it never saves the mirrored text and never shows
  the viewer's own draft in someone else's field.
- Submits use `const sent = field.sending()` (`sendingAll` for several) before
  the request and `sent()` after it succeeds. The key is fixed at send time
  because the server's echo can move the table on before the reply arrives.
- Saved text goes after 14 days, on sign-out, and when the table has visibly
  left its step (row passed, plan finished, phase over). A war's plan resolves
  while the war goes on, so war text is only aged out, as are the `game:` keys
  (chat, retinue, laws, tones) and any step the sweep has no evidence about. A
  claim left unfinished in one Prologue round stays until the Prologue ends.
- Every game-text field is covered: preparation, resolution steps, the claim
  sheet, the Closing, scene setup and the record line, the Shake-Up title,
  retinue notes, names and secrets, law and rumor edits, tones, and chat
  (with its @-mentions, so a restored name still pings). Not the feedback form,
  account pages or join codes.

Rejected: saving picker selections (the brief: text only), a debounce (writes
are tiny, and a delayed one loses the last keystrokes on reload), and clearing
on sign-in as the page cache does (an expired session signing back in should
find its words).

## How it was verified

All against this branch.

- `make check-fast`.
- Unit tests: `savedText.test.ts`, `components/plans/savedSeeds.test.ts`, and
  new cases in `claimSheet.test.ts`, `festivityDraft.test.ts`,
  `chatMentions.test.ts` and `PreRollStep.test.ts`. Broken on purpose with
  `make bite`, each turns a test red: the claim restore, the clear on success,
  the seat in the key, the war exception, the sign-out clear, the key captured
  at send (helper, claim sheet, both festivity cards), the edited-from check,
  the shape checks, and the arrival, amend and peer-name seeding.
- `tests/e2e/saved_text.spec.ts` (claim sheet, a preparation note, the Closing's
  extra peer, a custom tone). The claim save and the redraw after sending
  restored text were also bitten against a rebuilt server.
- The whole e2e suite on a private server: 420 passed. That was before the
  claim sheet's button became "Close"; after it, `make check-fast` and the six
  specs that open that sheet (25 tests) pass.
- `make test-integration` on a private database (no Go code changed).

No browser test types into the resolution-step boxes, chat, the retinue editors,
laws and rumors, scene setup or the Shake-Up and then reloads. They use the same
helper and the existing specs still pass, but their restore is untested there.

## Behaviour changes to look at before merging

- **Spread Rumors: the "Keep it secret for now" tick is saved with the words**,
  although it isn't typing. Restored with the box unticked, a secret rumor
  would go to the whole table on the next tap.
- **Secrets are now stored on the writer's device** (Liaise, retinue secrets, a
  kept rumor) until sent, signed out or 14 days old. Someone else signing in on
  that browser can't see them in the app, but they are in its storage.
- **Picks are not saved.** After a reload, the player opens the row, option or
  editor again and the text is there.
- **The claim sheet's footer button now reads "Close"** (its × too): it keeps the
  tile's text. Cancel in the retinue editors, law and rumor edits and a chat
  edit still throws the words away. Closing a sheet or reloading keeps them.
- **An edit left unsent is dropped from view if the thing edited changes**
  before you come back to it.
- **A restored preparation note is mirrored to watchers** as soon as the
  preparer reopens the row, as typing it would be.
- Make War payments: switching between peace and a battle cost no longer
  discards the typed terms.

## Open questions for the owner

None open. All three were answered by the owner on 2026-12-11:

- Unsent secrets saved on the device, for up to 14 days or until sign-out: accepted.
- The claim sheet keeps each tile's text, so its footer button reads "Close", not "Cancel". The editors'
  Cancel still discards.
- Saving the Spread Rumors "Keep it secret" tick: confirmed as the one exception to "text only".

## Noticed, not fixed

- When a player owes marginalia for two arriving peers (Make Introductions),
  both forms share one box: typing in one fills the other. It did before this
  branch (`introductions/AuthorMarginalia.svelte`).
- An editor already open when someone else changes what it edits keeps your
  words, and Save writes over the change with no warning, as it did before this
  branch. Only reopening is protected.
- A chat message is taken out of the box as it is sent, so its saved copy goes
  then too. It comes back if the send fails; a reload during the request itself
  would not bring it back.
