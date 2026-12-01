# Gate prepare-plan and refresh-assets; close the resolve and pass-focus races

Extends the shape of `gate-resolve-pass-focus-743627`: gates as allowlists of row states, so a
state added later starts shut.

## What changed and why

**1. `prepare-plan` and `refresh-assets` are gated on `passFocusOpenStates`.** Both end the focus
player's turn (they call `autoPassFocus`), but neither asked `ComputeRowState` anything, so a raw
call from a resolving plan, a roll or a scene not yet played reached the row advance `/pass-focus`
was already shut against. `requireTurnEndOpen` (`handler/turn.go`) is the one check, shared with
`/pass-focus`; the allowlist is still `post_scene_action` alone. It sits **after** each route's own
validation and before anything is written. That order is deliberate: a refusal that names its own
reason (a delay reveal still open, the endgame vote, the Explosive Finale's choice, a bad
request body) keeps saying it, and the gate catches every other state. Gating first made those
messages all read "once your turn's scene is over".

**2. The kickoff's status flip is pending-only.** New query `SetPlanResolvingIfPending`
(`UPDATE ... WHERE status = 'pending'`, `:execrows`). `startPlanResolution` runs `OnResolve` only
if it made the flip, else returns `errPlanAlreadyStarted`:

- `/resolve` answers **409** on it;
- the auto-kickoff goes through `kickoffPlanResolution`, a thin wrapper that treats the same loss
  as a no-op (nil roll, nil error). Row state recomputes as for any kickoff.

The one-open-roll index (migration 035) only catches plans whose kickoff makes a roll; this closes
Make War and the others that resolve at kickoff.

**3. The focus move is conditional on the holder.** New query `MoveFocusPlayer`
(`WHERE id = $ AND focus_player_id = $from`, `:execrows`). `/pass-focus` answers **409** on zero
rows; `autoPassFocus` returns nil and logs at info (someone else already ended the turn). Either
way the loser logs no pass and does not advance the row. Added to `shakeUpStateWrites` so the log
guard watches it like `SetFocusPlayer`.

**4. `/resolve` as a retry: unchanged.** Written up as
`docs/work/questions/resolve-retry-route.md` (atomic kickoff vs. dropping the retry job), with a
recommendation (drop it; atomic only if an `OnResolve` ever fails). Only the doc comments that
claimed a retry were corrected (`ResolvePlan`, `startPlanResolution`).

**5. Every caller that prepared straight from a seed now plays a scene first.**

- `cmd/plandriver`: `playTurnScene` (POST `/scenes`, `/end-scene`) for each preparer, including
  Make Demands' two turns. `docs/DEVELOPMENT.md` says so.
- e2e: a new `helpers/turn_scene.ts` (`playTurnScene`, a no-op if the scene already ran) used by
  the helpers and specs that prepared with none: `propose_duel`, `host_festivity`,
  `clandestinely_liaise` and `make_demands` helpers, and the specs `make_introductions`,
  `clandestinely_liaise`, `reaim`, `propose_duel`, `spread_rumors`, `chat` (x2), `table_shell`,
  `make_demands`, `finished_lines`. `chat.spec.ts`'s plan-scene test now picks the plan's header
  by name, since the turn scene is in the feed too.
- Integration harness: `planLifecycle.prepare` calls `finishTurnScene`, which writes the scene
  rows directly (no log lines, so tests that count posts are unaffected) from `scene_setting` or
  `scene_active` only. A test that means to prepare from any other state still meets the gate. A
  few tests that post to the route directly call it themselves.
- `/api/dev/*` and `gametest`: call neither route. No change.
- The frontend never calls either route out of `post_scene_action`.

## How it was verified

Against this worktree's code, on private databases (`uneasy_claude_gates_and_races_b21d3a` for
the Go suites, `uneasy_gates_e2e` behind a server on :8183; both dropped, server stopped):

- `make check-fast`: passes.
- `make test-integration`: passes (handler package 334s).
- **New tests bite.** `handler/gate_prepare_and_races_integration_test.go` was written first and
  run against the unfixed code: every refusal case (prepare and refresh from `plan_resolving`,
  `scene_setting`, `scene_active`) got 201/200, the second kickoff ran (8 of 8 concurrent callers
  started the plan, 8 "resolving" lines), concurrent `/resolve` gave `200 200 409 200 200 200`,
  the stale `autoPassFocus` moved and advanced twice, six concurrent `/pass-focus` all got 200.
  With the fixes all pass, also under `-race`. Re-checked on the final code by switching the two
  gates, the pending-only flip and the conditional move off: all eleven tests fail (the six
  refusal cases, both kickoff tests, the `/resolve` race, the stale pass, the concurrent pass);
  restored, they pass.
- **e2e** against `E2E_BASE_URL=http://localhost:8183`: the whole suite, 281 tests: 280 passed, 1 failed once and passed on rerun
  (`spread_rumors_open_blank`, below). The brief's seven (`play_steps`, `plan_rows`, `scenes`,
  `propose_duel`, `make_war`, `ending_vote`, `make_introductions`) pass together, 56 tests, and
  so do all the specs the caller sweep touched (`chat`, `table_shell`, `reaim`, `spread_rumors`,
  `clandestinely_liaise`, `make_demands`, `finished_lines`, and the helpers behind
  `host_festivity`, `exchange_courtiers`, `chronicle_histories`, `propose_decree`).
- **plandriver**: `go run ./cmd/plandriver setup propose_duel -base http://localhost:8183` seeded game 724 and
  prepared `propose_duel #605` as alice on row 6 (output in the PR). `make_demands` (two
  preparers) and `make_war` (no row) ran the same way.
- `spread_rumors_open_blank` is flaky under load, not because of the gate: with `--repeat-each=12
  --workers=6` it failed 6 of 12, the server log shows every one of its prepares answered 201 and
  no 409, and the spec reads `/plans` right after the panel closes, so it can read before the
  POST lands. I did not run that on `main`.
- Not run: no manual browser look, since no screen changed.

## Behaviour changes to look at before merging

- `prepare-plan` and `refresh-assets` now answer 409 from `scene_setting`, `scene_active`, and
  any state a plan, roll, cost or vote holds the table in. Nothing in the UI called either from
  there. The same open question as `/pass-focus`: **may a player prepare or refresh without
  playing their scene?** `docs/work/questions/pass-focus-only-after-scene.md` now says it covers
  all three routes (they share one allowlist).
- A request refused for its own reason (400, or the specific 409s) still gets that reason before
  the gate. A request that is valid but out of turn gets the gate's line.
- A `/resolve` that loses to the auto-kickoff is now 409 where it used to start the plan twice.
- `autoPassFocus` that finds the marker already moved returns nil without logging a pass.

## Open questions for the owner

- `docs/work/questions/resolve-retry-route.md`: atomic kickoff, or drop the retry job.
- The scene-skipping question above (existing file).

## Noticed, not fixed

- `handler/row_state.go` (another session's file) has a stale comment on `broadcastRowState`:
  "clients can retry via the /resolve endpoint" after a failed kickoff. It cannot (see the
  question file). I left it; its fix belongs with that file's owner, or with the answer.
- The "Decisions" entry that keeps `resolve` as a recovery route should change if the owner picks
  option B.
- `spread_rumors_open_blank.spec.ts`'s race (above) wants a poll on the plan, not a single read.
- A failed `OnResolve` still leaves the plan `resolving` with nothing done; no route recovers it.
