package game

// shake_up.go — Pure rules for the Shake-Up (Phase 4c).
//
// Per SHAKEUP_RULES.md and PHASE4_SPEC.md:
//
//   - Categories run in fixed order: esteem → knowledge → power.
//   - Each category has two steps: (1) every player rolls and gains tokens;
//     (2) players spend tokens in reverse rank order until everyone is out.
//   - Tokens reset between categories — only step-1 results of the *current*
//     category are spendable.
//   - Each option costs 1 base token. Other players react in sealed rounds
//     (ResolveShakeUpRound): every token-holder picks once, unseen, to raise
//     or lower the extra cost or to counteract, and the round resolves when
//     the last pick is in.
//   - Each category exposes 4 options.
//
// Option semantics (effects belong in handler/, dispatched by Apply funcs):
//   esteem:    take_peer, take_artifact, break_resource, bump_knowledge
//   knowledge: take_resource, break_holding, break_peer, bump_power
//   power:     take_holding, break_artifact, claim_title, bump_esteem

import (
	"cmp"
	"errors"
	"slices"
)

// Category constants. Stored in games.shake_up_category and
// shake_up_spends.category.
const (
	ShakeUpCategoryEsteem    = "esteem"
	ShakeUpCategoryKnowledge = "knowledge"
	ShakeUpCategoryPower     = "power"
)

// Step constants. Stored in games.shake_up_step (1 = rolling, 2 = spending).
const (
	ShakeUpStepRolling  int16 = 1
	ShakeUpStepSpending int16 = 2
)

// Option key constants. Stored in shake_up_spends.option_key.
const (
	// Esteem options
	ShakeUpOptTakePeer      = "take_peer"
	ShakeUpOptTakeArtifact  = "take_artifact"
	ShakeUpOptBreakResource = "break_resource"
	ShakeUpOptBumpKnowledge = "bump_knowledge"
	// Knowledge options
	ShakeUpOptTakeResource = "take_resource"
	ShakeUpOptBreakHolding = "break_holding"
	ShakeUpOptBreakPeer    = "break_peer"
	ShakeUpOptBumpPower    = "bump_power"
	// Power options
	ShakeUpOptTakeHolding   = "take_holding"
	ShakeUpOptBreakArtifact = "break_artifact"
	ShakeUpOptClaimTitle    = "claim_title"
	ShakeUpOptBumpEsteem    = "bump_esteem"
)

// ShakeUpOptionInfo is the static metadata for a Shake-Up option.
type ShakeUpOptionInfo struct {
	Key             string
	Category        string
	Description     string
	NeedsAsset      bool   // true → spend body must include target_asset_id
	NeedsMarginalia bool   // true → spend body must also include target_marginalia_id (break options: break = tear one marginalia)
	BumpsTrack      string // non-empty for bump_X options; the track being bumped
}

// shakeUpOptions is the canonical option table. Break options tear a single
// marginalia (NeedsMarginalia) — "break = tear off one marginalia; all 4 gone →
// destroyed" — so they carry both the target asset and the chosen marginalia.
var shakeUpOptions = map[string]ShakeUpOptionInfo{
	ShakeUpOptTakePeer:     {ShakeUpOptTakePeer, ShakeUpCategoryEsteem, "Take a peer asset.", true, false, ""},
	ShakeUpOptTakeArtifact: {ShakeUpOptTakeArtifact, ShakeUpCategoryEsteem, "Take an artifact asset.", true, false, ""},
	ShakeUpOptBreakResource: {
		ShakeUpOptBreakResource, ShakeUpCategoryEsteem, "Break a resource asset.", true, true, "",
	},
	ShakeUpOptBumpKnowledge: {
		ShakeUpOptBumpKnowledge,
		ShakeUpCategoryEsteem,
		"Bump up a rank on knowledge.",
		false,
		false,
		"knowledge",
	},
	ShakeUpOptTakeResource: {
		ShakeUpOptTakeResource,
		ShakeUpCategoryKnowledge,
		"Take a resource asset.",
		true,
		false,
		"",
	},
	ShakeUpOptBreakHolding: {
		ShakeUpOptBreakHolding,
		ShakeUpCategoryKnowledge,
		"Break a holding asset.",
		true,
		true,
		"",
	},
	ShakeUpOptBreakPeer: {ShakeUpOptBreakPeer, ShakeUpCategoryKnowledge, "Break a peer asset.", true, true, ""},
	ShakeUpOptBumpPower: {
		ShakeUpOptBumpPower,
		ShakeUpCategoryKnowledge,
		"Bump up a rank on power.",
		false,
		false,
		"power",
	},
	ShakeUpOptTakeHolding: {ShakeUpOptTakeHolding, ShakeUpCategoryPower, "Take a holding asset.", true, false, ""},
	ShakeUpOptBreakArtifact: {
		ShakeUpOptBreakArtifact,
		ShakeUpCategoryPower,
		"Break an artifact asset.",
		true,
		true,
		"",
	},
	ShakeUpOptClaimTitle: {ShakeUpOptClaimTitle, ShakeUpCategoryPower, "Claim a new title.", false, false, ""},
	ShakeUpOptBumpEsteem: {
		ShakeUpOptBumpEsteem,
		ShakeUpCategoryPower,
		"Bump up a rank on esteem.",
		false,
		false,
		"esteem",
	},
}

// ShakeUpOption returns the static info for an option key, or an error if
// unknown.
func ShakeUpOption(key string) (ShakeUpOptionInfo, error) {
	info, ok := shakeUpOptions[key]
	if !ok {
		return ShakeUpOptionInfo{}, errors.New("unknown shake-up option")
	}
	return info, nil
}

// ShakeUpOptionsForCategory returns the four options available in a given
// category, in the rulebook's listed order (presentation only — no rule
// enforces ordering).
func ShakeUpOptionsForCategory(category string) []ShakeUpOptionInfo {
	switch category {
	case ShakeUpCategoryEsteem:
		return []ShakeUpOptionInfo{
			shakeUpOptions[ShakeUpOptTakePeer],
			shakeUpOptions[ShakeUpOptTakeArtifact],
			shakeUpOptions[ShakeUpOptBreakResource],
			shakeUpOptions[ShakeUpOptBumpKnowledge],
		}
	case ShakeUpCategoryKnowledge:
		return []ShakeUpOptionInfo{
			shakeUpOptions[ShakeUpOptTakeResource],
			shakeUpOptions[ShakeUpOptBreakHolding],
			shakeUpOptions[ShakeUpOptBreakPeer],
			shakeUpOptions[ShakeUpOptBumpPower],
		}
	case ShakeUpCategoryPower:
		return []ShakeUpOptionInfo{
			shakeUpOptions[ShakeUpOptTakeHolding],
			shakeUpOptions[ShakeUpOptBreakArtifact],
			shakeUpOptions[ShakeUpOptClaimTitle],
			shakeUpOptions[ShakeUpOptBumpEsteem],
		}
	}
	return nil
}

// NextShakeUpCategory returns the category that follows current, or "" if
// current is the last (power).
func NextShakeUpCategory(current string) string {
	switch current {
	case ShakeUpCategoryEsteem:
		return ShakeUpCategoryKnowledge
	case ShakeUpCategoryKnowledge:
		return ShakeUpCategoryPower
	}
	return ""
}

// ShakeUpTurnOrder returns the player IDs ordered by their rank on the
// current category, in reverse: lowest-status (rank 5) first, rank-1 last.
// dummies are skipped — they don't take turns.
func ShakeUpTurnOrder(category string, rankings []RankingRow) []int64 {
	out := make([]int64, 0, len(rankings))
	// Walk ranks 5 → 1.
	for r := int16(5); r >= 1; r-- {
		for _, rr := range rankings {
			if rr.Category != category {
				continue
			}
			if rr.Rank != r {
				continue
			}
			if rr.PlayerID == nil {
				continue // dummy
			}
			out = append(out, *rr.PlayerID)
		}
	}
	return out
}

// RankingRow mirrors a row in the rankings table without importing dbgen
// (game/ doesn't depend on db/gen).
type RankingRow struct {
	PlayerID *int64
	Category string
	Rank     int16
}

// NextShakeUpActor returns the player whose turn it is to announce a spend
// during a category's spending step. order is the reverse-rank turn order
// (lowest status first — see ShakeUpTurnOrder); hasTokens reports who still
// holds spendable tokens; lastActor is the player who committed the previous
// spend this category, or nil if none has yet.
//
// Turn order loops: after lastActor, the turn passes to the next player in
// order who still holds tokens, wrapping around. Players with no tokens are
// skipped ("Loop the turn order until everybody is out of tokens"). Returns 0
// when no one holds tokens.
func NextShakeUpActor(order []int64, hasTokens map[int64]bool, lastActor *int64) int64 {
	n := len(order)
	if n == 0 {
		return 0
	}
	start := 0
	if lastActor != nil {
		for i, pid := range order {
			if pid == *lastActor {
				start = i + 1
				break
			}
		}
	}
	for off := range n {
		pid := order[(start+off)%n]
		if hasTokens[pid] {
			return pid
		}
	}
	return 0
}

// ── Sealed reaction rounds ───────────────────────────────────────────────────
//
// Owner ruling 2026-12-03 (design board r21; RULINGS "Shake-Up", ADR-008's
// amendment). After a spend is announced, every other player holding tokens in the
// act picks once per round, unseen. A pick is one signed number, the stepper: +n
// raises the extra cost by n, −n lowers it by n, 0 lets it stand. Counteracts live
// only at the ends (SplitShakeUpMove): pressing − past 0 extra turns the rest into
// a counteract against raises, and pressing + past CAN'T AFFORD turns the rest into
// a counteract against lowers. When the last pick is in, ResolveShakeUpRound
// resolves all of them at once, in three steps that depend on no order (sum, stop at the
// ends, then counteract what is left), and spends only the tokens that took effect.

// ShakeUpPick is one reactor's sealed pick in a round, with what the resolution needs to
// know about them.
type ShakeUpPick struct {
	PlayerID int64
	Move     int // the stepper: +n raise, −n lower, 0 let it stand
	Pool     int // tokens held when the round opened (nothing is spent before the reveal)
	Rank     int // rank in the act, 1 = highest; only breaks a tie in who pays
}

// ShakeUpPickParts is a move split into what it commits to and what it only answers.
type ShakeUpPickParts struct {
	Raise         int // certain: raise the extra by this much
	Lower         int // certain: lower the extra by this much
	CounterRaises int // conditional: cancel up to this many raises, if the round's total went up
	CounterLowers int // conditional: cancel up to this many lowers, if the round's total went down
}

// shakeUpCeiling is the highest extra a round can leave: CAN'T AFFORD, the first extra the
// spender can't pay. A spend that was already past it when the round opened (only one open
// across the sealed-rounds deploy can be) keeps its extra: a round never lowers the cost by
// itself.
func shakeUpCeiling(start, cantAfford int) int { return max(cantAfford, start) }

// SplitShakeUpMove splits a stepper value for a round that opens at extra start, with
// cantAfford the first extra the spender can't pay. A raise reaches CAN'T AFFORD and no
// further, and a lower reaches 0 and no further; whatever is left of the move past an end is
// a counteract against the other direction. In the middle of the line there is no
// counteract: a move is one certain amount.
func SplitShakeUpMove(move, start, cantAfford int) ShakeUpPickParts {
	switch {
	case move > 0:
		raise := min(move, shakeUpCeiling(start, cantAfford)-start)
		return ShakeUpPickParts{Raise: raise, CounterLowers: move - raise}
	case move < 0:
		lower := min(-move, start)
		return ShakeUpPickParts{Lower: lower, CounterRaises: -move - lower}
	}
	return ShakeUpPickParts{}
}

// ShakeUpPickOutcome is what a round did to one pick.
type ShakeUpPickOutcome struct {
	PlayerID int64
	Parts    ShakeUpPickParts
	Offered  int // the pick's size, |move|: what it committed to if everything took effect
	Spent    int // tokens burned: only what took effect
}

// ShakeUpRoundResult is a resolved round.
type ShakeUpRoundResult struct {
	Outcomes []ShakeUpPickOutcome // one per pick, in the order given
	EndExtra int                  // the extra the cost now stands at
	// NextRound is true when tokens were spent on both sides and someone still holds a token
	// to react with. Every round that continues burns tokens on both sides, so the auction ends.
	NextRound bool
}

// ResolveShakeUpRound resolves a round that opened at extra start (the extra cost, 0 on a
// fresh spend) with cantAfford the first extra the spender can't pay (their remaining pool + 1,
// fixed for the spend). In three steps, none of which depends on the order of the picks:
//
//  1. Add up every raise and every lower made. A raise and a lower cancel, and both are spent.
//  2. Stop at the ends: the extra can't go below 0 or past CAN'T AFFORD. Anything beyond took
//     no effect.
//  3. Counteracts answer what is left: those against raises if the total went up, those
//     against lowers if it went down. Only one side's can fire, so a counteract never answers
//     a counteract, and it only ever answers a raise or lower that took effect.
//
// The cap comes before the counteracts (owner ruling 2026-12-03): with CAN'T AFFORD at +4, two
// raises of 3 stop at +4, so a counteract of 1 takes it to +3 and is spent; it is not wasted on
// a raise the cap would have stopped anyway.
//
// Only the tokens that took effect are spent. Where a kind was offered more than took effect,
// the spent tokens are split evenly across those who offered it, nobody paying more than they
// offered, and any remainder (at most 1 more each) goes to whoever offered the most, then
// whoever holds the most tokens (Pool), then whoever ranks highest.
func ResolveShakeUpRound(start, cantAfford int, picks []ShakeUpPick) ShakeUpRoundResult {
	parts := make([]ShakeUpPickParts, len(picks))
	var raises, lowers, counterRaises, counterLowers int
	for i, p := range picks {
		parts[i] = SplitShakeUpMove(p.Move, start, cantAfford)
		raises += parts[i].Raise
		lowers += parts[i].Lower
		counterRaises += parts[i].CounterRaises
		counterLowers += parts[i].CounterLowers
	}

	// Step 1, then 2: the net movement, stopped at the ends. What would carry past an end took no
	// effect, so it is not spent.
	ceiling := shakeUpCeiling(start, cantAfford)
	gross := start + raises - lowers
	stopped := min(max(gross, 0), ceiling)
	unspentRaises := max(0, gross-ceiling)
	unspentLowers := max(0, -gross)

	// Step 3: counteracts answer the movement that took effect.
	end := stopped
	var firedRaises, firedLowers int // counteract tokens that fired
	switch {
	case stopped > start:
		firedRaises = min(stopped-start, counterRaises)
		end -= firedRaises
	case stopped < start:
		firedLowers = min(start-stopped, counterLowers)
		end += firedLowers
	}

	// Tokens that took effect, by kind, then split across those who offered each.
	spent := [4][]int{}
	committed := func(pick func(ShakeUpPickParts) int) []int {
		out := make([]int, len(picks))
		for i := range picks {
			out[i] = pick(parts[i])
		}
		return out
	}
	kinds := [4]struct {
		committed []int
		effective int
	}{
		{committed(func(p ShakeUpPickParts) int { return p.Raise }), raises - unspentRaises},
		{committed(func(p ShakeUpPickParts) int { return p.Lower }), lowers - unspentLowers},
		{committed(func(p ShakeUpPickParts) int { return p.CounterRaises }), firedRaises},
		{committed(func(p ShakeUpPickParts) int { return p.CounterLowers }), firedLowers},
	}
	for k, kind := range kinds {
		spent[k] = splitShakeUpSpend(kind.effective, kind.committed, picks)
	}

	res := ShakeUpRoundResult{Outcomes: make([]ShakeUpPickOutcome, len(picks)), EndExtra: end}
	var raisingSide, loweringSide int
	anyTokensLeft := false
	for i, p := range picks {
		o := ShakeUpPickOutcome{
			PlayerID: p.PlayerID, Parts: parts[i], Offered: abs(p.Move),
			Spent: spent[0][i] + spent[1][i] + spent[2][i] + spent[3][i],
		}
		res.Outcomes[i] = o
		raisingSide += spent[0][i] + spent[3][i] // raises, and counteracts against lowers
		loweringSide += spent[1][i] + spent[2][i]
		anyTokensLeft = anyTokensLeft || p.Pool-o.Spent > 0
	}
	res.NextRound = raisingSide > 0 && loweringSide > 0 && anyTokensLeft
	return res
}

// splitShakeUpSpend shares total spent tokens among the players who offered one kind of
// token, committed[i] being what picks[i] offered of it. Evenly, nobody paying more than they
// offered (a share above someone's offer is spread over the others); any remainder, at most 1
// more each, goes to whoever offered the most, then whoever holds the most tokens, then
// whoever ranks highest, then the lower player id so the answer never depends on the order the
// picks came in. total never exceeds the sum of committed.
func splitShakeUpSpend(total int, committed []int, picks []ShakeUpPick) []int {
	out := make([]int, len(picks))
	var active []int
	for i, c := range committed {
		if c > 0 {
			active = append(active, i)
		}
	}
	remaining := total
	for len(active) > 0 {
		share := remaining / len(active)
		kept := active[:0:0]
		for _, i := range active {
			if committed[i] <= share {
				out[i] = committed[i] // capped by its own offer
				remaining -= committed[i]
			} else {
				kept = append(kept, i)
			}
		}
		if len(kept) == len(active) {
			// Nobody is capped any more: everyone left takes the even share, and the remainder
			// (fewer than the players left) goes one each down the tie-break.
			slices.SortFunc(kept, func(a, b int) int {
				return cmp.Or(
					cmp.Compare(committed[b], committed[a]),
					cmp.Compare(picks[b].Pool, picks[a].Pool),
					cmp.Compare(picks[a].Rank, picks[b].Rank),
					cmp.Compare(picks[a].PlayerID, picks[b].PlayerID),
				)
			})
			extra := remaining - share*len(kept)
			for n, i := range kept {
				out[i] = share
				if n < extra {
					out[i]++
				}
			}
			break
		}
		active = kept
	}
	return out
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}
