# Prologue: shared case files for the slot rule and the marginalia cap

## What changed and why

Two rules were computed in Go and TypeScript and kept equal by comments saying "if you add a case, add it there too". The TypeScript slot table already differed by one case. Both now read one JSON case file, as `ranking_ladder_cases.json` already does (DEVELOPMENT.md, #415):

- `game/testdata/slot_outcome_cases.json` — the slot rule (make / take / ANY). Read by `TestClaimSlotOutcome` (`game/prologue_slots_test.go`) and by `slotOutcome` tests (`frontend/src/lib/prologue/choosing.test.ts`). It is the union of both tables: the TS-only case (a card whose `moved_round` is null) is in the file, and both suites pass it. A null `moved_round` decodes to 0 in Go, which is the "no round recorded" reading, so the one case is the same expectation in both.
- `game/testdata/marginalia_cap_cases.json` — the marginalia cap. Three tables (`cap`, `canAdd`, `roomOpens`), read by `game/prologue_marginalia_cap_test.go` and `frontend/src/lib/prologue/marginaliaCap.test.ts`. The Go and TS tables were identical case for case, so the file is their common set.
- The hard-coded `4` in `frontend/src/lib/components/phases/ShakeUpView.svelte` and `frontend/src/lib/assetRisk.ts` now reads `MAX_MARGINALIA` from `#lib/prologue/marginaliaCap.js`.
- The "mirrored … add it there too" comments are gone from both tests and both source files; each source comment is one line naming the shared file.

No behaviour changes. The constant's value is still 4 and every expected value is unchanged.

## How it was verified

- `make check-fast`: passes ("All checks passed!").
- `make test`: passes (`go test ./...`, all packages ok).
- Bite, one per shared table per runner, via `make bite`. Each changed one expected value in the JSON, confirmed the test passes on the unbroken file, fails on the broken one, and restores the file:
  - Go, slot: `"another holds it, made this round: ANY"` `any` → `take` — `TestClaimSlotOutcome` fails.
  - TS, slot: same case — `choosing.test.ts` `slotOutcome` fails.
  - Go, cap: `"card, Closing, 3 notes"` `true` → `false` — `TestCanAddPlayerMarginalia` fails.
  - TS, cap: same case — `marginaliaCap.test.ts` fails.
- Prettier was run on the two touched Svelte/TS files that my edits had broken (the base versions were already clean).
- Review follow-up: the marginalia loader now fails if any of its three tables is empty, and both Go loaders reject unknown JSON keys (`DisallowUnknownFields`). Bitten: emptying the `canAdd` table fails `TestCanAddPlayerMarginalia` with "canAdd table is empty"; changing `moved_round` to `moved_rnd` fails `TestClaimSlotOutcome` with `json: unknown field "moved_rnd"`. The TS marginalia loader has a `has cases` test per table.
- **Not run:** `make test-integration` and the e2e specs. This change touches only test files, JSON fixtures, comments and one constant (`4` → `MAX_MARGINALIA`, same value), and no handler, route or DB code. Nothing was run against a database.

## Behaviour changes to look at before merging

None intended. The one thing to check in review is that the TS null-viewer tests (`slotOutcome` with a `null` viewer, the spectator case) stay as TS-only tests after the table moved out. They are not in the shared file, because the Go function takes a claimer ID and has no nullable viewer.

## Open questions for the owner

None.

## Noticed, not fixed

- `game/main_character.go:88` (`pos < 1 || pos > 4`) and `handler/assets_marginalia.go:181` (`pos > 4`) are the same four slots, but outside this brief's file list. `handler/assets_marginalia.go:97`'s comment also says "max 4 total". Filed as `docs/work/next/marginalia-slot-limit-literal-4.md`.
- `make check-fast` prints two deadcode findings in `handler/prologue.go` (`autoResolveAfterRankingEntry` at line 1118, `enterPrologueRanking` at line 1126). They do not fail the target, and this change does not touch them.
- `frontend/src/lib/components/phases/prologue/StandingStrip.svelte:89` has a svelte-check warning (`state_referenced_locally`). Not touched.
