package gametest

import (
	"context"
	"fmt"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// SeedShakeUp creates a game in phase shake_up, mirroring the real BeginShakeUp
// transition (handler/shake_up.go): assets refreshed, tokens zeroed, the
// rolling step opened on the esteem category. current_row defaults to 14, the
// row live play reaches: advanceRowInner moves past the final public-record row
// (13) into the Shake-Up.
//
// A freshly-entered shake-up has ZERO tokens — players earn them by rolling in
// step 1. To exercise the spending step (step 2) in tests, pass
// WithShakeUpTokens(n) and WithShakeUpStep(game.ShakeUpStepSpending).
//
// The skeleton (players, seat order, rankings, public record) and the shared
// options (WithCurrentRow, WithRankings, WithPlan) come from seedBase.
func SeedShakeUp(ctx context.Context, q *dbgen.Queries, usernames []string, opts ...Option) (SeededGame, error) {
	cfg := applyOptions(shakeUpRow, shakeUpRow, opts)
	seeded, err := seedBase(ctx, q, usernames, cfg)
	if err != nil {
		return SeededGame{}, err
	}
	gameID := seeded.Game.ID

	// Mirror BeginShakeUp's tail.
	if err := q.RefreshAllAssets(ctx, gameID); err != nil {
		return SeededGame{}, fmt.Errorf("refresh assets: %w", err)
	}
	if err := q.ZeroShakeUpTokens(ctx, gameID); err != nil {
		return SeededGame{}, fmt.Errorf("zero tokens: %w", err)
	}

	cat := gamepkg.ShakeUpCategoryEsteem
	if cfg.shakeUpCategory != nil {
		cat = *cfg.shakeUpCategory
	}
	step := gamepkg.ShakeUpStepRolling
	if cfg.shakeUpStep != nil {
		step = *cfg.shakeUpStep
	}
	if err := q.SetShakeUpStep(ctx, dbgen.SetShakeUpStepParams{
		ID: gameID, ShakeUpCategory: &cat, ShakeUpStep: &step,
	}); err != nil {
		return SeededGame{}, fmt.Errorf("set shake-up step: %w", err)
	}

	// Mirror BeginShakeUp's real-roll tail (handler/shake_up.go): when seeding
	// step 1, open the first reverse-rank roller's roll so the roll endpoints
	// (leverage/ready) work against the seeded game exactly like a live one.
	// Skipped when the caller jumped straight to the spending step, since no
	// roll should be open there.
	if step == gamepkg.ShakeUpStepRolling {
		if err := seedFirstShakeUpRoll(ctx, q, gameID, cat); err != nil {
			return SeededGame{}, err
		}
	}

	if cfg.shakeUpTokens > 0 {
		for _, p := range seeded.Players {
			if _, err := q.AddShakeUpTokens(ctx, dbgen.AddShakeUpTokensParams{
				ID: p.ID, ShakeUpTokens: cfg.shakeUpTokens,
			}); err != nil {
				return SeededGame{}, fmt.Errorf("grant tokens to player %d: %w", p.ID, err)
			}
		}
	}

	if err := q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: gameID, Phase: model.PhaseShakeUp,
	}); err != nil {
		return SeededGame{}, fmt.Errorf("set phase: %w", err)
	}
	return reload(ctx, q, seeded)
}

// seedFirstShakeUpRoll opens category's first roller's roll: 2 base dice and
// a single actor participant (intent "aid", not ready), directly in
// stage='leverage' — mirroring handler.shakeUpOpenRollForRoller without the
// hub broadcast (nothing is subscribed to a freshly seeded game). The first
// roller is simply the first name in reverse-rank turn order, since no
// shake-up rolls exist yet at seed time.
func seedFirstShakeUpRoll(ctx context.Context, q *dbgen.Queries, gameID int64, category string) error {
	rankings, err := q.ListRankingsByGame(ctx, gameID)
	if err != nil {
		return fmt.Errorf("load rankings: %w", err)
	}
	rows := make([]gamepkg.RankingRow, 0, len(rankings))
	for _, rk := range rankings {
		rows = append(rows, gamepkg.RankingRow{
			PlayerID: rk.PlayerID, Category: string(rk.Category), Rank: rk.Rank,
		})
	}
	order := gamepkg.ShakeUpTurnOrder(category, rows)
	if len(order) == 0 {
		return nil
	}
	rollerID := order[0]

	cat := category
	roll, err := q.CreateShakeUpDiceRoll(ctx, dbgen.CreateShakeUpDiceRollParams{
		GameID: gameID, ActorID: rollerID, ShakeUpCategory: &cat,
	})
	if err != nil {
		return fmt.Errorf("create shake-up roll: %w", err)
	}
	for range 2 {
		if _, err := q.CreateDiceRollDie(ctx, dbgen.CreateDiceRollDieParams{
			RollID: roll.ID, PlayerID: rollerID, IsInterference: false,
		}); err != nil {
			return fmt.Errorf("create die: %w", err)
		}
	}
	aid := "aid"
	if err := q.CreateRollParticipant(ctx, dbgen.CreateRollParticipantParams{
		RollID: roll.ID, PlayerID: rollerID, Intent: &aid, IsReady: false,
	}); err != nil {
		return fmt.Errorf("create participant: %w", err)
	}
	return nil
}
