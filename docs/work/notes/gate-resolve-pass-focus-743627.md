# Gate plan-resolve and pass-focus on row state

## What changed and why
Two direct-API routes predated any row-state gate, so a raw call could start a second plan
while a duel's take waited, or advance the row under a plan still resolving (and battle costs
could then fall due on a stake). The UI never makes either call out of turn. Both now follow
`ComputeRowState`, as allowlists, so a row state added later starts shut.

- **`POST /plans/{id}/resolve`** (`handler/plan_resolution.go`): refuses with 409 unless the
  row state is `plan_pending` and names this plan. That covers another plan resolving, a plan
  that is not first in row order, a follow-scene turn still owed, an open roll, a battle cost
  and a replacement main character owed.
- **`POST /tables/{id}/pass-focus`** (`handler/turn.go`): refuses with 409 unless the row state
  is in `passFocusOpenStates`, which holds `post_scene_action` alone (the scene is over and the
  focus player owes only the pass). The route is the recovery for a dropped automatic pass, which
  happens from that state. The check sits in `requirePassFocusOpen`, after the existing "your own
  delay reveal is open" refusal so that message is unchanged.
- **`rowAdvanceBlockReason`** (`handler/turn.go`) now also holds the row while any plan is
  `resolving`. Behind the `/pass-focus` allowlist this cannot fire for that route, but the
  function is shared with `autoPassFocus` and the finale's own advance, so it should not lean on
  a gate that runs elsewhere.

**Lesson for the hand-over:** build gates as an allowlist of row states, never a blocklist. A
blocklist lets a state added later through silently; an allowlist starts it shut.

## Callers found, and what each needed
- **Frontend:** `passFocus()` in `frontend/src/lib/api/turn.ts` is defined and never called; nothing
  in the UI calls `/resolve`. Server code reaches the same logic through `autoPassFocus` and
  `kickoffPlanResolution`, neither gated, nor changed.
- **`cmd/plandriver` and `/api/dev/*`:** call neither route (`DevAdvanceRow` skips the gates by
  design). Unaffected.
- **e2e:** `ending_vote.spec.ts` passed focus from a seeded game with no scene run, and
  `helpers/make_demands.ts` `startTarget` and `make_introductions.spec.ts` `setup` called `/resolve`
  on the second plan of a row before the focus player had finished the turn between plans. They
  now run the scene and pass (refresh nothing), as `make_war.spec.ts` already did. Real play
  needs exactly that turn, so the old calls were using the hole.

## How it was verified
Against this worktree's code, on private databases (both dropped, server on :8171 stopped):
- `make check-fast`: passes.
- `make test-integration`: passes (handler package 206s).
- **New tests bite.** `handler/gate_resolve_pass_focus_integration_test.go`: raw `/resolve` while
  another plan resolves, out of order, and with a follow-scene owed; raw `/pass-focus` in
  `plan_resolving`, `scene_setting`, `scene_active` and `plan_pending`, plus a control that the
  one open state still passes; and `rowAdvanceBlockReason` with a resolving plan. With the three
  gates disabled every refusal test failed (three on `/resolve`, four `/pass-focus` cases, the block-reason one); restored, all pass.
- **e2e** against `E2E_BASE_URL=http://localhost:8171`: `play_steps`, `plan_rows`, `propose_duel`,
  `make_war`, `scenes`, `ending_vote`, `chat`, `clandestinely_liaise`, `make_demands`,
  `make_introductions`, `public_record`, `reaim`, `seek_answers`, `spread_propaganda`,
  `spread_rumors`, `exchange_courtiers`, `propose_decree`, `host_festivity`, `main_event_seed`:
  176 passed in one run, after the three e2e fixes above. (The first run, before them, failed 17,
  all in those three places.)
- Not run: the rest of the e2e suite (specs that call neither route), and no manual browser look,
  since no screen changed.

## Behaviour changes to look at before merging
- `/pass-focus` is now refused from `scene_setting` and `scene_active`: a focus player can no
  longer pass without playing their scene, and cannot pass while a scene is running. Nothing in the
  UI did either. If the owner wants a pass-without-a-scene recovery, add `scene_setting` to the list.
- `/pass-focus` is refused in `await_delay_reveal` for an uninvolved focus holder too. Before, they
  could pass and the row stayed held; now nobody passes until the reveal settles.
- `TestEndingVote_OpeningIsIdempotent`: the second pass over an open vote is now a 409 (the table is
  in `await_endgame_vote`) rather than a 200 that did nothing.
- Tests rewritten because they relied on unreachable boards (each says why in a comment):
  four `TestReAim_*` tests destroyed every main character before resolving, which holds the table in
  `await_main_character_choice`, and set a target `resolved` where `cancelled` makes the same point
  without owing a follow-scene; `resolveOnADepletedBoard` takes the kickoff without the gate for the
  two that need the depleted board. `TestFocusPassLog_PassFocus_NamesSkippedPlayers` goes through
  refresh-assets' automatic pass for the same reason (a player with no peers has no main character).

## Open questions for the owner
- **May a focus player pass without playing their scene?** `/pass-focus` now opens from
  `post_scene_action` only, so no. Allowing it is one line in `passFocusOpenStates`. Filed as
  `docs/work/questions/pass-focus-only-after-scene.md`.

## What a stuck advance recovers through
`autoPassFocus` moves the marker before it tries the row advance. If the advance then fails, or is
held (unpaid battle costs, open surrender claims, the vote just opened), focus has already moved and
the old holder has nothing to retry. The new holder cannot call `/pass-focus` at once either: the
table is in `await_battle_cost`, `scene_setting` and so on. The advance is re-run when the new
holder's turn ends, either by their own `autoPassFocus` (prepare-plan or refresh-assets) or by
`/pass-focus` from `post_scene_action`. The ending vote's resolution and an Explosive Finale's
row 13 (`finaleTerminalAdvance`) perform their own advance. `/pass-focus` itself now recovers only a
pass that never moved the marker. The comments on `autoPassFocus` and `rowAdvanceBlockReason`, and
the `advance_error` text ("it will retry when the next turn ends"), say so.

## Noticed, not fixed
- `PreparePlan` and `RefreshAssets` consult no row state either and end the turn through
  `autoPassFocus`. Filed as `docs/work/next/gate-prepare-plan-and-refresh-assets.md`; not verified
  by a failing test yet.
- `autoPassFocus` has no row-state check of its own; it relies on its two callers' gates.
- Races on both routes (two reads outside a transaction, a double `OnResolve`, two concurrent
  passes, `/resolve` as a retry): pre-existing, filed as `docs/work/next/resolve-and-pass-focus-races.md`.
