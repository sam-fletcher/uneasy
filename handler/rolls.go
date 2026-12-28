package handler

// handler/rolls.go — HTTP endpoints for the dice-roll stage machine.
//
// Server-driven flow:
//
//  1. A plan's cast makes the roll (createPlanRoll): at stage='decide_vote',
//     with one participant row per game player (actor with intent='aid',
//     others with intent=NULL) and the actor's 2 base dice. A festivity
//     guest's roll is seeded the same way but starts at stage='leverage'. A
//     duel's last roll has no participant rows, takes the bouts' dice and
//     resolves as it is made.
//
//  2. Actor calls /call-vote (→ stage='voting') or /skip-vote
//     (→ stage='leverage'). Skip path runs the leverage-entry
//     short-circuit immediately.
//
//  3. During voting: each player casts +1 or -1 via /vote. Other players
//     see only "voted: true" (server redacts). When the last vote lands,
//     the server computes adjusted_difficulty, broadcasts the full
//     ballot, and advances to leverage (running the short-circuit).
//
//  4. During leverage: non-actors pick an intent (aid/interfere) via
//     /intent. Any player commits dice via /leverage (asset) or
//     /use-banked-die. Each commit auto-unreadies opponents who can
//     still commit, auto-readies the committer if they have nothing
//     left, and writes a chat log entry. Players toggle /ready;
//     when the last unready participant readies, the server rolls and
//     resolves automatically.
//
// Stage machine internals (sweeps, seed, advance) live in rolls_stage.go.
// Pure dice math + resolution (cancellation, faces, finalize) live in
// rolls_dice.go. Chat-log entry emitters (EmitRollCommit,
// EmitRollSkipLeverage) live in system_posts.go alongside the other
// system-post helpers.

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strconv"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/model"
)

const (
	diceSides   = 6
	makeOutcome = "make"
	marOutcome  = "mar"

	stageDecideVote = "decide_vote"
	stageVoting     = "voting"
	stageLeverage   = "leverage"
	stageResolved   = "resolved"

	intentAid       = "aid"
	intentInterfere = "interfere"
)

// ── Shared request helpers ───────────────────────────────────────────────────

// requireRollAccess parses rollId from the URL, fetches the roll, and verifies
// the caller is a member of the roll's game. Returns roll and player.
func requireRollAccess(
	w http.ResponseWriter,
	r *http.Request,
	q *dbgen.Queries,
) (*dbgen.DiceRoll, *dbgen.Player, bool) {
	rollID, err := strconv.ParseInt(chi.URLParam(r, "rollId"), 10, 64)
	if err != nil {
		respondErr(w, http.StatusBadRequest, "invalid roll id")
		return nil, nil, false
	}
	roll, err := q.GetDiceRollByID(r.Context(), rollID)
	if err != nil {
		respondLookup(r.Context(), w, err, http.StatusNotFound, "roll not found")
		return nil, nil, false
	}
	player, ok := requirePlayerInGame(w, r, q, roll.GameID)
	if !ok {
		return nil, nil, false
	}
	return &roll, player, true
}

// rollIsOpen returns true when the roll has not yet been resolved.
func rollIsOpen(roll *dbgen.DiceRoll) bool {
	return roll.Result == nil
}

// requireLeverageStage writes a 409 and returns false if the roll isn't in
// the leverage stage.
func requireLeverageStage(w http.ResponseWriter, roll *dbgen.DiceRoll) bool {
	if roll.Stage != stageLeverage {
		respondErr(w, http.StatusConflict, "action only allowed in leverage stage")
		return false
	}
	return true
}

// ── Vote redaction ───────────────────────────────────────────────────────────

// voteView is the redacted/full vote shape returned to a viewer. The Vote
// pointer is nil when redacted.
type voteView struct {
	RollID   int64  `json:"roll_id"`
	PlayerID int64  `json:"player_id"`
	Voted    bool   `json:"voted"`
	Vote     *int16 `json:"vote,omitempty"`
}

// redactVotesForViewer returns the votes array tailored to viewerID. During
// stage='voting', other players' vote values are hidden; the viewer's own
// vote is always visible.
func redactVotesForViewer(
	votes []dbgen.DifficultyVote,
	stage string,
	viewerID int64,
) []voteView {
	out := make([]voteView, 0, len(votes))
	hide := stage == stageVoting
	for _, v := range votes {
		view := voteView{RollID: v.RollID, PlayerID: v.PlayerID, Voted: true}
		if !hide || v.PlayerID == viewerID {
			vv := v.Vote
			view.Vote = &vv
		}
		out = append(out, view)
	}
	return out
}

// ── GetActiveRollForGame ─────────────────────────────────────────────────────

// noRoll is the answer when there is nothing to show: no roll, so no dice, votes
// or participants either.
var noRoll = map[string]any{
	"roll":         nil,
	"dice":         []dbgen.DiceRollDice{},
	"votes":        []voteView{},
	"participants": []dbgen.DiceRollParticipant{},
}

// currentRoll is the roll the table is looking at, nil when there is none. A read
// that fails is an error, never "no roll": the client replaces what it shows with
// the answer, so that would make a roll in play vanish.
func currentRoll(ctx context.Context, q *dbgen.Queries, game *dbgen.Game) (*dbgen.DiceRoll, error) {
	// During the Shake-Up, "the active roll" is the open shake-up roll (if
	// any) — a direct, indexed lookup, rather than the interactive-roll scan
	// below (which only ever tracks is_shake_up=FALSE rolls and would need a
	// plan lookup per candidate that's meaningless once plans no longer exist).
	if game.Phase == model.PhaseShakeUp {
		roll, err := q.GetOpenShakeUpRollByGame(ctx, game.ID)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		return &roll, nil
	}

	rolls, err := q.ListDiceRollsByGame(ctx, game.ID)
	if err != nil {
		return nil, err
	}
	// 1) The latest still-open roll, if any.
	for _, roll := range slices.Backward(rolls) {
		if roll.Result == nil {
			return new(roll), nil
		}
	}
	// 2) Otherwise, a resolved roll whose plan is still being resolved. Its
	//    make/mar outcome drives the plan's option picker, and once the roll
	//    has resolved this endpoint is the only place a reloading client can
	//    recover that outcome — without it the resolution UI goes blank
	//    (every branch keys off the roll outcome) until choices are applied.
	plans, err := q.ListPlansByGame(ctx, game.ID)
	if err != nil {
		return nil, err
	}
	resolving := make(map[int64]bool, len(plans))
	for _, plan := range plans {
		resolving[plan.ID] = plan.Status == model.PlanResolving
	}
	for _, roll := range slices.Backward(rolls) {
		if roll.PlanID != nil && resolving[*roll.PlanID] {
			return new(roll), nil
		}
	}
	return nil, nil
}

// rollAnswer is a roll with its dice, votes and participants, as this viewer may
// see them. Each is a list the client takes as the whole truth, so one that can't
// be read fails the answer instead of leaving it empty.
func rollAnswer(ctx context.Context, q *dbgen.Queries, roll *dbgen.DiceRoll, viewerID int64) (map[string]any, error) {
	dice, err := q.ListDiceByRoll(ctx, roll.ID)
	if err != nil {
		return nil, fmt.Errorf("dice of a roll: %w", err)
	}
	votes, err := q.ListVotesByRoll(ctx, roll.ID)
	if err != nil {
		return nil, fmt.Errorf("votes of a roll: %w", err)
	}
	parts, err := q.ListParticipantsByRoll(ctx, roll.ID)
	if err != nil {
		return nil, fmt.Errorf("participants of a roll: %w", err)
	}
	answer := map[string]any{
		"roll":         roll,
		"dice":         dice,
		"votes":        redactVotesForViewer(votes, roll.Stage, viewerID),
		"participants": parts,
	}
	if roll.IsShakeUp && roll.ResolvedAt.Valid {
		follows, err := shakeUpWhatFollowed(ctx, q, roll)
		if err != nil {
			return nil, fmt.Errorf("what followed a roll: %w", err)
		}
		answer["shake_up_next"] = follows
	}
	return answer, nil
}

// respondRoll answers a roll as rollAnswer builds it.
func respondRoll(ctx context.Context, w http.ResponseWriter, q *dbgen.Queries, roll *dbgen.DiceRoll, viewerID int64) {
	answer, err := rollAnswer(ctx, q, roll, viewerID)
	if err != nil {
		respondReadFailed(ctx, w, "a roll", err)
		return
	}
	respond(w, http.StatusOK, answer)
}

// GetActiveRollForGame handles GET /api/tables/:id/rolls/active: the roll the
// table is looking at, in the shape of GET /api/rolls/{rollId}, and beside it
// `waiting`, the roll whose dice this player is still owed (addWaitingRoll).
func GetActiveRollForGame(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// The game comes with the seat, in one read, so there is no second read
		// of it to fail and fall through to the wrong phase's rule.
		game, player, ok := parseGamePlayerGame(w, r, s.Q)
		if !ok {
			return
		}
		ctx := r.Context()

		roll, err := currentRoll(ctx, s.Q, &game)
		if err != nil {
			respondReadFailed(ctx, w, "the active roll", err)
			return
		}
		answer := maps.Clone(noRoll)
		if roll != nil {
			answer, err = rollAnswer(ctx, s.Q, roll, player.ID)
			if err != nil {
				respondReadFailed(ctx, w, "the active roll", err)
				return
			}
		}
		addWaitingRoll(ctx, s.Q, answer, game.ID, player.ID)
		respond(w, http.StatusOK, answer)
	}
}

// ── GetRoll ──────────────────────────────────────────────────────────────────

// GetRoll handles GET /api/rolls/:rollId.
func GetRoll(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		roll, player, ok := requireRollAccess(w, r, s.Q)
		if !ok {
			return
		}
		respondRoll(r.Context(), w, s.Q, roll, player.ID)
	}
}
