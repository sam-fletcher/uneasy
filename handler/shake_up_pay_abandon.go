package handler

// handler/shake_up_pay_abandon.go — Shake-Up step-2 spending: the
// announce/commit flow and the ADR-008 "pay or abandon" rulings
// for a spend whose cost got raised. The reactions in between are sealed rounds
// (shake_up_rounds.go). See shake_up.go for the phase's full
// lifecycle.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// ── Step 2: announce / commit (reacting is shake_up_rounds.go) ───────────────────────────────────────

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
		!validateShakeUpBreakTarget(ctx, w, q, gameID, info, body.TargetAssetID, body.TargetMarginaliaID) {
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
// open spend, deducts 1 token from the spender. No effect is applied yet: the other players
// react in sealed rounds (ShakeUpPick) until the window closes, and then the spender commits.
// The decision and the writes are one transaction (shakeUpAnnounceInTx), and a unique index allows one open spend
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
	broadcastEvent(ctx, tx.Manager, gameID, model.EventShakeUpSpendOpened, model.ShakeUpSpendOpenedPayload{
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
		clause := " — claiming the title " + assetMark(0, choice.Name)
		if flavor := titleFlavorText(spend.TitleFlavor, choice.Name); flavor != "" {
			clause += " (" + curlyQuote(flavor) + ")"
		}
		return clause + " on " + assetMark(asset.ID, asset.Name)
	}
	clause := fmt.Sprintf(
		" — targeting %s's %s",
		playerDisplayName(ctx, q, asset.OwnerID),
		assetMark(asset.ID, asset.Name),
	)
	if spend.TargetMarginaliaID != nil {
		if m, mErr := q.GetMarginaliaByID(ctx, *spend.TargetMarginaliaID); mErr == nil {
			clause += ", to tear " + curlyQuote(m.Text)
		}
	}
	return clause
}

// shakeUpGateClosedMsg is what a pick or a withdraw answers (409) once the reaction window has
// closed. Owner ruling 2026-12-03 (RULINGS, Shake-Up): once the last round has resolved without
// opening another, the cost is fixed; only the spender's pay-or-abandon is left.
const shakeUpGateClosedMsg = "the reaction window has closed: the cost is fixed now"

// lockOpenShakeUpSpend takes the spend's row lock (held until the transaction ends) and
// returns the spend as it now stands, refusing one that is not open in this game. Pick,
// withdraw and commit all start here, so each decides from the row under the lock and a pair of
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

// ShakeUpCommit handles POST /api/tables/{id}/shake-up/commit.
//
// Body: {"spend_id", "intent"?, "title_marginalia_id"?, "title_marginalia_text"?}. Caller must be the spender. ADR-008 "pay or
// abandon": if the cost was never raised (extra == 0), the spend
// auto-resolves exactly as before and `intent` is ignored. If it was raised,
// the spender must name an intent — "pay" (charge the extra tokens, apply
// the effect) or "abandon" (no further charge, no effect, terminal abandoned
// state) — and the server, not the client, is authoritative on affordability:
// a "pay" that the spender can't actually afford is rejected (409), never
// capped. Every token a reactor's pick spent stays burned either way (no
// refunds). Advances the category if everyone is now at zero tokens.
//
// A claim_title spend on a peer whose four slots are full also needs title_marginalia_id and
// title_marginalia_text: the note the spender picked to carry the title, and the words it will
// read (owner, 2026-12-15). The pick is made here, when the cost is settled, because the peer
// may have filled up while the spend was open. It is ignored by an abandon, and refused for any
// other option and for a peer that still has a free slot.
//
// One transaction under the spend's row lock, the lock pick and withdraw take: the gate check
// and the payment are read and written under it, so a late pick can't land between them.
func ShakeUpCommit(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body struct {
			SpendID int64  `json:"spend_id"`
			Intent  string `json:"intent"` // "pay" or "abandon"; required only when the cost was raised
			// A full peer's title goes on one of its notes, worded as the spender settled.
			TitleMarginaliaID   *int64 `json:"title_marginalia_id"`
			TitleMarginaliaText string `json:"title_marginalia_text"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		var note *titleNote
		if body.TitleMarginaliaID != nil {
			note = &titleNote{marginaliaID: *body.TitleMarginaliaID, text: body.TitleMarginaliaText}
		} else if body.TitleMarginaliaText != "" {
			respondErr(w, http.StatusBadRequest, "title_marginalia_text needs title_marginalia_id")
			return
		}
		ctx := r.Context()
		var res shakeUpCommitResult
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = shakeUpCommitInTx(ctx, tx, gameID, player.ID, body.SpendID, body.Intent, note)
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
	ctx context.Context, tx *PlanDeps, gameID, playerID, spendID int64, intent string, note *titleNote,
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
	// The game's row, before any effect (ended.go). A commit changes assets and marginalia
	// before it updates the row, so a write holding it SHARE and waiting on one of those
	// would deadlock with the commit. Every commit takes it: claiming the monarch's title
	// updates the row part way through, and which commit is the last isn't known yet.
	if _, err := q.LockGameForTurnEnd(ctx, gameID); err != nil {
		return none, failedErr(ctx, "could not lock the game", err)
	}

	// The spender cannot rush the commit (ruling 5): every other player who
	// still holds a token must have picked in the round first, and no round may still be open.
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

	// The rounds' resolution keeps the extra between 0 and CAN'T AFFORD (§1's floor: the cost
	// is never below the base, so never a refund), and the lock above means no round is still
	// resolving: spend.Extra is where the cost stands.
	extra := spend.Extra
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
		if err = shakeUpCommitAndApply(ctx, q, tx.Manager, gameID, &spend, finalCost, note); err != nil {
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
		if err = shakeUpCommitAndApply(ctx, q, tx.Manager, gameID, &spend, finalCost, note); err != nil {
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
	note *titleNote,
) error {
	if err := q.CommitShakeUpSpend(ctx, dbgen.CommitShakeUpSpendParams{
		ID: spend.ID, FinalCost: &finalCost,
	}); err != nil {
		return fmt.Errorf("could not commit spend: %w", err)
	}
	if err := applyShakeUpEffect(ctx, q, manager, gameID, spend, finalCost, note); err != nil {
		return err
	}
	broadcastEvent(ctx, manager, gameID, model.EventShakeUpSpendCommitted, model.ShakeUpSpendCommittedPayload{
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
	broadcastEvent(ctx, manager, gameID, model.EventShakeUpSpendAbandoned, model.ShakeUpSpendAbandonedPayload{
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

// shakeUpGateClosed is the one answer to "has the reaction window closed?": nobody is
// pending, so the last round resolved without opening another. The commit refuses while it is
// false; a pick and a withdraw refuse once it is true (owner, 2026-12-03). The waitees and
// the snapshot's commit_ready read it too, so none of them can disagree.
func shakeUpGateClosed(pending []int64) bool { return len(pending) == 0 }

// shakeUpPendingReactors returns the ids of every player other than the spender who still
// holds ≥1 token and has no pick in the spend's current round (ruling 5: the reaction gate).
// Players at 0 tokens are exempt — they cannot react anyway — so they never block a commit. A
// round resolves in the transaction of its last pick, so nobody is pending between rounds: it is
// empty exactly when the last round has resolved and the window has closed. Returns an empty
// (non-nil) slice, never nil, so callers can serialize it directly.
func shakeUpPendingReactors(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	spend dbgen.ShakeUpSpend,
) ([]int64, error) {
	pending, _, err := shakeUpReactionRound(ctx, q, gameID, spend)
	return pending, err
}

// shakeUpReactionRound is shakeUpPendingReactors plus how many players other than
// the spender have already picked in the current round.
func shakeUpReactionRound(
	ctx context.Context,
	q *dbgen.Queries,
	gameID int64,
	spend dbgen.ShakeUpSpend,
) (pending []int64, others int, err error) {
	tokens, err := q.ListShakeUpTokensByGame(ctx, gameID)
	if err != nil {
		return nil, 0, fmt.Errorf("load tokens: %w", err)
	}
	picks, err := q.ListPicksForRound(ctx, dbgen.ListPicksForRoundParams{SpendID: spend.ID, Round: spend.Round})
	if err != nil {
		return nil, 0, fmt.Errorf("load picks: %w", err)
	}
	picked := make(map[int64]bool, len(picks))
	for _, p := range picks {
		picked[p.PlayerID] = true
		if p.PlayerID != spend.PlayerID {
			others++
		}
	}
	pending = []int64{}
	for _, t := range tokens {
		if t.ID == spend.PlayerID || t.ShakeUpTokens < 1 || picked[t.ID] {
			continue
		}
		pending = append(pending, t.ID)
	}
	return pending, others, nil
}
