package handler

// handler/ranking_projection.go — what the NEXT ranking update would do, from
// the plans already prepared. Two things read it, and they must agree:
//
//   - the rank mark on each row of the preparation step: what preparing this
//     plan does to the player's own rank on its track at the next update; and
//   - the Rankings sheet's After board: the track board as that update leaves it.
//
// Both come from one run of applyRankingSwaps (ranking.go) on a COPY of the
// board, so the rule for how tokens move players lives in one place and the
// sheet can never show a board the marks disagree with. Owner's ruling,
// "Preparing a plan", 2026-11-29: next update only, from what is already
// prepared, and never how a pick moves anyone else.

import (
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// engrailedLines are the rows after which the rankings update (the engrailed
// lines on the public record). isEngrailedLine in turn.go reads the same list.
var engrailedLines = [...]int16{4, 8, 12}

// nextRankingUpdate is the engrailed line the next update falls on, given the
// row the table is on: the first line at or after it. ok is false once row 13
// is reached: no update is ahead, so there is nothing to project.
func nextRankingUpdate(currentRow int16) (afterRow int16, ok bool) {
	for _, line := range engrailedLines {
		if currentRow <= line {
			return line, true
		}
	}
	return 0, false
}

// rankingBoardOf builds the mutable view applyRankingSwaps works on from the
// persisted rankings: the slot array per category (a nil slot is a dummy) and
// each player's live rank per category. runRankingUpdate and the projection
// both start here, so they read the board the same way.
func rankingBoardOf(rankings []dbgen.Ranking) (
	map[model.RankingCategory]*categorySlots,
	map[int64]map[model.RankingCategory]int16,
) {
	slots := map[model.RankingCategory]*categorySlots{
		model.CategoryPower:     new(categorySlots),
		model.CategoryKnowledge: new(categorySlots),
		model.CategoryEsteem:    new(categorySlots),
	}
	playerRank := make(map[int64]map[model.RankingCategory]int16)
	for _, rk := range rankings {
		if rk.Rank < 1 || rk.Rank > 5 {
			continue
		}
		if rk.PlayerID == nil {
			// A static dummy: the slot stays nil.
			continue
		}
		pid := *rk.PlayerID
		slots[rk.Category][rk.Rank-1] = &pid
		if _, ok := playerRank[pid]; !ok {
			playerRank[pid] = make(map[model.RankingCategory]int16)
		}
		playerRank[pid][rk.Category] = rk.Rank
	}
	return slots, playerRank
}

// slotsAfterUpdate is the board as the update would leave it with these tokens:
// applyRankingSwaps on a fresh copy of the rankings.
func slotsAfterUpdate(
	rankings []dbgen.Ranking,
	tokens []dbgen.PlanToken,
) map[model.RankingCategory]*categorySlots {
	slots, playerRank := rankingBoardOf(rankings)
	applyRankingSwaps(slots, playerRank, tokens, categorySheetPlans)
	return slots
}

// rankIn returns the player's rank (1–5) in a category's slots, 0 if absent.
func rankIn(slots map[model.RankingCategory]*categorySlots, cat model.RankingCategory, playerID int64) int16 {
	for i, pid := range slots[cat] {
		if pid != nil && *pid == playerID {
			return int16(i + 1)
		}
	}
	return 0
}

// rankMark is the glyph on a row you can pick, in words the client draws and
// names. The empty string draws nothing.
type rankMark string

const (
	rankMarkNone rankMark = ""
	// rankMarkUp — preparing it leaves you higher on the track than you are now.
	rankMarkUp rankMark = "up"
	// rankMarkDown — you fall at the next update even so.
	rankMarkDown rankMark = "down"
	// rankMarkHold — you hold where you would otherwise have fallen: it defends.
	rankMarkHold rankMark = "hold"
)

// rankMarkFor reads the three places (smaller is higher): where the player is
// now, where the next update leaves them if they prepare nothing on this
// track, and where it leaves them with this plan. The shift is how many places
// up or down, for the double arrow and the accessible name.
//
// These are PLACES among the real players, not rank numbers: a dummy's rank
// is skipped as if it didn't exist (the book: a token swaps the holder with the
// nearest real player above), so a swap across a dummy is one place, not two.
// realPlace turns a rank number into one.
//
// The mark is the final rank against NOW, never against preparing nothing, so
// it can't show a climb that only holds you in place; and a hold is drawn only
// where you'd otherwise have fallen, so it needs no words.
func rankMarkFor(current, without, with int16) (rankMark, int16) {
	switch {
	case with < current:
		return rankMarkUp, current - with
	case with > current:
		return rankMarkDown, with - current
	case without > current:
		return rankMarkHold, 0
	default:
		return rankMarkNone, 0
	}
}

// rankingProjection is the next update run on the board as it stands, ready
// to answer "and if this player also prepares plan X?" for each plan.
type rankingProjection struct {
	// AfterRow is the engrailed line the update falls after.
	AfterRow int16
	board    *eligibilityBoard
	// without is the board the update leaves from the plans already prepared.
	without map[model.RankingCategory]*categorySlots
	// layout is the board as it stands now, which fixes where the dummies sit:
	// they never move, so it answers realPlace for any outcome.
	layout map[model.RankingCategory]*categorySlots
	// nextTokenID sorts a hypothetical token last in its stack: tokens resolve
	// in placement order, and a pick made now is the newest.
	nextTokenID int64
}

// newRankingProjection returns nil when no update is ahead (row 13).
func newRankingProjection(board *eligibilityBoard, currentRow int16) *rankingProjection {
	after, ok := nextRankingUpdate(currentRow)
	if !ok {
		return nil
	}
	layout, _ := rankingBoardOf(board.rankings)
	p := &rankingProjection{
		AfterRow: after,
		board:    board,
		without:  slotsAfterUpdate(board.rankings, board.tokens),
		layout:   layout,
	}
	for _, t := range board.tokens {
		p.nextTokenID = max(p.nextTokenID, t.ID)
	}
	p.nextTokenID++
	return p
}

// Rankings is the projected board in the persisted shape, dummies included
// (a nil player on a rank nobody holds), so the track board draws it with the
// same code as settled standings.
func (p *rankingProjection) Rankings() []dbgen.Ranking {
	var out []dbgen.Ranking
	for _, cat := range rankingCategoryOrder {
		for i, pid := range p.without[cat] {
			out = append(out, dbgen.Ranking{
				GameID: p.board.gameID, PlayerID: pid, Category: cat, Rank: int16(i + 1),
			})
		}
	}
	return out
}

// realPlace is the rank's place among the real players on the track: how many
// non-dummy slots lie at or above it (1 = the top real player).
func (p *rankingProjection) realPlace(cat model.RankingCategory, rank int16) int16 {
	var n int16
	for i := int16(0); i < rank && i < int16(len(p.layout[cat])); i++ {
		if p.layout[cat][i] != nil {
			n++
		}
	}
	return n
}

// Mark is what preparing planType would do to playerID's rank on its track at
// the update: the board re-run with that one extra token.
func (p *rankingProjection) Mark(playerID int64, planType model.PlanType, cat model.RankingCategory) (rankMark, int16) {
	current, ok := p.board.rank(playerID, cat)
	if !ok {
		return rankMarkNone, 0
	}
	extra := dbgen.PlanToken{
		ID: p.nextTokenID, GameID: p.board.gameID, PlanType: planType, PlayerID: playerID,
	}
	tokens := append(append([]dbgen.PlanToken(nil), p.board.tokens...), extra)
	with := rankIn(slotsAfterUpdate(p.board.rankings, tokens), cat, playerID)
	without := rankIn(p.without, cat, playerID)
	if with == 0 || without == 0 {
		return rankMarkNone, 0
	}
	pCurrent := p.realPlace(cat, current)
	pWithout := p.realPlace(cat, without)
	pWith := p.realPlace(cat, with)
	// A pick that changes nothing gets no mark, even when the rank it leaves is a
	// climb: the climb already comes from the plans prepared, and this pick adds
	// nothing to it (owner's ruling, "Preparing a plan" amended 2026-12-01). This
	// lives here, not in rankMarkFor, because Board() calls rankMarkFor with
	// without == with on purpose: the After board must still show who climbs.
	if pWith == pWithout && pWith < pCurrent {
		return rankMarkNone, 0
	}
	return rankMarkFor(pCurrent, pWithout, pWith)
}

// ── The projected board, as every player is sent it ──────────────────────────
//
// The Rankings sheet's "After row N" board. It depends only on the plans
// already prepared, so it is game-wide: every seat gets the same answer, sent
// beside the current rankings (GET /state and GET /rankings) and not through
// plan-eligibility, which answers only for the focus player.

// rankMove is one player's move on one track at the next update, counted
// against the board as it stands now. Places are among the real players
// (realPlace), so a climb over a dummy is one place. A player who holds has no
// move: the After board marks only who moves.
type rankMove struct {
	PlayerID int64                 `json:"player_id"`
	Category model.RankingCategory `json:"category"`
	// Mark is rankMarkUp or rankMarkDown; Shift is how many places (2 or more
	// draws the double arrow).
	Mark  rankMark `json:"mark"`
	Shift int16    `json:"shift"`
}

// projectedBoard is the board the next update leaves, with who moves.
type projectedBoard struct {
	AfterRow int16           `json:"after_row"`
	Rankings []dbgen.Ranking `json:"rankings"`
	Moves    []rankMove      `json:"moves"`
}

// Board is the projection in the shape the client draws.
func (p *rankingProjection) Board() *projectedBoard {
	moves := []rankMove{} // never nil: the client reads an array
	for _, cat := range rankingCategoryOrder {
		for i, pid := range p.layout[cat] {
			if pid == nil {
				continue
			}
			after := rankIn(p.without, cat, *pid)
			if after == 0 {
				continue
			}
			mark, shift := rankMarkFor(p.realPlace(cat, int16(i+1)), p.realPlace(cat, after), p.realPlace(cat, after))
			if mark == rankMarkNone {
				continue
			}
			moves = append(moves, rankMove{PlayerID: *pid, Category: cat, Mark: mark, Shift: shift})
		}
	}
	return &projectedBoard{AfterRow: p.AfterRow, Rankings: p.Rankings(), Moves: moves}
}

// updateAhead reports whether the Rankings sheet may offer an After board:
// from the Prologue's closing (every track is set) until row 13. Callers use it
// to decide whether to READ the plan tokens at all, so it carries both tests: the
// phase keeps a lobby or a half-ranked Prologue from projecting a board nobody
// can see yet, and nextRankingUpdate says no update is ahead from row 13, where
// the token read would be wasted.
func updateAhead(game dbgen.Game) bool {
	switch game.Phase {
	case model.PhasePrologue:
		if game.PrologueRankingStep == nil || *game.PrologueRankingStep != gamepkg.PrologueStepClosing {
			return false
		}
	case model.PhaseMainEvent:
	case model.PhaseLobby, model.PhaseShakeUp, model.PhaseEnded:
		return false
	default:
		return false
	}
	_, ahead := nextRankingUpdate(game.CurrentRow)
	return ahead
}

// projectedBoardFor is the board the next update leaves, or nil when none is
// ahead (before the closing, from row 13, in the Shake-Up and after the game).
// Pure over the rows it is given, so GET /state, which already holds the
// rankings, adds one token read and no more.
func projectedBoardFor(game dbgen.Game, rankings []dbgen.Ranking, tokens []dbgen.PlanToken) *projectedBoard {
	if !updateAhead(game) {
		return nil
	}
	p := newRankingProjection(
		&eligibilityBoard{gameID: game.ID, tokens: tokens, rankings: rankings}, game.CurrentRow)
	if p == nil {
		return nil
	}
	return p.Board()
}
