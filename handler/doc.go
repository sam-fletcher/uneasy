// Package handler implements the Uneasy HTTP API: request parsing,
// authorization, persistence via db/gen, and WebSocket broadcast via hub.
// Game rules themselves live in the game package; handlers are the
// imperative shell around that functional core (see
// adr/TESTABILITY_AND_ENGINE_DECOUPLING_PLAN.md).
//
// The package is large (one of the biggest in the repo) but organized by a
// consistent file-naming convention rather than sub-packages, so that
// grep-by-prefix and your editor's fuzzy-file-open both work as navigation.
// Rough map, in the order a player would hit these phases:
//
//   - accounts.go, sessions.go, password_resets.go, passkeys.go — signup/login/auth,
//     including passkeys (WebAuthn) beside name-and-password accounts,
//     independent of any one game.
//   - tables.go, dev.go, config.go — creating/joining a table; dev-only
//     seed/login shortcuts gated behind UNEASY_DEV.
//   - dev_assets.go, dev_crown.go, dev_prologue.go — the /api/dev/* seeds that
//     take a test to a state: an asset taken, a monarch seated, the middle of
//     the Prologue.
//   - table_title.go — what a table's title names in the Main Event;
//     seen_markers.go — a player's "new to me" markers: read for the caller, and saved for the rankings and tones.
//   - prologue*.go — the Prologue phase (card picks, points ranking, closing).
//   - phases.go, turn.go, row_state.go, wait_state.go — cross-phase
//     bookkeeping: which phase/row a game is on and who it's waiting on
//     (ComputeRowState / ComputeWaitState feed the frontend's "Waiting On"
//     bar and phase gating).
//   - scenes.go, plan_scenes.go — scene setup/detail shared by all phases;
//     scene_ideas.go — the ideas the setup form offers (they never fill a box);
//     scene_waits.go — who a turn scene waits on, and the buttons that say a
//     player is finished.
//   - assets*.go, asset_effects.go, asset_suggestions.go, asset_news.go — the
//     asset/marginalia/secret data model shared by every phase, and the "new"
//     dot on changed assets; secrets.go — the one door every new Secret goes
//     through.
//   - rolls*.go, dice_roll_guard.go — dice roll creation, staging, and the
//     one-open-roll-per-game invariant; roll_seen.go — which player has seen
//     which roll's dice.
//   - plan_contract.go, plan_registry.go, plan_access.go,
//     plan_validation.go, plans.go, plan_resolution.go, eligibility.go,
//     demands.go — the shared PlanHandler contract (see game/plan.go for the
//     pure metadata types) plus the generic plan lifecycle that isn't
//     specific to one plan type: plans.go creates/lists/checks eligibility,
//     plan_resolution.go resolves/choice/completes. Lifecycle pieces that plans share:
//     plan_after_writes.go (what a transaction's writes owe the
//     table), plan_announce.go (the save that announces a plan's change),
//     plan_lock.go (one transaction for a plan's overlapping requests),
//     plan_aftermath.go (the sentences that end a closing post), and
//     plan_reaim.go (re-aiming a plan whose target is gone).
//   - plan_<name>*.go — one (or a few) files per one of the 12 Main Event
//     plans, each implementing PlanHandler, except the shared files named above.
//     plan_preroll.go is shared by Spread Propaganda and Spread Rumors. Multi-file plans split by
//     concern, e.g. plan_host_festivity.go (contract) /
//     _options.go (host spoils/guest IOUs) / _routes.go (HTTP routes).
//     No shared file uses what a plan's file declares: general code goes in a
//     shared file, and shared code asks a plan through a capability
//     (plan_links_guard_test.go, which lists the exceptions).
//   - late_arrivals.go — a newcomer whom a Make Introductions mar delays: the
//     arrival is put on a later row, which waits for it. Not a plan; it has its
//     own table.
//   - shake_up*.go — the Shake-Up phase: round/roller lifecycle
//     (shake_up.go), roll open/finalize (shake_up_rolls.go), the
//     announce/adjust/pass/commit "pay or abandon" spend flow
//     (shake_up_pay_abandon.go, see docs/decisions/adr-008-shake-up-spend-commitment.md),
//     and take/break/bump/claim-title effects (shake_up_effects.go).
//   - monarch.go, wars.go, laws_rumors.go, reveals.go, ranking.go,
//     rankings.go, endgame.go, tone.go — later-game and cross-plan
//     mechanics (succession, war state, decree/rumor records, secret
//     reveals, standings, ending a game, table tone settings).
//   - wars_costs.go (the cost of battle) and wars_join.go (who may join a war,
//     and when); demands_held.go (a counter-demand held for your next
//     preparation). Each outlasts the plan it came from.
//   - ended.go (once a game has ended nothing in it changes), ending_vote.go
//     and finale.go (the endgame vote and Explosive Finale),
//     ranking_latest.go and ranking_projection.go (the last rank update, and
//     what the next one would do).
//   - move_*.go, outbox.go — a player's moves: a move sent twice lands once
//     (move_requests.go, move_step.go); which write routes are moves
//     (move_routes.go); what a move does to its reminders (move_ends_mute.go);
//     the outbox a request's work is kept in until it is done (outbox.go).
//   - mute.go, reminder_ladder.go, reminder_restart.go, player_activity.go —
//     reminders and mutes: a table's and the account's, the turn reminders'
//     ladder, the Profile's restart row, and the "last here" line in the
//     Retinue header.
//   - posts.go, system_posts.go, record.go, ws.go, notify.go,
//     push_notifications.go, push_subscriptions.go — the unified chat/
//     action-log feed, its WebSocket event types, and web-push delivery.
//   - chat_post.go (a post as its poster's page is sent it), mentions.go
//     (chat pings and named assets), log_assets.go and log_quotes.go (the
//     markup of a log body), demand_log.go (how the log words a Make Demands
//     perform step), tx.go (the one way a handler opens a transaction that may
//     announce anything).
//   - push_at_once.go (the two pushes no wait causes) and push_wording.go
//     (what a push says).
//   - feedback.go — in-app feedback form submission.
//   - render_crash.go — a browser's report of a render crash a boundary caught.
//   - routes.go — Mount, the HTTP route table, and the RouteConfig it is given.
//   - helpers.go, respond.go — small generic helpers (JSON response
//     writers, field parsing) used throughout the package; read_failed.go —
//     a failed read answers 500, never "no such row"; player_names.go — a
//     per-request cache of player rows.
//
// helpers.go and respond.go have no dependency on anything else in this
// package, so they're the safe starting point if this package is ever
// split into real sub-packages.
package handler
