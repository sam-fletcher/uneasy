-- sqlc query file for plans and plan tokens.

-- ── Plans ────────────────────────────────────────────────────────────

-- name: CreatePlan :one
-- is_finale_bonus is set at creation for a plan validatePlanPreparation clamped
-- onto row 13 under Explosive Finale — the preparer's one bonus plan. It is
-- part of the INSERT rather than a follow-up UPDATE so the plan row is never
-- briefly visible without the flag that accounts for the slot it just spent.
-- targeted_plan_id is a Make Demands' target: a counter-demand passes it here, so
-- there is never a demand with no target (a preparation sets it just after, inside
-- its own transaction).
INSERT INTO plans (
  game_id, plan_type, category, preparer_id,
  target_player_id, target_asset_id,
  row_number, row_order, prepared_at_row, preparation_notes, is_finale_bonus, targeted_plan_id
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
RETURNING *;

-- name: GetPlanByID :one
SELECT * FROM plans WHERE id = $1;

-- name: LockPlanForUpdate :one
-- Reads the plan under its row lock, held until the transaction ends. A route that
-- reads resolution_data, changes it and saves it back takes this first and decides
-- from the row it returns (never from a copy read before), so two such routes on one
-- plan run one after the other and the second sees what the first committed.
--
-- FOR NO KEY UPDATE, not FOR UPDATE: every insert referencing the plan (a duel bout or
-- stake, a roll, a child plan) takes a KEY SHARE lock on this row,
-- and FOR UPDATE would block those inserts and can deadlock against them. FOR NO KEY
-- UPDATE conflicts with itself and with UPDATE plans (every resolution_data save),
-- not with KEY SHARE. Never lock the games row for this: see LockGameForTurnEnd.
SELECT * FROM plans WHERE id = $1 FOR NO KEY UPDATE;

-- name: ListPlansByGame :many
SELECT * FROM plans WHERE game_id = $1
ORDER BY row_number ASC, row_order ASC;

-- name: ListPlansByRow :many
SELECT * FROM plans
WHERE game_id = $1 AND row_number = $2
ORDER BY row_order ASC;

-- name: ListPendingPlansByRow :many
SELECT * FROM plans
WHERE game_id = $1 AND row_number = $2 AND status = 'pending'
ORDER BY row_order ASC;

-- name: SetPlanStatus :exec
-- NOTE ON 'cancelled': it means the plan NEVER CAME TOGETHER, not that anyone
-- cancelled it — there is no player-initiated cancellation anywhere in the game
-- (no unprepare route, no UI). The only writer of this status is a Make War /
-- Clandestinely Liaise delay reveal that lands past row 13 with no Explosive
-- Finale slot to collapse onto. Player-facing copy says "fell through".
UPDATE plans SET status = $2 WHERE id = $1;

-- name: SetPlanResolvingIfPending :execrows
-- The kickoff's status flip: pending -> resolving, and only from pending. Zero
-- rows means another caller (the auto-kickoff or a /resolve) already started the
-- plan, so this one must not run OnResolve a second time. A plain SetPlanStatus
-- would write 'resolving' over a plan another request had just started.
UPDATE plans SET status = 'resolving' WHERE id = $1 AND status = 'pending';

-- name: SetPlanResult :exec
UPDATE plans SET result = $2, resolved_at = now(), status = 'resolved' WHERE id = $1;

-- name: SetPlanResultIfResolving :one
-- Closes a plan only if it is still resolving, and returns it as closed, or no row
-- when it was not: two requests that each land the last step of a plan both try
-- to close it, and only the first may announce it.
UPDATE plans SET result = $2, resolved_at = now(), status = 'resolved' WHERE id = $1 AND status = 'resolving'
RETURNING *;

-- name: CountPlansOnRow :one
SELECT count(*) FROM plans WHERE game_id = $1 AND row_number = $2;

-- name: GetResolvingPlanForGame :one
-- Returns the single plan currently in 'resolving' state for a game.
SELECT * FROM plans WHERE game_id = $1 AND status = 'resolving' LIMIT 1;

-- name: SetPlanResolutionData :exec
UPDATE plans SET resolution_data = $2 WHERE id = $1;

-- name: SetFestivityHostOutcome :exec
-- Records the host's own outcome in a Host Festivity's state and, only when no
-- festivity save has put them there yet, the first availability answers (a
-- JSON object). It changes two keys inside the stored text and nothing else, in
-- ONE statement: every other part of the blob, a guest's opt-out above all, is
-- carried over from the row as it stands when the statement gets its row lock, not
-- from any copy the caller read earlier. That is why OnResolve (which runs with no
-- connection pool, so it cannot open a transaction) can use it where a load, edit
-- and save of the whole blob would put back an older copy.
-- The row is read through the target's own column, inside this statement. A join
-- to a second read of plans would not see a concurrent writer's newer version.
-- A missing, empty or null stored state, festivity key or outcomes key is read as
-- empty. resolution_data is TEXT, so the JSON is cast both ways.
UPDATE plans SET resolution_data = (
    SELECT jsonb_set(
        b.rd, '{festivity}',
        f.fest || jsonb_build_object(
            'outcomes', o.outcomes || jsonb_build_object(sqlc.arg(player_key)::text, sqlc.arg(outcome)::text),
            'availability', CASE WHEN jsonb_typeof(f.fest -> 'availability') = 'object'
                                 THEN f.fest -> 'availability' ELSE sqlc.arg(availability)::jsonb END
        )
    )::text
    FROM (SELECT CASE WHEN jsonb_typeof(COALESCE(NULLIF(plans.resolution_data, ''), '{}')::jsonb) = 'object'
                      THEN COALESCE(NULLIF(plans.resolution_data, ''), '{}')::jsonb
                      ELSE '{}'::jsonb END AS rd) b,
    LATERAL (SELECT CASE WHEN jsonb_typeof(b.rd -> 'festivity') = 'object'
                         THEN b.rd -> 'festivity' ELSE '{}'::jsonb END AS fest) f,
    LATERAL (SELECT CASE WHEN jsonb_typeof(f.fest -> 'outcomes') = 'object'
                         THEN f.fest -> 'outcomes' ELSE '{}'::jsonb END AS outcomes) o
)
WHERE id = sqlc.arg(id);

-- name: SetPlanPreparationNotes :exec
-- Overwrites a plan's preparation_notes. Used by Spread Rumors to clear the
-- rumor text off the public plan row once it's been stored as a hidden Secret.
UPDATE plans SET preparation_notes = $2 WHERE id = $1;

-- name: ShiftRowOrderAtOrAfter :exec
-- Every caller holds the game's row lock (LockGameForTurnEnd) first. This updates
-- several plan rows in no promised order, so two shifts running at once could
-- deadlock, and the second would not see the plan the first one added. Under the
-- game lock they run one after the other; nothing else waits for a second plan row.
-- Increments row_order by 1 for all plans on (game_id, row_number) whose
-- row_order >= $3. Used to slot a Make Demands plan in *before* its target:
-- the demand takes the target's row_order; the target and any later plans
-- on that row shift up by one so the demand resolves first.
UPDATE plans SET row_order = row_order + 1
WHERE game_id = $1 AND row_number = $2 AND row_order >= $3;

-- name: SetPlanRowAndOrder :exec
-- Sets a plan's row_number and row_order in a single update. Used by
-- variable-delay plans (CL, MW) after their simultaneous reveal resolves:
-- row_order is recomputed from CountPlansOnRow at that moment so the
-- newly-placed plan slots correctly behind any plans already on the row.
UPDATE plans SET row_number = $2, row_order = $3 WHERE id = $1;

-- name: GetPlansTargeting :many
-- Returns Make Demands plans whose targeted_plan_id points at the given
-- plan. Callers use it two ways: to reject a second demand on a target that
-- already has an unresolved one (ValidatePreparation / checkCounterTarget),
-- and to find the resolved+made demand whose option winners govern this plan's
-- resolution (DemandWinnersForTargetPlan → asset recipient, leverage control,
-- retarget, perform-steps).
SELECT * FROM plans
WHERE targeted_plan_id = $1
ORDER BY id;

-- name: SetDemandOptionWinners :exec
-- Persists the four draft-pick winners on the demand plan row once the
-- draft completes. Read by the target plan's resolution path.
UPDATE plans SET demand_option_winners = $2 WHERE id = $1;

-- name: SetPlanTargets :exec
-- Updates target_player_id and target_asset_id on a plan. Used by the
-- Make Demands keep_or_change_target winner to retarget a plan via the
-- demand-retarget endpoint.
UPDATE plans
SET target_player_id = $2, target_asset_id = $3
WHERE id = $1;

-- name: SetPlanTargetedPlan :exec
-- Sets targeted_plan_id on a Make Demands plan row. Called from OnPrepare
-- after the plan row has been created.
UPDATE plans SET targeted_plan_id = $2 WHERE id = $1;

-- name: SetPlanFinaleBonus :exec
-- Spends the preparer's Explosive Finale slot on an EXISTING plan: the
-- dice-delay collapse, where a Make War / Clandestinely Liaise reveal lands past
-- row 13 and the plan drops onto row 13 instead of falling through
-- (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §3). Preparation-time bonus plans set the
-- flag in CreatePlan instead. One-directional: nothing ever clears it, because
-- the slot is spent the moment a plan claims row 13.
UPDATE plans SET is_finale_bonus = true WHERE id = $1;

-- name: CountFinaleBonusPlans :one
-- The Explosive Finale slot accounting: a player's slot is SPENT iff this
-- returns > 0. Derived from plans rather than a flag on players so it stays
-- auditable — you can always point at the plan that spent it.
--
-- The status filter is vacuous today (a bonus plan can never fall through: it
-- already holds row 13, and under Explosive Finale an overflowing delay reveal
-- collapses rather than cancelling). It is kept because it is the behaviour we
-- would want if a cancellation path is ever added, and it costs nothing.
SELECT count(*) FROM plans
WHERE game_id = $1 AND preparer_id = $2
  AND is_finale_bonus = true AND status != 'cancelled';

-- ── Plan Tokens ──────────────────────────────────────────────────────

-- name: CreatePlanToken :one
INSERT INTO plan_tokens (game_id, plan_type, player_id, plan_id)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: ListPlanTokensByGame :many
SELECT * FROM plan_tokens WHERE game_id = $1 ORDER BY id;

-- name: ListPlanTokensByType :many
SELECT * FROM plan_tokens WHERE game_id = $1 AND plan_type = $2;

-- name: DeletePlanTokenByPlan :exec
-- Removes the token a plan placed on its shield. Called when a plan falls
-- through (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §6): "there should be no shield
-- for a plan that wasn't actually prepared". plan_tokens.plan_id is a FK to
-- plans(id), so the plan row itself stays for the audit trail while the shield
-- clears — the token drops out of the engrailed ranking tally and its pip
-- disappears from the prep grid, both of which follow from the plan not having
-- happened. The preparer is still blocked from re-picking that type on that row
-- (derived from prepared_at_row in handler/eligibility.go checkPlanEligible);
-- lower-ranked players are not.
DELETE FROM plan_tokens WHERE plan_id = $1;

-- name: DeletePlanTokensByCategory :exec
-- Used during ranking update when all plans on a sheet are filled.
DELETE FROM plan_tokens pt
USING plans p
WHERE pt.plan_id = p.id AND pt.game_id = $1 AND p.category = $2;
