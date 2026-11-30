# Spread Rumors fixes (branch `spread-rumors-fixes-0126dc`)

Three tracker items from PR #165's findings, in one PR because they share files:
`spread-rumors-take-stand-in`, `rumors-after-choices-literal-dollar`, `spread-rumors-secret-text-quote`.

## What changed and why

1. **A stand-in's take on a make goes to the keep-assets winner.** `srCommitTakeConsent`
   (`handler/plan_spread_rumors_routes.go`) redirected the take to `AssetRecipientForPlan` only when
   the requester *was the preparer*. A Make Demands perform-steps winner asks instead of the
   preparer, so the redirect never ran and the assets stayed with the stand-in. It now redirects
   when the roll is a make and the requester acts for the preparer (`actsForPreparer`). On a mar
   the take stays with the asker. That also drops an old oddity: a preparer who owned the target
   asset on a mar was treated as the make's aggressor.
   `TakeConsent.svelte` named the asker as the one taking. It now names the recipient
   (`planActors(...).recipientID` on a make): "mel asks to take this asset from you, for kit", or
   "<x> wants to take…" when asker and recipient are the same, and "for you" when the viewer is the
   recipient (a keeper who is also the one asked). It reads the stored request's `result`, as the
   server does, and its comment cites the rulings and design principle 9. Its "If you disagree, the preparer
   picks again" now names the asker, since a stand-in, or on a mar the target owner, is who picks.
2. **`AfterChoices.svelte` showed a literal `$<PlayerName …/>`.** The "no asset to hide the source
   under" line is now markup with `PlayerName`. The picker's label stays text, with
   `playerName(...)`, because `CardPicker`'s `label` is a `string` and `CardPicker` is outside this
   piece's files; the session reshaping names in strings can take it.
3. **The hide-source secret's default text uses `curlyQuote`, not `%q`,** for both the preparer's
   own wording and the stand-in's ("<name> was the source of the rumor: …"). Old rows are untouched.

## How it was verified

- `make check-fast`: passed.
- `make test-integration` on a private database: passed (whole suite); the new tests are
  `TestSpreadRumors_TakeConsent_AStandInsTakeGoesToTheKeepAssetsWinner`,
  `…_AStandInWhoAlsoKeepsAssetsReceivesTheTake`, `…_AMarTakeStaysWithTheAsker`,
  `TestSpreadRumors_HideSourceSecretQuotesTheRumorAsTyped` (preparer and stand-in, a rumor with a
  typed `"` and a line break).
- **Each test bites:** with the Go fix reverted, the stand-in-take test fails (asset ends with the
  stand-in, 3 not 4) and the secret test fails for both wordings (`\"`/`\n` stored). With the two
  Svelte files reverted, 7 `standInLines.test.ts` cases fail (consent copy, literal `$<`, picker
  label, no-asset line). The two "stand-in also keeps assets" and "mar take stays" cases are
  guards: they pass before the fix too, and pin the behaviour the fix must not break.
- 375px screenshots on a private server (4 seats: ravi preparer, sol victim, mel stand-in, kit
  keeper), looked at in the pick step, the consent step as sol/mel/kit/ravi, and the hide-source
  step as mel/ravi/kit/sol (the preparer's, while a stand-in acts, was re-shot after review). Real flow: mel asked, sol agreed, the asset ended with kit.
- **Not run:** a live "for you" consent screen (unit test only), a live mar consent screen (the mar wording is pinned in the unit test only), the
  "no asset to hide under" line live (unit test only), e2e specs (none cover Spread Rumors take
  consent with a demand).

## Behaviour changes to look at before merging

- On a make, a keep-assets winner now receives a stand-in's take. Before, only a preparer's own
  take was redirected.
- On a mar the take now always stays with the asker. Before, a preparer who owned the target asset
  and took from themselves could be redirected to a keep-assets winner.
- The victim's consent line now has a ", for <recipient>" clause when the asker isn't the recipient.

## Open questions for the owner

- Do old hide-source secrets that stored `\"` / `\n` get a data fix? Filed in
  `docs/work/questions/old-hide-source-secrets-keep-escapes.md`.

## Noticed, not fixed

- `CardPicker`'s `label` is a string, so any label that names a player must use `playerName()` text.
  Letting it take a snippet would allow `PlayerName` there. It belongs to the names-in-strings work.
- The take-consent log lines ("asked X's consent", "consented to X's request") name the asker, which
  is right for who asked, but never say who the assets went to when that is a keeper; only the
  "took" line does.
