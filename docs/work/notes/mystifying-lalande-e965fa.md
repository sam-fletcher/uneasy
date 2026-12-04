# Passkey sign-in — hand-over

## What changed and why

The owner judged inventing a password the main hurdle to a friend's first game. Players can now
sign up and log in with a passkey (WebAuthn), alongside the unchanged name-and-password accounts.
With a passkey, Face ID or a fingerprint is checked on the phone, and nothing biometric reaches the
app. Per passkey the server keeps the public key, the id the device gave it, a sign counter, the
authenticator flags byte (user present, user verified, backup eligible, backed up), the transports
the browser reported (internal, hybrid, usb...), and when it was added and last used. Each account
that has made a passkey also has one random 64-byte user handle. The device also sends its model
id (AAGUID) and an attestation format. Neither is kept: the library reads them only to vet makes
of device against a metadata service, which this app doesn't use.

Owner rulings (2026-12-03, recorded in the private decisions file under "Accounts"):

- Passkeys sign in alongside passwords, on the condition that no biometric data is stored.
- Passkeys are bound to `uneasy.up.railway.app`. No custom domain is planned, and a later move
  would strand every passkey.
- Sign up can skip the password: a name and a passkey make an account. A password can be added
  later on Profile, and the operator's reset link is the way back from a lost passkey.
- Logging in with a passkey asks for no name. Offering the passkey in the keyboard's suggestions
  (conditional UI) is deferred.
- Both entry tabs lead with the passkey where the browser supports it, with one filled button per
  screen. A browser without passkeys sees the old form.
- Profile shows "Not set" for a missing password and lists passkeys by date, and an account with
  no password can't remove its last passkey. Password players get no prompt to add one.
- No reassuring copy about biometrics at the buttons: the owner's reason is that an apology gives
  people a reason to pause at the highest-friction moment.

Owner rulings after review (2026-12-04, same file):

- Profile's "Passkeys · None yet · Add a passkey" for a password player is the account's list,
  not a prompt, and keeps its "yet".
- A reset link leaves passkeys alone. A reset is about a forgotten password, and Profile's Remove
  is how a player retires a passkey.
- Log in's recovery line reads "Can't log in? Request a reset.", since a passkey-only player
  never had a password. The reset still only ever sets a password; a new passkey is added on
  Profile afterwards.
- The four calls listed below are accepted as built. For Sign up, "where the browser supports
  passkeys" means where this device can keep one.

Server (`handler/passkeys.go`, migration 067):

- `accounts.password_hash` is nullable (NULL = no password). `accounts.webauthn_user_handle` is
  made at passkey signup, or the first time an existing account starts adding a passkey; accounts
  that never touch passkeys keep NULL, so nothing is backfilled. A new `passkeys` table holds one
  row per passkey.
- Routes under `/api/passkeys/`: `signup/begin|finish`, `login/begin|finish`, `register/begin|finish`
  (add to the signed-in account), `GET /api/passkeys`, `DELETE /api/passkeys/{id}`. All three
  begins share the credential rate limiter (per IP, per /64 for IPv6).
- Challenges are held in memory for five minutes and taken once, so a replay finds nothing. The
  store holds at most 5,000 (under 4 MB, measured by `TestCeremonyStoreMemory`). When full, it
  drops its oldest ceremony rather than refusing a begin, so a flood from many addresses can't
  lock out a passkey-only player. Each account holds one pending "add a passkey" ceremony, and a
  new begin replaces it. A table was rejected because a begin is unauthenticated and would wake
  Neon for anyone loading the page.
- User verification is required: a passkey alone is the whole credential for a password-less
  account. A device that only saw a tap is refused, both when making a passkey and when logging in.
- A counter that goes backwards (what a copied hardware key looks like) refuses the login on an
  account with a password. On one without, it is logged and let through, because refusing would
  leave a faulty counter needing an operator reset. Synced passkeys report 0 and never trip it.
- Password login on a password-less account says so ("log in with your passkey") instead of
  "incorrect password".
- The relying party comes from `PUBLIC_ORIGIN`. When it is unset (dev), any
  `http://localhost:<port>` origin works, and outside dev the server logs a warning at start.

Client: `lib/passkey.ts` (the browser half, base64url conversion, error wording, the passkey's
date line), `lib/api/passkeys.ts`, the entry screen and Profile's Account section. The check for
whether this device can keep a passkey gives up after a second, so a browser that never answers
still gets its entry form.

Calls of mine, all recorded in the decisions file's "How passkeys are built" and accepted by the
owner on 2026-12-04:

- Sign up leads with the passkey only where the device can keep one
  (`isUserVerifyingPlatformAuthenticatorAvailable`). Elsewhere the button would open a QR code for
  another device, which is no way to meet a new player. Log in shows its button wherever WebAuthn
  exists, since a phone's passkey can sign in a laptop.
- Challenges live in memory, not a table, so loading the entry page never wakes the database.
- A full challenge store drops its oldest entry rather than refusing a begin.
- A counter going backwards refuses only accounts that have a password.

## How it was verified

Against this worktree's own code:

- `make check-fast`: passes.
- `make test-integration` on a private database (`uneasy_claude_mystifying_lalande_e965fa`):
  passes.
- 24 passkey integration tests (`handler/passkeys_integration_test.go`) drive the real endpoints
  and library with a software passkey written in Go
  (`handler/passkey_authenticator_integration_test.go`). They cover:
  - signup and login;
  - a taken name, before the device is asked and mid-ceremony;
  - a replayed and an expired challenge, for login and signup;
  - a ceremony finished on the wrong route or by another account;
  - a device that skipped user verification, at signup and at login;
  - a bad signature, a removed passkey, and a counter going backwards, with and without a password;
  - a signup answered with a passkey another account holds;
  - an account looping "add a passkey", and a login through a full challenge store;
  - the last-passkey rule, including two removals at once;
  - owner scoping of removal, and the reset link on a password-less account.
- Unit tests cover the challenge store (taken once, expiry, sweep, eviction, one per account,
  memory) and `cmd/server`'s `TestCredentialRoutesAreRateLimited` pins all seven credential routes
  behind the limiter.
- Each guard was broken in turn to check that its test fails. This round, every one went red:
  - one register ceremony per account;
  - eviction from a full store;
  - the account check on register-finish (now the only guard on that case: the library is handed
    the ceremony's own user handle);
  - user verification at registration and at login;
  - the clone warning, both ways;
  - the 409 for a signup with a saved passkey;
  - taking a challenge once, and its expiry;
  - the limiter on register/begin.

  The first round's guards also went red, and their code didn't change: the last-passkey check,
  the account lock, the removed-passkey check and the no-password message.
- The device check's time limit: Vitest goes red without it.
- `frontend/tests/e2e/passkeys.spec.ts` (3 tests) passes against this worktree's server on :8147,
  driven by Chrome's virtual authenticator.
- The rest of the e2e suite in `make check` was not run against this branch. No other spec drives
  the entry screen (none uses its labels); most sign in through the dev login route.
- Screenshots at 375px of the entry screen (both tabs, both sign-up forms) and Profile (a password
  player, a passkey-only player, then one who added a password), before on :8090 and after on
  :8147.

Not verified: Safari, the iOS passkey sheet, the home-screen app (which keeps its own login),
signing in a laptop with a phone's passkey over a QR code, and a slow connection. Both ceremonies
ask the server for a challenge between the tap and the Face ID sheet, and Safari may stop treating
a slow one as the player's own tap. These need a real iPhone; the checks are in
`docs/work/next/passkeys-on-a-real-iphone.md`. The iOS Simulator was tried, but it needs a full
Xcode install, which this Mac doesn't have.

## Behaviour changes to look at before merging

- The entry screen changes shape on any browser with WebAuthn: Log in gains a filled "Log in with a
  passkey" above an "or" rule, and the password Log in button becomes plain. Enter in the password
  field still logs in.
- On a device that can keep a passkey, Sign up shows only the name and "Sign up with a passkey";
  the password form is behind "Use a password instead".
- Profile's Account section has a Passkeys row for everyone; a password player sees
  "None yet" and "Add a passkey" (ruled not a prompt). The Password row reads "Not set" with Add
  for a passkey-only account.
- Log in's recovery line now reads "Can't log in? Request a reset." for everyone, where it was
  "Forgot your password?".
- `golang.org/x/crypto` moves from v0.55.0 to v0.57.0, pulled up by the WebAuthn library.
- Migration 067's down refuses to run while any account has no password: there would be no way in
  for it afterwards.
- Rolling back is unsafe once a passkey-only account exists. The previous build reads a missing
  password as an error, so those players would look logged out and couldn't sign in, while
  everyone else works. The way out is to roll forward with a fix, not back.

## Open questions for the owner

None. The five raised in review were answered on 2026-12-04 (above).

## Noticed, not fixed

- A rename doesn't reach the name stored with the passkey on the device, so the iOS sheet keeps
  showing the old name. Browsers now offer `PublicKeyCredential.signalCurrentUserDetails` to update
  it; not wired.
- When the server says a passkey was removed, the device keeps offering it. Browsers offer
  `signalUnknownCredential` to hide it; not wired.
- If the slow-connection check on an iPhone fails, the fix is fetching the login challenge before
  the tap. That wasn't done here because it would spend a credential-limiter request on every
  visit to the entry screen, shared with password login.
