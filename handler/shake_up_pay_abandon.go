package handler

// handler/shake_up_pay_abandon.go — Shake-Up step-2 spending: the
// announce/adjust/pass/commit flow and the ADR-008 "pay or abandon" rulings
// for a spend whose cost got raised. See shake_up.go for the phase's full
// lifecycle.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── Step 2: announce / adjust / commit ───────────────────────────────────────

// shakeUpAnnounceBody is the request body for ShakeUpAnnounce.
type shakeUpAnnounceBody struct {
	OptionKey          string  `json:"option_key"`
	TargetAssetID      *int64  `json:"target_asset_id"`
	TargetMarginaliaID *int64  `json:"target_marginalia_id"`
	TargetPlayerID     *int64  `json:"target_player_id"`
	TargetTitleID      *string `json:"target_title_id"`
	TitleFlavor        *string `json:"title_flavor"`
}

// validateShakeUpAnnounceTarget runs every announce-time target-shape check
// for the chosen option — the required asset, a break's marginalia, a take's
// asset ownership, and claim-title's title/peer — each re-checked
// authoritatively at commit since the board can change while the spend is
// open. Extracted from ShakeUpAnnounce to keep it flat: this only fans out to
// the per-option validators, it doesn't duplicate their logic. Writes the
// error response and returns false on the first failure.
func validateShakeUpAnnounceTarget(
	ctx context.Context,
	w http.ResponseWriter,
	q *dbgen.Queries,
	gameID, playerID int64,
	info gamepkg.ShakeUpOptionInfo,
	body shakeUpAnnounceBody,
) bool {
	if info.NeedsAsset && body.TargetAssetID == nil {
		respondErr(w, http.StatusBadRequest, "target_asset_id required for "+info.Key)
		return false
	}
	// Break options tear one marginalia (the canonical break), so the breaker
	// must name which one.
	if info.NeedsMarginalia &&
		!validateShakeUpBreakTarget(ctx, w, q, info, body.TargetAssetID, body.TargetMarginaliaID) {
		return false
	}
	// Take options must target another player's asset of the right type.
	if want := expectedTakeType(info.Key); want != "" &&
		!validateShakeUpTakeTarget(ctx, w, q, gameID, playerID, want, body.TargetAssetID) {
		return false
	}
	// Claim-a-new-title stamps a marginalia onto one of the claimer's own peers
	// (ADR-007). Validate the chosen title + receiving peer up front.
	if info.Key == gamepkg.ShakeUpOptClaimTitle &&
		!validateShakeUpClaimTitle(ctx, w, q, gameID, playerID, body.TargetTitleID, body.TargetAssetID) {
		return false
	}
	return true
}

// ShakeUpAnnounce handles POST /api/tables/{id}/shake-up/spend.
//
// Body: {"option_key", "target_asset_id"?, "target_player_id"?}. Creates an
// open spend, deducts 1 token from the spender. No effect is applied yet —
// other players may submit adjustments until the spender commits. The decision and the
// writes are one transaction (shakeUpAnnounceInTx), and a unique index allows one open spend
// per game, so two announces together leave one 200 and one 409 that burned nothing.
func ShakeUpAnnounce(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		game, player, ok := parseGamePlayerGame(w, r, s.Q)
		if !ok {
			return
		}
		gameID := game.ID
		ctx := r.Context()
		if !inShakeUpStep(w, &game, gamepkg.ShakeUpStepSpending) {
			return
		}

		var body shakeUpAnnounceBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.TitleFlavor != nil {
			flavor, ok := textField(w, "title_flavor", *body.TitleFlavor, maxAssetNameLen)
			if !ok {
				return
			}
			body.TitleFlavor = &flavor
		}
		info, err := gamepkg.ShakeUpOption(body.OptionKey)
		if err != nil {
			respondErr(w, http.StatusBadRequest, err.Error())
			return
		}
		if info.Category != *game.ShakeUpCategory {
			respondErr(w, http.StatusBadRequest, "option does not belong to the current category")
			return
		}
		if !validateShakeUpAnnounceTarget(ctx, w, s.Q, gameID, player.ID, info, body) {
			return
		}

		var spend dbgen.ShakeUpSpend
		err = inTx(ctx, s, manager, func(tx *PlanDeps) error {
			var inErr error
			spend, inErr = shakeUpAnnounceInTx(ctx, tx, gameID, player.ID, *game.ShakeUpCategory, info, body)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"spend": spend})
	}
}

// openShakeUpSpendConstraint is the partial unique index (migration 065) that lets a
// game hold one open spend at a time, even when two announces land together.
const openShakeUpSpendConstraint = "uq_one_open_shake_up_spend_per_game"

// shakeUpAnnounceInTx is announce's transaction (tx is on it): the open-spend check, the
// turn, the base-token deduction and the insert all read and write through the one
// transaction, so a refusal at any point (or the index refusing a second open spend) rolls
// the token back, and the announcements wait for the commit, so only the winner posts.
// There is no row to lock before the spend exists: the unique index is what makes two
// announces together run one after the other, the second waiting on the first's insert and
// then failing it. A refusal comes back as an *httpError.
func shakeUpAnnounceInTx(
	ctx context.Context, tx *PlanDeps, gameID, playerID int64, category string,
	info gamepkg.ShakeUpOptionInfo, body shakeUpAnnounceBody,
) (dbgen.ShakeUpSpend, error) {
	q := tx.Q
	none := dbgen.ShakeUpSpend{}

	// Refuse a second open spend.
	if open, err := q.GetOpenShakeUpSpend(ctx, gameID); err == nil {
		return none, httpErr(http.StatusConflict, fmt.Sprintf("an open spend exists (#%d) — commit it first", open.ID))
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return none, fmt.Errorf("check open spend: %w", err)
	}

	// Enforce reverse-rank turn order (lowest status first, looping past
	// players who are out of tokens). Per SHAKEUP_RULES.md.
	actor, err := currentShakeUpActor(ctx, q, gameID, category)
	if err != nil {
		return none, fmt.Errorf("could not determine turn: %w", err)
	}
	if actor != playerID {
		return none, httpErr(http.StatusConflict, "it is not your turn to spend")
	}

	// Spender pays the 1-token base cost immediately: from the pool as it stands in the
	// transaction, not the copy the request read first.
	tokens, err := q.GetShakeUpTokens(ctx, playerID)
	if err != nil {
		return none, fmt.Errorf("load tokens: %w", err)
	}
	if tokens < 1 {
		return none, httpErr(http.StatusConflict, "you have no tokens to spend")
	}
	if _, err = q.SubShakeUpTokens(ctx, dbgen.SubShakeUpTokensParams{
		ID: playerID, ShakeUpTokens: 1,
	}); err != nil {
		return none, fmt.Errorf("could not deduct token: %w", err)
	}

	spend, err := q.CreateShakeUpSpend(ctx, dbgen.CreateShakeUpSpendParams{
		GameID:             gameID,
		PlayerID:           playerID,
		Category:           info.Category,
		OptionKey:          info.Key,
		TargetAssetID:      body.TargetAssetID,
		TargetMarginaliaID: body.TargetMarginaliaID,
		TargetPlayerID:     body.TargetPlayerID,
		TargetTitleID:      body.TargetTitleID,
		TitleFlavor:        body.TitleFlavor,
		BaseCost:           1,
	})
	if isUniqueViolation(err, openShakeUpSpendConstraint) {
		return none, httpErr(http.StatusConflict, "a spend was just announced: it's open above")
	}
	if err != nil {
		return none, fmt.Errorf("could not create spend: %w", err)
	}
	broadcastEvent(tx.Manager, gameID, model.EventShakeUpSpendOpened, model.ShakeUpSpendOpenedPayload{
		Spend: spend,
	})
	EmitShakeUpAnnounced(ctx, q, tx.Manager, gameID, spend,
		shakeUpOptionPhrase(info.Description), shakeUpAnnounceClause(ctx, q, spend))
	return spend, nil
}

// shakeUpAnnounceClause words what an announced spend is aimed at, for the
// announce log line: the asset and whose it is, the marginalia a break will tear,
// or the title a claim will stamp and the peer receiving it. All of it is public
// board state and is what the other players weigh before bidding on the cost, so
// the announcement has to carry it — the commit line only reports it afterwards.
// Returns "" for an option with no target.
func shakeUpAnnounceClause(ctx context.Context, q *dbgen.Queries, spend dbgen.ShakeUpSpend) string {
	if spend.TargetAssetID == nil {
		return ""
	}
	asset, err := q.GetAssetByID(ctx, *spend.TargetAssetID)
	if err != nil {
		return ""
	}
	if spend.OptionKey == gamepkg.ShakeUpOptClaimTitle && spend.TargetTitleID != nil {
		choice := gamepkg.TitleChoiceByID(*spend.TargetTitleID)
		if choice == nil {
			return ""
		}
		clause := " — claiming the title " + assetMark(choice.Name)
		if flavor := titleFlavorText(spend.TitleFlavor, choice.Name); flavor != "" {
			clause += " (" + curlyQuote(flavor) + ")"
		}
		return clause + " on " + assetMark(asset.Name)
	}
	clause := fmt.Sprintf(" — targeting %s's %s", playerDisplayName(ctx, q, asset.OwnerID), assetMark(asset.Name))
	if spend.TargetMarginaliaID != nil {
		if m, mErr := q.GetMarginaliaByID(ctx, *spend.TargetMarginaliaID); mErr == nil {
			clause += ", to tear " + curlyQuote(m.Text)
		}
	}
	return clause
}

// shakeUpGateClosedMsg is what adjust and pass answer (409) once the reaction gate has
// closed. Owner ruling 2026-12-03 (RULINGS, Shake-Up): once every other token-holder has
// passed, the cost is fixed; only the spender's pay-or-abandon is left.
const shakeUpGateClosedMsg = "the reaction window has closed: the cost is fixed now"

// lockOpenShakeUpSpend takes the spend's row lock (held until the transaction ends) and
// returns the spend as it now stands, refusing one that is not open in this game. Adjust,
// pass and commit all start here, so each decides from the row under the lock and a pair of
// them landing together run one after the other. q must be on the transaction.
func lockOpenShakeUpSpend(ctx context.Context, q *dbgen.Queries, gameID, spendID int64) (dbgen.ShakeUpSpend, error) {
	spend, err := q.LockShakeUpSpend(ctx, spendID)
	if errors.Is(err, pgx.ErrNoRows) {
		return dbgen.ShakeUpSpend{}, httpErr(http.StatusNotFound, "spend not found")
	}
	if err != nil {
		return dbgen.ShakeUpSpend{}, fmt.Errorf("lock spend: %w", err)
	}
	if spend.GameID != gameID || spend.CommittedAt.Valid || spend.AbandonedAt.Valid {
		return dbgen.ShakeUpSpend{}, httpErr(http.StatusConflict, "spend is not open in this table")
	}
	return spend, nil
}

// ShakeUpAdjust handles POST /api/tables/{id}/shake-up/adjust.
//
// Body: {"spend_id", "adjustment": ±1}. Anyone with tokens may bid while the reaction gate
// is open; each adjustment costs the bidder 1 token, deducted at insert. Once the gate has
// closed (every other token-holder has passed) the cost is fixed and this is a 409. The
// whole decision is one transaction under the spend's row lock, the same lock the commit
// takes, so a late adjust and a Pay can't both succeed.
func ShakeUpAdjust(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			SpendID    int64 `json:"spend_id"`
			Adjustment int16 `json:"adjustment"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Adjustment != 1 && body.Adjustment != -1 {
			respondErr(w, http.StatusBadRequest, "adjustment must be +1 or -1")
			return
		}
		ctx := r.Context()
		var adj dbgen.ShakeUpCostAdjustment
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			var inErr error
			adj, inErr = shakeUpAdjustInTx(ctx, tx, gameID, player.ID, body.SpendID, body.Adjustment)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"adjustment": adj})
	}
}

// shakeUpAdjustInTx is adjust's transaction (tx is on it): lock the spend, check on the row
// as it now stands that the gate is still open, then burn the token, record the adjustment
// and clear every pass. A refusal comes back as an *httpError, which rolls back; the events
// wait for the commit.
func shakeUpAdjustInTx(
	ctx context.Context, tx *PlanDeps, gameID, playerID, spendID int64, adjustment int16,
) (dbgen.ShakeUpCostAdjustment, error) {
	q := tx.Q
	none := dbgen.ShakeUpCostAdjustment{}
	spend, err := lockOpenShakeUpSpend(ctx, q, gameID, spendID)
	if err != nil {
		return none, err
	}
	if spend.PlayerID == playerID {
		return none, httpErr(http.StatusForbidden, "the spender cannot adjust their own spend")
	}
	// The pool as it stands under the lock, not the copy parseGamePlayer read: two
	// adjusts by one player at once each see what the other left.
	tokens, err := q.GetShakeUpTokens(ctx, playerID)
	if err != nil {
		return none, fmt.Errorf("load tokens: %w", err)
	}
	if tokens < 1 {
		return none, httpErr(http.StatusConflict, "you have no tokens to adjust with")
	}
	pending, err := shakeUpPendingReactors(ctx, q, gameID, spend)
	if err != nil {
		return none, fmt.Errorf("check reactors: %w", err)
	}
	if shakeUpGateClosed(pending) {
		return none, httpErr(http.StatusConflict, shakeUpGateClosedMsg)
	}
	// ADR-008 §1: the running cost has a hard floor of 1 — a −1 adjustment
	// while the cost already sits at 1 would drop it below that floor, so
	// it's rejected server-side (the UI mirrors this by disabling the
	// reduce button at that point, aria-disabled with the reason shown).
	if adjustment == -1 {
		adjTotal, sErr := q.SumAdjustmentsForSpend(ctx, spend.ID)
		if sErr != nil {
			return none, fmt.Errorf("total adjustments: %w", sErr)
		}
		if spend.BaseCost+adjTotal <= 1 {
			return none, httpErr(http.StatusConflict, "the cost can't go below 1 token")
		}
	}
	if _, err = q.SubShakeUpTokens(ctx, dbgen.SubShakeUpTokensParams{
		ID: playerID, ShakeUpTokens: 1,
	}); err != nil {
		return none, fmt.Errorf("deduct token: %w", err)
	}
	adj, err := q.CreateShakeUpAdjustment(ctx, dbgen.CreateShakeUpAdjustmentParams{
		SpendID: spend.ID, PlayerID: playerID, Adjustment: adjustment,
	})
	if err != nil {
		return none, fmt.Errorf("record adjustment: %w", err)
	}
	// A cost change reopens the reaction window for everyone (ruling 5) —
	// clear every existing pass so the commit gate re-checks from scratch.
	if err = q.DeletePassesForSpend(ctx, spend.ID); err != nil {
		return none, fmt.Errorf("reset passes: %w", err)
	}
	broadcastEvent(tx.Manager, gameID, model.EventShakeUpAdjusted, model.ShakeUpAdjustedPayload{
		SpendID: spend.ID, PlayerID: playerID, Adjustment: adjustment, AdjustmentID: adj.ID,
	})
	EmitShakeUpAdjusted(ctx, q, tx.Manager, gameID, spend, playerID, adjustment)
	return adj, nil
}

// ShakeUpPass handles POST /api/tables/{id}/shake-up/pass.
//
// Body: {"spend_id"}. Records that the caller has reviewed the open spend and
// declines to adjust it further ("lets it stand") — one of the two ways
// (adjust or pass) a reactor can clear themselves from the commit gate
// (ruling 5). Passing again while the gate is open is a no-op success. Once the
// gate has closed the cost is fixed and every pass, a repeat included, is a 409.
// One transaction under the spend's row lock, as adjust.
func ShakeUpPass(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			SpendID int64 `json:"spend_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		ctx := r.Context()
		var pass dbgen.ShakeUpSpendPass
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			var inErr error
			pass, inErr = shakeUpPassInTx(ctx, tx, gameID, player.ID, body.SpendID)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"pass": pass})
	}
}

// shakeUpPassInTx is pass's transaction (tx is on it): lock the spend, check the gate is
// still open on the row as it now stands, record the pass. The announcements wait for the
// commit.
func shakeUpPassInTx(
	ctx context.Context, tx *PlanDeps, gameID, playerID, spendID int64,
) (dbgen.ShakeUpSpendPass, error) {
	q := tx.Q
	none := dbgen.ShakeUpSpendPass{}
	spend, err := lockOpenShakeUpSpend(ctx, q, gameID, spendID)
	if err != nil {
		return none, err
	}
	if spend.PlayerID == playerID {
		return none, httpErr(http.StatusForbidden, "the spender cannot pass on their own spend")
	}
	pending, err := shakeUpPendingReactors(ctx, q, gameID, spend)
	if err != nil {
		return none, fmt.Errorf("check reactors: %w", err)
	}
	if shakeUpGateClosed(pending) {
		return none, httpErr(http.StatusConflict, shakeUpGateClosedMsg)
	}

	existing, err := q.ListPassesForSpend(ctx, spend.ID)
	if err != nil {
		return none, fmt.Errorf("check existing passes: %w", err)
	}
	alreadyPassed := slices.ContainsFunc(existing, func(p dbgen.ShakeUpSpendPass) bool {
		return p.PlayerID == playerID
	})
	pass, err := q.CreateShakeUpPass(ctx, dbgen.CreateShakeUpPassParams{
		SpendID: spend.ID, PlayerID: playerID,
	})
	if err != nil {
		return none, fmt.Errorf("record pass: %w", err)
	}
	if !alreadyPassed {
		broadcastEvent(tx.Manager, gameID, model.EventShakeUpPassed, model.ShakeUpPassedPayload{
			SpendID: spend.ID, PlayerID: playerID,
		})
		EmitShakeUpPassed(ctx, q, tx.Manager, gameID, spend, playerID)
	}
	return pass, nil
}

// ShakeUpCommit handles POST /api/tables/{id}/shake-up/commit.
//
// Body: {"spend_id", "intent"?}. Caller must be the spender. ADR-008 "pay or
// abandon": if the running cost was never raised (extra == 0), the spend
// auto-resolves exactly as before and `intent` is ignored. If it was raised,
// the spender must name an intent — "pay" (charge the extra tokens, apply
// the effect) or "abandon" (no further charge, no effect, terminal abandoned
// state) — and the server, not the client, is authoritative on affordability:
// a "pay" that the spender can't actually afford is rejected (409), never
// capped. Every committed or adjuster token stays burned either way (no
// refunds). Advances the category if everyone is now at zero tokens.
//
// One transaction under the spend's row lock, the lock adjust and pass take: the gate check
// and the payment are read and written under it, so a late adjust can't land between them.
func ShakeUpCommit(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			SpendID int64  `json:"spend_id"`
			Intent  string `json:"intent"` // "pay" or "abandon"; required only when the cost was raised
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		ctx := r.Context()
		var res shakeUpCommitResult
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = shakeUpCommitInTx(ctx, tx, gameID, player.ID, body.SpendID, body.Intent)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{
			"spend_id": res.spendID, "final_cost": res.finalCost, "outcome": res.outcome, "forced": res.forced,
		})
	}
}

// shakeUpCommitResult is what a committed (or abandoned) spend leaves for the response.
type shakeUpCommitResult struct {
	spendID   int64
	finalCost int16
	outcome   string
	forced    bool
}

// shakeUpCommitInTx is commit's transaction (tx is on it). A refusal comes back as an
// *httpError and rolls back, so a payment that was charged and then failed to apply never
// stands.
func shakeUpCommitInTx(
	ctx context.Context, tx *PlanDeps, gameID, playerID, spendID int64, intent string,
) (shakeUpCommitResult, error) {
	q := tx.Q
	none := shakeUpCommitResult{}
	spend, err := lockOpenShakeUpSpend(ctx, q, gameID, spendID)
	if err != nil {
		return none, err
	}
	if spend.PlayerID != playerID {
		return none, httpErr(http.StatusForbidden, "only the spender can commit")
	}

	// The spender cannot rush the commit (ruling 5): every other player who
	// still holds a token must react — adjust or explicitly pass — first.
	pending, err := shakeUpPendingReactors(ctx, q, gameID, spend)
	if err != nil {
		return none, fmt.Errorf("check reactors: %w", err)
	}
	if !shakeUpGateClosed(pending) {
		names := make([]string, len(pending))
		for i, pid := range pending {
			// Plain: this names players in an HTTP error string, not a log body.
			names[i] = playerPlainName(ctx, q, pid)
		}
		return none, httpErr(http.StatusConflict,
			fmt.Sprintf("waiting on %s to react", strings.Join(names, ", ")))
	}

	adjTotal, err := q.SumAdjustmentsForSpend(ctx, spend.ID)
	if err != nil {
		return none, fmt.Errorf("total adjustments: %w", err)
	}
	// The adjust-time floor guard (§1) keeps base_cost + adjTotal ≥ 1
	// always, and base_cost is always 1, so extra == adjTotal is always
	// ≥ 0 here — never a refund.
	extra := adjTotal
	finalCost := spend.BaseCost + extra
	res := shakeUpCommitResult{spendID: spend.ID, finalCost: finalCost, outcome: "committed"}
	// The pool as it stands under the lock.
	tokens, err := q.GetShakeUpTokens(ctx, playerID)
	if err != nil {
		return none, fmt.Errorf("load tokens: %w", err)
	}

	switch {
	case extra == 0:
		// Cost unchanged (or net-lowered back to the floor): the purchase
		// completes automatically, exactly as before. The chooser may not
		// back out.
		if err = shakeUpCommitAndApply(ctx, q, tx.Manager, gameID, &spend, finalCost); err != nil {
			return none, err
		}
	case intent == "pay":
		if tokens < extra {
			return none, httpErr(http.StatusConflict, fmt.Sprintf(
				"you cannot afford the raised cost (need %d more token(s), you have %d) — you must abandon",
				extra, tokens))
		}
		if _, err = q.SubShakeUpTokens(ctx, dbgen.SubShakeUpTokensParams{
			ID: playerID, ShakeUpTokens: extra,
		}); err != nil {
			return none, fmt.Errorf("deduct raised cost: %w", err)
		}
		if err = shakeUpCommitAndApply(ctx, q, tx.Manager, gameID, &spend, finalCost); err != nil {
			return none, err
		}
	case intent == "abandon":
		res.outcome = "abandoned"
		res.forced = tokens < extra
		if err = shakeUpAbandonAndLog(ctx, q, tx.Manager, gameID, &spend, finalCost, res.forced); err != nil {
			return none, err
		}
	default:
		return none, httpErr(http.StatusBadRequest,
			`the cost was raised — intent must be "pay" or "abandon"`)
	}

	// Maybe advance the category. The announce consumed the spender's turn
	// whether the spend committed or was abandoned (ADR-008).
	if err = maybeAdvanceShakeUpCategory(ctx, q, tx.Manager, gameID); err != nil {
		return none, err
	}
	return res, nil
}

// shakeUpCommitAndApply locks in finalCost, applies the mechanical effect (which
// also emits the shake_up.committed log post), and broadcasts the committed
// event. Shared by ShakeUpCommit's extra == 0 and "pay" branches — the only
// difference between them is whether the extra tokens were charged first.
func shakeUpCommitAndApply(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	finalCost int16,
) error {
	if err := q.CommitShakeUpSpend(ctx, dbgen.CommitShakeUpSpendParams{
		ID: spend.ID, FinalCost: &finalCost,
	}); err != nil {
		return fmt.Errorf("could not commit spend: %w", err)
	}
	if err := applyShakeUpEffect(ctx, q, manager, gameID, spend, finalCost); err != nil {
		return err
	}
	broadcastEvent(manager, gameID, model.EventShakeUpSpendCommitted, model.ShakeUpSpendCommittedPayload{
		SpendID: spend.ID, FinalCost: finalCost,
	})
	return nil
}

// shakeUpAbandonAndLog closes spend in the terminal abandoned state (no effect
// applied, ADR-008), then emits its log post and WS event.
func shakeUpAbandonAndLog(
	ctx context.Context,
	q *dbgen.Queries,
	manager *hub.Manager,
	gameID int64,
	spend *dbgen.ShakeUpSpend,
	finalCost int16,
	forced bool,
) error {
	if err := q.AbandonShakeUpSpend(ctx, dbgen.AbandonShakeUpSpendParams{
		ID: spend.ID, FinalCost: &finalCost,
	}); err != nil {
		return fmt.Errorf("could not abandon spend: %w", err)
	}
	info, err := gamepkg.ShakeUpOption(spend.OptionKey)
	if err != nil {
		return err
	}
	EmitShakeUpAbandoned(ctx, q, manager, gameID, spend, finalCost, shakeUpOptionPhrase(info.Description), forced)
	broadcastEvent(manager, gameID, model.EventShakeUpSpendAbandoned, model.ShakeUpSpendAbandonedPayload{
		SpendID: spend.ID, FinalCost: finalCost, Forced: forced,
	})
	return nil
}

// currentShakeUpActor returns the player whose turn it is to announce a spend
// in the current spending step, per reverse-rank order (lowest status first,
// looping, skipping token-less players). Returns 0 if no one holds tokens.
func currentShakeUpActor(ctx context.Context, q *dbgen.Queries, gameID int64, category string) (int64, error) {
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	if err != nil {
		return 0, fmt.Errorf("load rankings: %w", err)
	}
	order := gamepkg.ShakeUpTurnOrder(category, rankingRows(rankings))

	tokens, err := q.ListShakeUpTokensByGame(ctx, gameID)
	if err != nil {
		return 0, fmt.Errorf("load tokens: %w", err)
	}
	hasTokens := make(map[int64]bool, len(tokens))
	for _, t := range tokens {
		hasTokens[t.ID] = t.ShakeUpTokens > 0
	}

	// The last RESOLVED spend — committed or abandoned — consumed its
	// announcer's turn either way (ADR-008), so turn order must advance past
	// an abandon exactly like it does past a commit.
	var lastActor *int64
	if last, lerr := q.GetLastResolvedShakeUpSpend(ctx, dbgen.GetLastResolvedShakeUpSpendParams{
		GameID: gameID, Category: category,
	}); lerr == nil {
		pid := last.PlayerID
		lastActor = &pid
	}
	return gamepkg.NextShakeUpActor(order, hasTokens, lastActor), nil
}

// shakeUpGateClosed is the one answer to "has the reaction gate closed?": every other
// token-holder has passed, so nobody is pending. The commit refuses while it is false;
// adjust and pass refuse once it is true (owner, 2026-12-03). The waitees and the snapshot's
// commit_ready read it too, so none of them can disagree.
func shakeUpGateClosed(pending []int64) bool { return len(pending) == 0 }

// shakeUpPendingReactors returns the ids of every player other than the
// spender who still holds ≥1 token and has not yet passed on this spend
// (ruling 5: the reaction gate). Players at 0 tokens are exempt — they
// cannot adjust anyway — so they never block a commit. Returns an empty
// (non-nil) slice, never nil, so callers can serialize it directly.
func shakeUpPendingReactors(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	spend dbgen.ShakeUpSpend,
) ([]int64, error) {
	tokens, err := q.ListShakeUpTokensByGame(ctx, gameID)
	if err != nil {
		return nil, fmt.Errorf("load tokens: %w", err)
	}
	passes, err := q.ListPassesForSpend(ctx, spend.ID)
	if err != nil {
		return nil, fmt.Errorf("load passes: %w", err)
	}
	passed := make(map[int64]bool, len(passes))
	for _, p := range passes {
		passed[p.PlayerID] = true
	}
	pending := []int64{}
	for _, t := range tokens {
		if t.ID == spend.PlayerID || t.ShakeUpTokens < 1 || passed[t.ID] {
			continue
		}
		pending = append(pending, t.ID)
	}
	return pending, nil
}
