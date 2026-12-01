# Asset creation form: no preview card, a gold sub-heading, plain labels

Builds `docs/work/next/asset-creation-form.md` (ruled 2026-12-01, round 17). The item is deleted in this PR.

## What changed and why

- **The preview card is gone** from `AssetCreationForm.svelte`. Its dashed empty slot looked pressable, and once filled it repeated the name and the note. The two suggestion pickers are the form.
- **A sub-heading names the new piece:** the type glyph (`AssetTypeIcon`, 16px, deep gold) then "New peer" / "New holding" / "New artifact" / "New resource", in the house `.sub-heading` recipe (`shared/subHeading.css`, now imported here). It is a `<p>`, not an `<h3>`: the main-character panel's test requires that screen to have no heading of its own (its step heading is the one heading).
- **Plain labels:** the defaults are "Name" and "First marginalia", drawn at 14px secondary with no number. Callers with their own words keep them (the Closing's "The title, in your words").
- **`fixedName`** draws a decided name as plain 16px upright text under the sub-heading, in place of the name field, and sets the form's `name` to it. Make Introductions' arrival (make step and delayed) passes the pre-roll's draft name.
- **`heading={false}`** drops the sub-heading. The Prologue claim sheet passes it, because its step title already names the asset. Its step titles gain the type glyph in front of the words: the asset step's, and each card step's (mine, or a take with a named holder).
- **Callers:** Arrival drops its "1 · Name" and "2 · First marginalia" and takes `fixedName`; Enact drops "1 · Name the resource" (the default "Name" now applies); the others use the defaults. The Closing keeps its own labels.
- **`marginaliaTile.css`:** nothing removed. The preview was the only user of nothing in it: `.m-tile` and `.m-tile.empty` are still used by `RetinueView`, `ShakeUpView` and `HelpContent`. Only the header comment that named the preview changed. `AssetCreationForm` no longer imports it.
- **Tests:** `retinue_pieces.spec.ts` asserts the preview is gone and the heading is gold; `make_introductions.spec.ts` reads the name from `.acf-fixed-name` and waits for the new sentence.

## How it was verified

- `make check-frontend` (svelte-check: 0 errors) and `make test-frontend-unit` (2987 pass). The first full run failed one test (the main-character panel's no-heading rule), which is why the sub-heading is a `<p>`.
- Before and after screenshots at 375px of the six screens in the item, taken with throwaway Playwright specs (not committed) against two servers: `main` (17e1dc5c) and this branch. Each was opened and read. The watcher's copy (alice seeing bob's arrival form) was checked too: the sub-heading greys there, as the `[data-watching='true']` rule sets `--color-text-gold` to the parchment.
- E2e, against this branch's own server: `retinue_pieces`, `make_introductions`, `prologue_claim`, `prologue_screens`, `spread_propaganda`, `propose_decree`, `host_festivity`. 46 tests, all pass.
- The two changed e2e assertions bite: the copied specs fail against `main` (the retinue test on the preview card, the arrival test on the `.acf-fixed-name` text), which is the before run below.
- `make test-integration` on a private database. No Go code changed.

**Not run against this code:** the full e2e suite (only the specs above); `drive-plan`'s own tools (the screenshots came from throwaway specs that reach the same states through the spec flows and the dev seed); and no real-device check.

## Behaviour changes to look at before merging

- **Arrival's sentence** is now "Describe each newcomer — every one needs a marginalia." with the "(N left)" count after it, as the item says.
- **The delayed arrival's sentence** changed too, and the item does not say how. It now reads "They have finally reached court. Describe them as they arrive." (the name, which is now on the form, is gone from it). See the first open question.
- **Take steps keep their title colour** (text, not deep gold), so their glyph is text-coloured too. The item asked for "the title's deep gold"; a take title is not deep gold on `main` either. See the second open question.
- **The Closing** now shows a "NEW PEER" sub-heading under its "Claim a title" chips.
- **Every default label** in a form is "Name" and "First marginalia" (was "1 · Name" and "2 · First marginalia"). The `Name your new asset…` placeholders are unchanged, so `propose_decree` and `spread_propaganda` still find their fields.

## Open questions for the owner

1. **The delayed arrival's sentence.** The item settles the make step's sentence, not the delayed one. I wrote "They have finally reached court. Describe them as they arrive." Is that the wording?
2. **Take-step glyph colour.** Should a take step's glyph be deep gold like the other step titles, which would mean recolouring the take title too? I kept it with the title.

## Noticed, not fixed

- `phases/prologue/ClosingStage.svelte` and `phases/prologue/PrologueHelp.svelte` each redeclare `.sub-heading` locally, against the shared recipe. The `lobbyShakeupEnd` test guards only `LobbyView` and `ShakeUpView`, so it does not catch them.
- `ShakeUpView.svelte` and the other `.m-tile` users are unchanged; the tile CSS itself waits for the `asset-card` item.
