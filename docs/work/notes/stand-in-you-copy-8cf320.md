# Stand-in "you" copy — hand-over note

Item: `next/stand-in-you-copy.md` (from the 2026-12-08 "you" audit). All six cases were
real; each is fixed and pinned in `plans/standInLines.test.ts`.

## What changed and why

Where "you"/"your" named the preparer on a screen read by a Make Demands stand-in (the
perform-steps winner) or anyone else, the copy now names who it means. The preparer's own
screens keep the second person.

| Case | Before (to the stand-in) | After |
|---|---|---|
| Spread Propaganda mar picker (`propaganda/PickOptions.svelte`) | "A peer leaves **your** retinue…", "Keep **your** head down…", "…**your** laughable ideas… break **yourself**" | the `summary` wording ("the preparer's retinue", "they break one of their own assets"). The picker uses the labels only when the viewer is the preparer choosing (`amChoiceActor && scene.isPreparer`), as the Seek and Rumors panels do |
| Spread Propaganda make (`propaganda/CreateArtifact.svelte`) | heading "Your message sets society ablaze"; no word on who gets the artifact | "ravi's message sets society ablaze"; "The artifact goes to <keep-assets winner, or you>." from `planActors(...).recipientID`, as `decree/Enact.svelte` does. The server hands it to `AssetRecipientForPlan` (`handler/plan_spread_propaganda.go`) |
| Exchange Courtiers buffet (`courtiers/shared.ts`, `EC_BUFFET_TABS`) | "You take the targeted peer", "how much you beat/missed", "They break one of your assets" | third person, and "The targeted peer goes to the preparer, or to whoever keeps the plan's assets." The Messy line is word for word the make list's own `neutralDesc` |
| Chronicle Histories Make tab (`histories/shared.ts`) | "equal to your result" | "equal to the dice result" (Seek's and Rumors' wording) |
| Liaise Things We Share (`liaise/ThingsWeShare.svelte`) | empty "Look at secret" picker: "Your partner has no assets with secrets you can't already read" | for the stand-in (`seats.actingForPreparerSeat`): "<partner> has no assets with secrets <preparer> can't already read" |
| Liaise Things We Share ends note (`liaise/ThingsWeShare.svelte`, found in review) | "When you have both chosen…" — reads as one person making two choices | for the stand-in: "When both sides have chosen…" |
| Liaise Secrets We Keep (`liaise/SecretsWeKeep.svelte`) | lead "Each of you picks one of your own assets…" and ends note "When you have both kept a secret…" above "You hold ravi's side" | for the stand-in: "Each side of the meeting picks one of its own assets…" and "When both sides have kept a secret, Things We Share begins." |

Also: `tests/e2e/helpers/clandestinely_liaise.ts` found the Secrets We Keep section by the
old lead sentence ("picks one of your own assets to hold the secret"), which the stand-in no
longer reads. It now matches the part both versions share ("own assets to hold the secret of
this meeting"). Without this the existing `perform_steps` Liaise e2e would have failed.

## How it was verified

Against this branch's code:
- `make check-fast` passes (Go, svelte-check, lint, prettier, full Vitest: 3967 tests).
- New cases in `standInLines.test.ts` render every seat, with and without the demand (each seat draws its own
  screen, or a copy of the first one to act, as in play; Liaise also covers the stand-in who is the partner, before
  and after their own seat has acted)
  (propaganda mar and make, Liaise keep and share) or the shared buffet text itself (a buffet is
  closed in the server render, and is the same words for every seat). With the six source
  files reverted, the new tests fail; restored, all pass.
- Playwright against a private server and database (`:8183`): `spread_propaganda`,
  `exchange_courtiers`, `chronicle_histories`, `clandestinely_liaise`, `prep_copy`,
  `make_demands` — 78 passed.
- 375px before/after shots as the stand-in (bob; alice preparer, bob perform-steps, alice
  keep-assets), and the preparer's own screen with no demand, from a "before" build and an
  "after" build on the same game recipe. They are on the PR.

Not verified:
- The empty "Look at secret" picker as a stand-in *in a browser*: the partner has always just kept a secret
  to get there, so the picker is never empty in a played game. The unit test renders that state;
  no screenshot.
- `make test-integration` was not run: no Go changed.
- The Courtiers buffet on the *preparer's prep form* sits below the fold in the shot; its text is
  covered by the unit test of the shared constant.

## Behaviour changes to look at before merging

- The Courtiers "What can happen?" is now third person for **everyone**, including the preparer
  on their own prep form (`courtiers/PrepForm.svelte:188` draws the same tabs). I did not keep a
  second-person copy for the preparer: the Trade tab on that same form already says "the preparer",
  and one set of words is what the other plans' buffets do. Say so if you want the preparer's
  form to stay "you".
- "The targeted peer goes to the preparer, or to whoever keeps the plan's assets." replaces
  "You take the targeted peer." — a buffet is static, so it names both possible receivers
  rather than guess.
- The Histories Make tab reads "the dice result" for the preparer too.

## Open questions for the owner

None new. `questions/stand-in-writes-in-first-person.md` (what a stand-in writes in the
preparer's voice) is untouched.

## Noticed, not fixed

- Liaise "Look at secret" lists the partner's assets by what the **viewer** can already read
  (`hasUnknownSecret`), while the server grants the secrets to the **preparer's seat** and the stand-in's
  new empty message names the preparer. Filed as `next/liaise-look-at-secret-filter-reader.md`; it
  touches hidden information, so it is not fixed here.
- `AssetCreationForm`'s placeholder "Name your new asset…" is second person and is shown to a
  stand-in creating the artifact; it addresses the person typing, so I left it.
