# Make Demands: the demander reads what their choices make, not what their steps uncover

Branch `claude/demander-secrets-e9155f`. Item: `make-demands-who-reads-secrets` (deleted).

## What changed and why

The owner's 2026-12-06 ruling (principle 9, "What the demander knows"): a perform-steps
winner (the "stand-in") reads a secret their own choice puts on the preparer's asset; a
secret uncovered by a break or reveal they direct goes to the preparer.

- **Liaise's Secrets We Keep.** `clKeepSecretInTx` stores the typist as the author and, when the
  seat is someone else's, grants the preparer with `AddSecretVisibility` (as Spread Rumors'
  hide-source already did). Both can read it; only the preparer gets the blue dot. The
  grant is in the same transaction as the secret and the "already kept" guard, so a double
  tap is a 409 that leaves nothing behind. The visibility-grant event goes out after the commit.
  A player writing their own seat is unchanged.
- **Breaks and reveals.** The break helpers took one `tornBy` id for four jobs. They now take a
  `breaker{Player, ChosenBy}`: `Player` is the stored `torn_by` and who reads the secrets;
  `ChosenBy` is who the tear's news skips and whose break the destruction post's severity
  counts. `ownBreak(id)` is the old behaviour (every caller with no stand-in);
  `breakerFor(plan, actor)` makes the preparer the `Player` for a stand-in. Wired at the six
  steps in the item: Propaganda break-yourself, Rumors break-target (on a make only; on a mar the
  actor is the asset's owner in their own role), Seek Answers break-resource and
  reveal-secret, Exchange Courtiers riposte, Chronicle make-step. Chronicle's mar, Liaise's
  look/break, Festivity, Make Introductions, War and the Shake-Up pass `ownBreak`.
- **Which build.** The coordinator's proposal, not the fallback: `torn_by` is the preparer, and
  the news skips the stand-in. `asset_news.go`'s "a tear is its breaker's" got the stand-in
  exception, and it was clean: `recordAssetNews` already took the actor as its own argument. Owner
  question filed (`questions/make-demands-tear-record-and-news.md`); the fallback is one line.
- **Copy.** The stand-in's Secrets We Keep box said "Only <preparer> can read it"; it now says
  "Only you and <preparer> can read it". Spread Rumors' hide-source screen never said who reads
  the secret, so it is unchanged. The Seek Answers reveal picker is unchanged (it lists every
  asset with secrets for a non-preparer; the server's forfeit check counts the preparer's reads,
  which is now who learns).

## How it was verified

- New `plan_make_demands_standin_secrets_integration_test.go`: one test per step in the item
  (six), driven as a stand-in with a third player's secret on the asset. Each checks who
  reads it, `torn_by`, and who gets unseen-news rows. Plus Liaise: both read and only the
  preparer is told (the preparer's seat had written nothing, which is a game parked
  mid-Liaise), a double tap leaves nothing behind, the demander who is also the partner, the
  preparer's own secret unchanged, and a no-demand break. Two more pin the carve-outs while a demand is active: Spread Rumors' mar (the stand-in owns the target asset and breaks in their own role) and Chronicle's mar, where the breaker keeps the secrets (swapping `ownBreak` for `breakerFor` on either path makes them fail).
  All fail on the old code (the Liaise ones with `clKeepSecretInTx` reverted, the break ones
  before the helpers changed) and pass now.
- Four existing stand-in tests that pinned the old shape were flipped: `..._BreakYourselfBreaksThePreparersAsset`,
  `TestLiaise_KeepSecret_AStandInsWordsAreTheirsAndThePreparers` (renamed),
  `TestLiaise_PerformStepsWinner_DrivesWholeLiaison` and `TestSeekAnswers_PerformStepsWinnerDrivesMakeList`.
  The `asset_effects` tests only changed to the new helper signature. No other existing test changed.
- A Vitest case for the stand-in's privacy line (fails on the old copy).
- `make check-fast`; the full `make test-integration` on a private database; the Liaise,
  Liaise secret-text and Seek Answers e2e specs (22) against this branch's own server.
- Screenshots at 375px, before (`main`) and after, on one database: the stand-in's box, the
  preparer's retinue (the blue dot appears), the stand-in opening the preparer's asset (they
  now read the text; before: "1 secret, hidden from you"), and the Seek Answers picker as the
  stand-in (unchanged).
- Not run: the rest of the e2e suite; a real browser pair live over WebSockets for the
  new `secret.visibility_grant` event (the unit/integration tests cover the server side).

## Behaviour changes to look at before merging

- **Deploy.** No migration, no change to stored `resolution_data`, no payload change: a tab on the old
  code sends the same keep-secret request. Secrets stand-ins already wrote under the old
  shape (authored by the preparer's seat) stay readable by the preparer only; there is no
  backfill. A game parked mid-Liaise with a stand-in finishes on the new code.
- A stand-in who broke or revealed before this change keeps whatever they were granted;
  nothing is revoked.
- The log lines are untouched on purpose (`secret.written` still names the seat; break and reveal
  lines still name the stand-in). `make-demands-log-at-whose-demand` rewords them. One
  consequence until then: Seek Answers' "<stand-in> learned the secrets of …" now names someone who
  didn't.

## Open questions for the owner

- Is the torn-by / tear-news choice right? Both halves are unruled (only the secrets grant is). The question also covers Liaise's Things We Share "break your peer" by a stand-in, which still uses the seat for everything (`choice.PlayerID`), so its tear news skips the preparer, not the stand-in. See `questions/make-demands-tear-record-and-news.md`.
- Should the Retinue's "YOURS" label on a secret mean "you wrote it" on someone else's asset? A stand-in who typed the preparer's Liaise secret now sees it labelled "Yours" on the preparer's asset, because they are its author (Rumors' hide-source already did this).

## Noticed, not fixed

- `announceSecret` still sends `author_id` = the seat (and the `secret.written` line names the seat), while the stored author is now the stand-in. Left for the "At whose demand" log item.
- `performStepsWinner` returns 0 on a database error, so on a transient error `breakerFor` falls back to the caller and the stand-in would be granted the secrets. Rare, and it matches the existing helper's behaviour; not changed.

- The default Liaise secret header reads "Met rowan's rowan's main character" when the meeting
  peer is a main character named "<name>'s main character" (the seeded dev games; real peers are
  named by their players, so likely only a seed artefact). Not checked against a real game.
- `plan_make_demands_standin_integration_test.go`'s
  `..._StandInHideSourceSecretIsReadableByThePreparerOnly` is named for the preparer only but
  asserts the winner reads it too; the name is stale.
