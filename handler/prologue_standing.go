package handler

// handler/prologue_standing.go — the Prologue's board, computed on the server and sent to every client.
//
// The server is the only place that computes the totals and the order (game.TrackPoints,
// game.RankTracks, over the values file): the client draws what it is sent. The same standing goes
// to everyone, because the board is the same for everyone (RULINGS, "The board is live, and the same
// for everyone"), and it reveals nothing sealed: a peer gained in the open round adds nothing until the
// round ends (game.PointsFacts.OpenRound), so no total depends on a track only its holder may see.
//
// Every event that moves a number carries a fresh one, and a claim is the only thing that does:
//
//   - the prologue.choice_claimed broadcast and the claim's own reply (a make, a take or a slot with
//     no asset adds points, a take scores the player it was taken from, and the claim that ends a
//     round unseals that round's peers, all in one claim, so one standing after it covers them);
//   - GET .../prologue/cards, for a client that loads or reloads.
//
// The round-3 claim that ends the Prologue ranks everyone and moves the game to the closing; its
// standing is the one every peer counts in, and the closing then draws the scores that were kept.

import (
	"context"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// loadPrologueStanding computes the board as the game stands now. Run it inside the claim's
// transaction, after the claim is written, for the standing the claim leaves.
func loadPrologueStanding(ctx context.Context, q *dbgen.Queries, gameID int64) (model.PrologueStanding, error) {
	facts, err := loadPointsFacts(ctx, q, gameID)
	if err != nil {
		return model.PrologueStanding{}, err
	}
	return standingOf(facts), nil
}

// standingOf is the board for facts: the totals in table order and each track's ranked players.
func standingOf(facts gamepkg.PointsFacts) model.PrologueStanding {
	points := gamepkg.TrackPoints(facts)
	totals := make([]model.PrologueStandingTotals, 0, len(facts.Players))
	for _, id := range facts.Players {
		totals = append(totals, model.PrologueStandingTotals{
			PlayerID:  id,
			Power:     points[id][gamepkg.PrologueTrackPower],
			Knowledge: points[id][gamepkg.PrologueTrackKnowledge],
			Esteem:    points[id][gamepkg.PrologueTrackEsteem],
		})
	}
	return model.PrologueStanding{
		ClaimsMade: len(facts.Claims),
		Totals:     totals,
		Ranked:     gamepkg.RankTracks(facts),
	}
}
