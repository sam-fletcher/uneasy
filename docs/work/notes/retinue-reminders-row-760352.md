# retinue-reminders-row-760352 — hand-over note

Branch `claude/retinue-reminders-row-760352`. Built from `docs/work/next/retinue-own-reminders-row.md`
(deleted here), ruled by the owner on 2026-12-04: on your own retinue, your reminders can't reach you →
a row that opens Profile at Notifications.

## What changed and why

**Your own retinue** (`RetinueView.svelte`): under the title, a tappable row when your `activity.reminder`
is `off` or `no_device`, whether or not the game waits on you. It is a `tapRow` (`tapRow.css`) with
`RowMark kind="arrow"`, since it opens something elsewhere. It starts with the warning mark (`ToneMark`,
the mark `Notice` draws for a warning), then the words in `--color-warning`, on one line: "Reminders are
off. Enable in your Profile". It links to `/profile#notifications`. `exhausted`, `scheduled` and `ready`
show nothing, because Profile can't change them (`exhausted` is the give-up, nobody's setting).

**Someone else's retinue** is unchanged: the line shows only while the table waits on them, as a warning
notice for `off`/`no_device` and a plain line otherwise.

The comment that called the line "suppressed on your own retinue… a scold" is rewritten: a warning appears
only where the viewer can act on it, and on your own sheet you can.

**Profile** (`routes/profile/+page.svelte`): the Notifications `<h2>` gets `id="notifications"`. Beyond the
brief's "anchor only", I also added a small `$effect` that scrolls to the `#hash` once `loading` clears.
Why: SvelteKit scrolls to a hash only when its element already exists at navigation, and this page draws
its sections after `loading`. Measured on the private server, the link arrived with `scrollY` 0 and the
Notifications heading about 480px down the 812px screen (it can be off-screen with a longer tables list).
With the effect, `scrollY` is 435 and the heading sits at the top of the screen. Reviewer: keep or drop.

**Guard:** the warning colour on the row carries `/* copy-keeps: own */`, which the `watchingColour` guard
asks for on any palette-token colour. The row is only ever drawn on the viewer's own sheet, so it is never
greyed in a watcher's copy.

## How it was verified

Against this branch's own code, on a private server (`:8192`, database
`uneasy_claude_retinue_reminders_row_760352`, dropped at the end of the run, see below).

- `make check-fast`: exit 0 (Go unit, lint, svelte-check, 3506 Vitest tests, Python guards, tracker check).
- `make test-integration` on the private database: all packages `ok`. No Go code changed; run because the house rules ask for it.
- Unit, `retinuePieces.test.ts`, a new describe with six tests: own + `off` shows the row; own + `no_device`
  shows it; it shows whether or not `isWaitedOn`; the mark comes first, the arrow last, and the words use
  `--color-warning`; `exhausted` / `ready` / `scheduled` show nothing; another player's retinue keeps the
  old rule (line only while waited on, no row).
  Mutation checks, both restored and re-run green: adding `exhausted` to the condition fails the absence
  test; dropping `isSelf` fails the other-player test.
- e2e against this worktree's server (`E2E_BASE_URL=http://localhost:8192`): `retinue_pieces.spec.ts`,
  `player_join.spec.ts`, `profile_tables.spec.ts`: 19/19. `make_introductions.spec.ts`: 8/8.
  Not run: the full e2e suite.
- 375×812 in the browser (a throwaway Playwright spec, deleted before commit; screenshots kept in the
  session scratchpad, not in the repo):
  - the row on your own sheet, reminders off, and with no device, measured 343×44px, the words 21px tall (one line);
  - bob's retinue while the game waits on him: the existing "No device set up for reminders" warning, unchanged;
  - the tapped row lands on `/profile#notifications` with the section at the top (see the Profile note above).
  Before (the same flows on `main`'s `RetinueView`, built from `HEAD`): own sheet has no reminder line in
  either state; the other-player warning is identical.
- Row removal: adding a device for the account (a fake push subscription through the API, since a real
  browser push permission can't be granted headless) did **not** remove the row from an open-then-reopened
  sheet on the same table page. After a reload it was gone. See "Behaviour changes" below.

Not verified: a real browser push subscription (the device was faked through `POST /api/push-subscriptions`);
Safari/iOS; the row at widths other than 375.

## Behaviour changes to look at before merging

- Your own sheet now shows a warning row when your reminders are `off` or `no_device`. Before, it showed
  nothing about reminders on your own sheet.
- Profile's Notifications section now scrolls to the top when reached by its `#notifications` hash.
- **Stale state after you change reminders in Profile.** Going Back to the table restores its page snapshot
  (`pageCache`), so the row still shows the state from before until the table re-fetches. In the run, the
  row kept saying "Reminders are off" after cadence was set to "Every hour" (state `no_device`) until a
  reload. Adding a device did not remove the row either until a reload. So: the row does **not** go away
  without a reload. The brief said to note this and not fix it; I haven't.

## Open questions for the owner

1. **The words are wrong for `no_device`.** The brief rules one wording for both states, "Reminders are off.
   Enable in your Profile". But `no_device` means reminders are on for the account and this browser has no
   device set up, so "off" is untrue there. The account default is "Once a day" (migration 048), so a new
   player with no device sees "Reminders are off" while Profile's "Remind me" reads "Once a day". Options:
   a second wording for `no_device` (e.g. "No device set up for reminders. Enable on this device in your
   Profile"), or the one wording as ruled. I built the one wording as ruled.
2. **Refresh after returning from Profile** (above). Fix it (re-fetch the table's state on return or on a
   device change) or leave it to a reload?

## Noticed, not fixed

- `reminderState` reports `off` only when `notify_cadence_hours` is NULL, i.e. when a player has chosen Off.
  A player who never touched the setting is `no_device` or `ready`, so `off` is rare in practice. Relevant to Question 1.
- The `pageCache` snapshot keeps `playerActivity` from before a Profile visit (above); the same snapshot
  would keep other server-owned state stale on Back, if anything there changes in Profile. Not checked.
- No committed e2e test covers the new row or the Profile scroll; the checks above were a throwaway spec.
  Worth a follow-up spec in `retinue_pieces.spec.ts` (tap the row, land on Notifications at the top).
