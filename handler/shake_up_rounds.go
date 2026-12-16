package handler

// handler/shake_up_rounds.go — reacting to a Shake-Up spend is sealed rounds (owner,
// 2026-12-03, design board r21; RULINGS "Shake-Up", ADR-008's amendment).
//
// After a spend is announced, every other player holding tokens picks once per round, unseen:
// a signed stepper value (+n raises the extra cost, −n lowers it, 0 lets it stand; the part of
// a move that runs past an end of the line is a counteract, game.SplitShakeUpMove). A pick may
// be taken back (ShakeUpWithdraw) until the round resolves. The last pick in resolves the round
// in its own transaction (game.ResolveShakeUpRound), spends only the tokens that took effect,
// reveals every pick together, and either opens the next round or closes the window, leaving
// the spender to pay or abandon (shake_up_pay_abandon.go).
//
// Every pick, withdraw and resolution runs in one transaction under the spend's row lock
// (LockShakeUpSpend, FOR NO KEY UPDATE): the round, the picks and every pool are re-read
// through that transaction, so two picks racing for the last slot resolve the round once, and a
// withdraw racing the last pick ends in one consistent state. Events wait for the commit.
//
// Hidden information: an open round's picks reach nobody but their picker. The snapshot
// (GetShakeUp) masks everyone else's, the picked event carries no contents, and nothing goes
// in the log until the round resolves.

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"slices"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// shakeUpPickConstraint is the UNIQUE (spend_id, round, player_id) constraint of migration 066.
// The pick route checks for an earlier pick itself under the lock; this is the backstop, mapped
// to the same 409 the way the one-open-roll and one-open-spend guards are.
const shakeUpPickConstraint = "uq_shake_up_pick_per_round"

const (
	shakeUpRoundGoneMsg     = "that round has already resolved: the cost has moved on"
	shakeUpAlreadyPickedMsg = "you have already picked in this round: take your pick back to change it"
)

// shakeUpCantAfford is CAN'T AFFORD for a spend: the first extra cost the spender can't pay,
// their remaining pool plus 1. The spender's pool is fixed for the spend (the base was paid at
// announce, and nothing else spends their tokens until they pay or abandon), so it is the same
// in every round. q must be on the transaction when called under the lock.
func shakeUpCantAfford(ctx context.Context, q *dbgen.Queries, spend dbgen.ShakeUpSpend) (int, error) {
	pool, err := q.GetShakeUpTokens(ctx, spend.PlayerID)
	if err != nil {
		return 0, fmt.Errorf("load spender tokens: %w", err)
	}
	return int(pool) + 1, nil
}

// shakeUpPickView words one stored pick for a response or an event, with its move split at
// the round's start. A pick whose round hasn't resolved has spent == nil.
func shakeUpPickView(p dbgen.ShakeUpPick, start, cantAfford int) model.ShakeUpPickView {
	parts := gamepkg.SplitShakeUpMove(int(p.Move), start, cantAfford)
	v := model.ShakeUpPickView{
		PlayerID: p.PlayerID, Move: p.Move,
		Raise: int16(parts.Raise), Lower: int16(parts.Lower), Spent: p.Spent,
	}
	switch {
	case parts.CounterRaises > 0:
		v.Counter, v.CounterAgainst = int16(parts.CounterRaises), "raises"
	case parts.CounterLowers > 0:
		v.Counter, v.CounterAgainst = int16(parts.CounterLowers), "lowers"
	}
	if p.Spent != nil {
		v.Kept = abs16(p.Move) - *p.Spent
	}
	return v
}

func abs16(n int16) int16 {
	if n < 0 {
		return -n
	}
	return n
}

// ── Pick ─────────────────────────────────────────────────────────────────────

// shakeUpPickBody is the request body of ShakeUpPick.
type shakeUpPickBody struct {
	SpendID int64 `json:"spend_id"`
	Round   int16 `json:"round"` // the round the client is looking at: a stale one is refused
	Move    int   `json:"move"`  // +n raise by n, −n lower by n, 0 let it stand
}

// shakeUpPickResult is what a pick leaves for the response: the picker's own pick, and the
// round if theirs was the last pick in and it resolved.
type shakeUpPickResult struct {
	pick     dbgen.ShakeUpPick
	start    int
	cant     int
	resolved *shakeUpResolvedRound
}

// ShakeUpPick handles POST /api/tables/{id}/shake-up/pick.
//
// Body: {"spend_id", "round", "move"}. The caller's one sealed pick for the spend's open round:
// move is the stepper, +n raising the extra cost by n, −n lowering it by n, 0 letting it stand.
// A move can't reach further than the caller's own tokens. Nothing is spent until the round
// resolves. Refused (409) once the window has closed, for a round that has already resolved, for
// a player holding no tokens, and for a second pick in a round (take the first back with
// ShakeUpWithdraw); 403 for the spender. The last pick in resolves the round in the same
// transaction and the response carries the revealed round; otherwise it carries only the
// caller's own pick, and the table is told only that they have picked.
func ShakeUpPick(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body shakeUpPickBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Round < 1 {
			respondErr(w, http.StatusBadRequest, "round is required")
			return
		}
		// Range-check before the move is negated or narrowed: -MinInt64 overflows back to itself
		// and int16() of an out-of-range value wraps, so either would slip past the pool check and
		// be stored as some other pick, even a silent "let it stand".
		if body.Move < -math.MaxInt16 || body.Move > math.MaxInt16 {
			respondErr(w, http.StatusBadRequest, "move is out of range")
			return
		}
		ctx := r.Context()
		var res shakeUpPickResult
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			var inErr error
			res, inErr = shakeUpPickInTx(ctx, tx, gameID, player.ID, body)
			return inErr
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		out := map[string]any{"pick": shakeUpPickView(res.pick, res.start, res.cant), "resolved": res.resolved != nil}
		if res.resolved != nil {
			// The row read back when the pick was made has no spent figure yet; the resolved
			// round has it, so the caller's own pick in it is the one to answer with.
			for _, rp := range res.resolved.view.Picks {
				if rp.PlayerID == player.ID {
					out["pick"] = rp
				}
			}
			out["round"] = res.resolved.view
			out["next_round"] = res.resolved.next
		}
		respond(w, http.StatusOK, out)
	}
}

// shakeUpPickInTx is pick's transaction (tx is on it): lock the spend, check on the row and the
// round as they now stand that the pick may be made, record it, and resolve the round if it was
// the last one in. A refusal comes back as an *httpError, which rolls back; the events wait for
// the commit.
func shakeUpPickInTx(
	ctx context.Context, tx *PlanDeps, gameID, playerID int64, body shakeUpPickBody,
) (shakeUpPickResult, error) {
	q := tx.Q
	none := shakeUpPickResult{}
	spend, err := lockOpenShakeUpSpend(ctx, q, gameID, body.SpendID)
	if err != nil {
		return none, err
	}
	if body.Round != spend.Round {
		return none, httpErr(http.StatusConflict, shakeUpRoundGoneMsg)
	}
	if spend.PlayerID == playerID {
		return none, httpErr(http.StatusForbidden, "the spender cannot react to their own spend")
	}
	pending, err := shakeUpPendingReactors(ctx, q, gameID, spend)
	if err != nil {
		return none, fmt.Errorf("check reactors: %w", err)
	}
	if shakeUpGateClosed(pending) {
		return none, httpErr(http.StatusConflict, shakeUpGateClosedMsg)
	}
	// The pool as it stands under the lock, not the copy parseGamePlayer read.
	pool, err := q.GetShakeUpTokens(ctx, playerID)
	if err != nil {
		return none, fmt.Errorf("load tokens: %w", err)
	}
	if pool < 1 {
		return none, httpErr(http.StatusConflict, "you have no tokens to react with")
	}
	if !slices.Contains(pending, playerID) {
		return none, httpErr(http.StatusConflict, shakeUpAlreadyPickedMsg)
	}
	// A pick reaches no further than the picker's own remaining tokens.
	if max(body.Move, -body.Move) > int(pool) {
		return none, httpErr(http.StatusConflict, fmt.Sprintf("you only have %d token(s) to react with", pool))
	}
	pick, err := q.CreateShakeUpPick(ctx, dbgen.CreateShakeUpPickParams{
		SpendID: spend.ID, Round: spend.Round, PlayerID: playerID, Move: int16(body.Move),
	})
	if isUniqueViolation(err, shakeUpPickConstraint) {
		return none, httpErr(http.StatusConflict, shakeUpAlreadyPickedMsg)
	}
	if err != nil {
		return none, fmt.Errorf("record pick: %w", err)
	}
	cant, err := shakeUpCantAfford(ctx, q, spend)
	if err != nil {
		return none, err
	}
	res := shakeUpPickResult{pick: pick, start: int(spend.Extra), cant: cant}

	// Was that the last pick in? Re-read from the transaction: the round resolves here, in the
	// same transaction, or not at all.
	pending, err = shakeUpPendingReactors(ctx, q, gameID, spend)
	if err != nil {
		return none, fmt.Errorf("check reactors: %w", err)
	}
	if !shakeUpGateClosed(pending) {
		// The event carries who has picked, never what.
		broadcastEvent(ctx, tx.Manager, gameID, model.EventShakeUpPicked, model.ShakeUpPickedPayload{
			SpendID: spend.ID, Round: spend.Round, PlayerID: playerID,
		})
		return res, nil
	}
	resolved, err := resolveShakeUpRound(ctx, tx, gameID, spend)
	if err != nil {
		return none, err
	}
	res.resolved = &resolved
	return res, nil
}

// shakeUpRankLookup answers a player's rank in the act (1 = highest), for breaking a tie in who pays.
// A player with no ranking row in the act breaks a tie last, not first: rank 0 would beat rank 1.
func shakeUpRankLookup(rankings []dbgen.Ranking, category string) func(playerID int64) int {
	rankOf := map[int64]int{}
	for _, rk := range rankings {
		if string(rk.Category) == category && rk.PlayerID != nil {
			rankOf[*rk.PlayerID] = int(rk.Rank)
		}
	}
	return func(playerID int64) int {
		if r, ok := rankOf[playerID]; ok {
			return r
		}
		return math.MaxInt16
	}
}

// ── Withdraw ─────────────────────────────────────────────────────────────────

// shakeUpWithdrawBody is the request body of ShakeUpWithdraw.
type shakeUpWithdrawBody struct {
	SpendID int64 `json:"spend_id"`
	Round   int16 `json:"round"`
}

// ShakeUpWithdraw handles POST /api/tables/{id}/shake-up/withdraw.
//
// Body: {"spend_id", "round"}. Takes the caller's own pick back, which puts them in the
// who-line again, until the round resolves (owner, 2026-12-03, DECISIONS "Reacting to a
// Shake-Up spend": a pick is sealed, so undoing it tells nobody anything). The last pick in
// resolves the round, so after that there is nothing left to withdraw: a withdraw for a round
// that has resolved, or once the window has closed, is a 409. So is a withdraw by someone
// with no pick in the round.
//
// A route of its own, not a replacing pick: a pick is never overwritten, so a retried or
// doubled request can't silently change what someone chose, and the second of two picks stays a
// 409. The screen's "tap to undo" is this call, and a new pick after it is an ordinary one.
func ShakeUpWithdraw(s *db.Store, manager *hub.Manager) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameID, player, ok := parseGamePlayer(w, r, s.Q)
		if !ok {
			return
		}
		var body shakeUpWithdrawBody
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			respondErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if body.Round < 1 {
			respondErr(w, http.StatusBadRequest, "round is required")
			return
		}
		ctx := r.Context()
		err := inTx(ctx, s, manager, func(tx *PlanDeps) error {
			return shakeUpWithdrawInTx(ctx, tx, gameID, player.ID, body)
		})
		if err != nil {
			respondHTTPErr(w, r, err)
			return
		}
		respond(w, http.StatusOK, map[string]any{"withdrawn": true})
	}
}

// shakeUpWithdrawInTx is withdraw's transaction (tx is on it): lock the spend, check the round
// is still open, delete the caller's pick.
func shakeUpWithdrawInTx(
	ctx context.Context, tx *PlanDeps, gameID, playerID int64, body shakeUpWithdrawBody,
) error {
	q := tx.Q
	spend, err := lockOpenShakeUpSpend(ctx, q, gameID, body.SpendID)
	if err != nil {
		return err
	}
	if body.Round != spend.Round {
		return httpErr(http.StatusConflict, shakeUpRoundGoneMsg)
	}
	if spend.PlayerID == playerID {
		return httpErr(http.StatusForbidden, "the spender has no pick to withdraw")
	}
	pending, err := shakeUpPendingReactors(ctx, q, gameID, spend)
	if err != nil {
		return fmt.Errorf("check reactors: %w", err)
	}
	if shakeUpGateClosed(pending) {
		// The round resolved with the last pick in and nothing opened after it.
		return httpErr(http.StatusConflict, shakeUpGateClosedMsg)
	}
	n, err := q.DeleteShakeUpPick(ctx, dbgen.DeleteShakeUpPickParams{
		SpendID: spend.ID, Round: spend.Round, PlayerID: playerID,
	})
	if err != nil {
		return fmt.Errorf("withdraw pick: %w", err)
	}
	if n == 0 {
		return httpErr(http.StatusConflict, "you have no pick in this round to take back")
	}
	broadcastEvent(ctx, tx.Manager, gameID, model.EventShakeUpPickWithdrawn, model.ShakeUpPickedPayload{
		SpendID: spend.ID, Round: spend.Round, PlayerID: playerID,
	})
	return nil
}

// ── Resolution ───────────────────────────────────────────────────────────────

// shakeUpResolvedRound is a round that has just resolved.
type shakeUpResolvedRound struct {
	view model.ShakeUpRoundView
	next bool // another round opened
}

// resolveShakeUpRound resolves the spend's open round, in the transaction (and under the lock)
// of the pick that completed it: it runs game.ResolveShakeUpRound over the picks and the pools
// as they now stand, burns only the tokens that took effect, records the round and what each
// pick spent, then either opens the next round (starting from where the cost now stands) or
// leaves the window closed. spend is the locked row as it stood before the resolution. The
// round's one log line and its event are written here.
func resolveShakeUpRound(
	ctx context.Context, tx *PlanDeps, gameID int64, spend dbgen.ShakeUpSpend,
) (shakeUpResolvedRound, error) {
	q := tx.Q
	none := shakeUpResolvedRound{}
	picks, err := q.ListPicksForRound(ctx, dbgen.ListPicksForRoundParams{SpendID: spend.ID, Round: spend.Round})
	if err != nil {
		return none, fmt.Errorf("load picks: %w", err)
	}
	pools, err := q.ListShakeUpTokensByGame(ctx, gameID)
	if err != nil {
		return none, fmt.Errorf("load tokens: %w", err)
	}
	poolOf := make(map[int64]int, len(pools))
	for _, p := range pools {
		poolOf[p.ID] = int(p.ShakeUpTokens)
	}
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	if err != nil {
		return none, fmt.Errorf("load rankings: %w", err)
	}
	rankFor := shakeUpRankLookup(rankings, spend.Category)
	cant, err := shakeUpCantAfford(ctx, q, spend)
	if err != nil {
		return none, err
	}

	in := make([]gamepkg.ShakeUpPick, len(picks))
	for i, p := range picks {
		in[i] = gamepkg.ShakeUpPick{
			PlayerID: p.PlayerID, Move: int(p.Move), Pool: poolOf[p.PlayerID], Rank: rankFor(p.PlayerID),
		}
	}
	res := gamepkg.ResolveShakeUpRound(int(spend.Extra), cant, in)

	// Burn what took effect, and write down what each pick spent.
	for i, o := range res.Outcomes {
		spent := int16(o.Spent)
		if err = q.SetShakeUpPickSpent(
			ctx,
			dbgen.SetShakeUpPickSpentParams{ID: picks[i].ID, Spent: &spent},
		); err != nil {
			return none, fmt.Errorf("record spent: %w", err)
		}
		picks[i].Spent = &spent
		if o.Spent > 0 {
			if _, err = q.SubShakeUpTokens(ctx, dbgen.SubShakeUpTokensParams{
				ID: o.PlayerID, ShakeUpTokens: spent,
			}); err != nil {
				return none, fmt.Errorf("burn tokens: %w", err)
			}
		}
	}
	end := int16(res.EndExtra)
	if _, err = q.CreateShakeUpRound(ctx, dbgen.CreateShakeUpRoundParams{
		SpendID: spend.ID, Round: spend.Round, StartExtra: spend.Extra, EndExtra: end,
	}); err != nil {
		return none, fmt.Errorf("record round: %w", err)
	}
	if res.NextRound {
		err = q.OpenShakeUpRound(ctx, dbgen.OpenShakeUpRoundParams{ID: spend.ID, Extra: end})
	} else {
		err = q.SetShakeUpSpendExtra(ctx, dbgen.SetShakeUpSpendExtraParams{ID: spend.ID, Extra: end})
	}
	if err != nil {
		return none, fmt.Errorf("advance spend: %w", err)
	}

	views := make([]model.ShakeUpPickView, len(picks))
	for i, p := range picks {
		views[i] = shakeUpPickView(p, int(spend.Extra), cant)
	}
	out := shakeUpResolvedRound{
		view: model.ShakeUpRoundView{Round: spend.Round, StartExtra: spend.Extra, EndExtra: end, Picks: views},
		next: res.NextRound,
	}
	broadcastEvent(ctx, tx.Manager, gameID, model.EventShakeUpRoundResolved, model.ShakeUpRoundResolvedPayload{
		SpendID: spend.ID, Round: out.view, NextRound: out.next,
	})
	EmitShakeUpRound(ctx, q, tx.Manager, gameID, spend, out.view, out.next)
	return out, nil
}
