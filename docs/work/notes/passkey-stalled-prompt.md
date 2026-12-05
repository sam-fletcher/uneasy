# passkey-stalled-prompt

## What changed and why

The owner tried "Log in with a passkey" on localhost with no passkey there. 1Password took the
prompt over, asked to be unlocked, and never answered, so the entry screen sat on "Logging in…"
with every control disabled, the password route included, until a reload. The page waited on
`navigator.credentials.get()` with no way out, trusting the browser to settle it. Browsers do, but
a password manager's extension replaces those calls and need not.

- **`lib/passkey.ts` `waitForBrowser`** stops waiting when the player cancels or the ceremony's
  time limit passes (the `timeout` in the server's options, five minutes, which is also how long
  the server holds a begun ceremony). It hands the browser an `AbortSignal`, so a real browser
  drops its request too. For an extension that ignores the signal, the wait ends regardless and a
  late answer is ignored. A time-out reads as "No passkey was used. Try again, or log in with your
  password.", like any ceremony that ended without one.
- **A Cancel while waiting**, in all three places a passkey prompt opens: a secondary button
  (the style guide's look for Cancel) beside "Logging in…" and "Creating…" on the entry screen
  and beside Profile's busy "Add a passkey". Cancelling puts the form back with no error, since
  the player chose to stop (`cancelledByPlayer`). A Cancel pressed while the server's options are
  still on their way never opens the prompt, and one pressed while the server finishes a sign-in
  doesn't hide that request's own error.
- The wait keeps its own reason for ending rather than reading `AbortSignal.reason`, which iOS
  before 15.4 lacks; there a time-out would have read "Passkey login failed."
- `passkeys.spec.ts` notes that it makes seven of the ten sign-in calls a minute the server
  allows each IP.

## How it was verified

Against this branch's own server (`make build`, port 8171, private database):

- `make check-fast` passes.
- New unit tests in `lib/passkey.test.ts` (`waitForBrowser`: cancel, time limit, cancelled
  before the prompt opens, an AbortController with no `reason`, the browser's answer passed
  through, no timer left behind; `cancelledByPlayer`; the time-out's wording) each failed with
  its part of the fix undone, and pass with it.
- Two new e2e tests in `passkeys.spec.ts` replace `navigator.credentials` with calls that never
  answer, as an extension does: Log in and Sign up, then Profile's Add. Both failed against `main`
  (no Cancel to find) and pass on this branch, with `passkeys`, `join_link` and `profile_tables`
  (15 passed).
- Screenshots at 375px of each waiting state, before (the dev stack on `main`) and after.

**Not run:** the real case, 1Password on localhost; `make test-integration` (no Go change).

## Behaviour changes to look at before merging

- A Cancel appears beside every busy passkey button, also behind a browser's own passkey sheet
  while it is up.
- While the server's options or its finish are in flight (a fraction of a second), Cancel takes
  effect only once that request returns.
- Cancelling Sign up or Add while an extension that ignored the cancel goes on to save a passkey
  leaves that passkey in the password manager, unknown to the server. It can't sign in, and
  the manager can delete it.
- Tapping a passkey button again after Cancel starts a new prompt. Where an extension ignored the
  cancel, it may still be holding the first one.

## Open questions for the owner

None. The owner accepted the Cancel, and that cancelling says nothing, on 2026-12-04 (private
DECISIONS "Accounts, feedback and reset"), so the question filed for it was removed.

## Noticed, not fixed

- Two runs of `passkeys.spec.ts` within a minute meet the server's sign-in rate limit; the spec
  now says so.
