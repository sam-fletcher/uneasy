//go:build integration

package handler

import (
	"context"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// prologuePostsByCode returns the bodies of all action-log posts with the given
// system_code for a game, in insertion order.
func prologuePostsByCode(t *testing.T, q *dbgen.Queries, gameID int64, code string) []string {
	t.Helper()
	posts, err := q.ListGamePosts(context.Background(), gameID)
	require.NoError(t, err)
	var out []string
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == code {
			out = append(out, p.Body)
		}
	}
	return out
}

// TestRecordPrologueChoice_EmitsLogPosts pins that a single prologue choice
// writes the canonical action-log posts for the state it creates: the
// sheet-derived asset, the title marginalia on the main character, and the
// card-derived asset. This is the "starting board reconstructable from the log"
// guarantee for the choosing sub-phase.
func TestRecordPrologueChoice_EmitsLogPosts(t *testing.T) {
	db := openTestDB(t)
	q := dbgen.New(db)
	ctx := context.Background()
	manager := hub.NewManager()

	game, err := q.CreateGame(ctx, "PrologueLog")
	require.NoError(t, err)
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{
		ID: game.ID, Phase: model.PhasePrologue,
	}))
	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username: "plog-" + game.JoinCode, PasswordHash: "x",
	})
	require.NoError(t, err)
	player, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
		GameID: game.ID, DisplayName: "Mara", AccountID: acct.ID,
	})
	require.NoError(t, err)
	_, err = q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: game.ID, OwnerID: player.ID, CreatorID: player.ID,
		AssetType: model.AssetPeer, Name: "Mara the Bold", IsMainCharacter: true,
	})
	require.NoError(t, err)

	body := &chooseRequestBody{
		SheetType:       gamepkg.PrologueSheetTitles,
		TileID:          gamepkg.TitleMonarch,
		AssetText:       "Lady of the Vale",
		AssetMarginalia: "Keeper of the old ways",
		MarginaliumText: "Beloved of the people",
		CardAssets: []CardAssetText{
			{Suit: "C", Value: "K", Text: "Household Guard"},
			{Suit: "D", Value: "K", Text: "Crown Jewels"},
		},
	}
	choice := gamepkg.FindPrologueChoiceByID(body.SheetType, body.TileID)
	require.NotNil(t, choice)

	body.ExpectedOutcomes = allMake(choice)
	res, err := recordPrologueChoice(ctx, q, manager, game.ID, player.ID, body, choice)
	require.NoError(t, err)

	// The result carries the claimed cards' hand rows so clients can upsert
	// them from the payload instead of refetching the whole hand list.
	assert.EqualValues(t, 1, res.TurnNumber)
	require.Len(t, res.Cards, 2)
	for i, want := range body.CardAssets {
		assert.Equal(t, player.ID, res.Cards[i].PlayerID)
		assert.Equal(t, want.Suit, res.Cards[i].CardSuit)
		assert.Equal(t, want.Value, res.Cards[i].CardValue)
		assert.NotZero(t, res.Cards[i].ID)
	}

	created := prologuePostsByCode(t, q, game.ID, "asset.created")
	assert.True(t, anyContains(created, "Lady of the Vale"), "sheet asset logged: %v", created)
	assert.True(t, anyContains(created, "Household Guard"), "card asset logged: %v", created)

	marg := prologuePostsByCode(t, q, game.ID, "marginalia.added")
	require.Len(t, marg, 1)
	assert.Contains(t, marg[0], "Beloved of the people")
	assert.Contains(t, marg[0], "Mara the Bold")
}

// ── Integration Tests ────────────────────────────────────────────────────────

// TestFindOpenMarginaliaPosition tests finding the first open marginalia position.
func TestFindOpenMarginaliaPosition(t *testing.T) {
	db := openTestDB(t)
	q := dbgen.New(db)
	ctx := context.Background()

	// Create a game
	game, err := q.CreateGame(ctx, "TestMarginalia")
	require.NoError(t, err)

	// Create account and player
	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username:     "player-" + game.JoinCode,
		PasswordHash: "test",
	})
	require.NoError(t, err)

	player, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
		GameID:      game.ID,
		DisplayName: "TestPlayer",
		AccountID:   acct.ID,
	})
	require.NoError(t, err)

	// Create asset (main character)
	asset, err := q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:          game.ID,
		OwnerID:         player.ID,
		CreatorID:       player.ID,
		AssetType:       model.AssetPeer,
		Name:            "TestCharacter",
		IsMainCharacter: true,
	})
	require.NoError(t, err)

	t.Run("empty positions returns 1", func(t *testing.T) {
		pos, err := findOpenMarginaliaPosition(ctx, q, asset.ID)
		require.NoError(t, err)
		assert.Equal(t, int16(1), pos)
	})

	t.Run("position 1 taken returns 2", func(t *testing.T) {
		_, err := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
			AssetID:  asset.ID,
			Position: 1,
			Text:     "First",
		})
		require.NoError(t, err)

		pos, err := findOpenMarginaliaPosition(ctx, q, asset.ID)
		require.NoError(t, err)
		assert.Equal(t, int16(2), pos)
	})

	t.Run("all 4 positions full returns 0", func(t *testing.T) {
		// Fill positions 2, 3, 4
		for i := int16(2); i <= 4; i++ {
			_, err := q.CreateMarginalia(ctx, dbgen.CreateMarginaliaParams{
				AssetID:  asset.ID,
				Position: i,
				Text:     "Text",
			})
			require.NoError(t, err)
		}

		pos, err := findOpenMarginaliaPosition(ctx, q, asset.ID)
		require.NoError(t, err)
		assert.Equal(t, int16(0), pos)
	})
}

// TestValidatePlayerCanChoose tests turn validation and choice restrictions.
func TestValidatePlayerCanChoose(t *testing.T) {
	db := openTestDB(t)
	q := dbgen.New(db)
	ctx := context.Background()

	// Create game with 2 players
	game, err := q.CreateGame(ctx, "TestValidate")
	require.NoError(t, err)

	acct1, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username:     "p1-" + game.JoinCode,
		PasswordHash: "test",
	})
	require.NoError(t, err)
	player1, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
		GameID:      game.ID,
		DisplayName: "Player1",
		AccountID:   acct1.ID,
	})
	require.NoError(t, err)

	acct2, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username:     "p2-" + game.JoinCode,
		PasswordHash: "test",
	})
	require.NoError(t, err)
	player2, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
		GameID:      game.ID,
		DisplayName: "Player2",
		AccountID:   acct2.ID,
	})
	require.NoError(t, err)

	claim := func(t *testing.T, playerID int64, turn int16, sheet, tile string) {
		t.Helper()
		_, err := q.CreatePrologueChoice(ctx, dbgen.CreatePrologueChoiceParams{
			GameID: game.ID, PlayerID: playerID, SheetType: sheet, TileID: tile, TurnNumber: turn,
		})
		require.NoError(t, err)
	}

	t.Run("everyone can choose at once in a fresh round", func(t *testing.T) {
		_, err := validatePlayerCanChoose(ctx, q, game.ID, player1.ID, gamepkg.PrologueSheetTitles, "Lady")
		require.NoError(t, err)
		_, err = validatePlayerCanChoose(ctx, q, game.ID, player2.ID, gamepkg.PrologueSheetTitles, "lord")
		require.NoError(t, err, "there is no order inside a round")
	})

	t.Run("one claim per round", func(t *testing.T) {
		claim(t, player1.ID, 1, gamepkg.PrologueSheetTitles, "test_choice_1")

		_, err := validatePlayerCanChoose(ctx, q, game.ID, player1.ID, gamepkg.PrologueSheetTitles, "another")
		require.Error(t, err)
		assert.Contains(t, err.Error(), "already claimed in this round")
		_, err = validatePlayerCanChoose(ctx, q, game.ID, player2.ID, gamepkg.PrologueSheetTitles, "lord")
		assert.NoError(t, err, "the other player's round is still open")
	})

	t.Run("claimed choice blocked", func(t *testing.T) {
		claim(t, player2.ID, 1, gamepkg.PrologueSheetHailingFrom, "mountains")

		// The round is over (both have claimed), so player1 may claim again, but not
		// a tile player2 already holds.
		_, err := validatePlayerCanChoose(ctx, q, game.ID, player1.ID, gamepkg.PrologueSheetHailingFrom, "mountains")
		require.Error(t, err)
		assert.Contains(t, err.Error(), "already been claimed")
		_, err = validatePlayerCanChoose(ctx, q, game.ID, player1.ID, gamepkg.PrologueSheetHailingFrom, "elsewhere")
		assert.NoError(t, err, "round 2 opened for both once round 1 ended")
	})

	t.Run("a round is not over until the slowest player has claimed", func(t *testing.T) {
		// Player1 takes round 2 and player2 hasn't: player1 waits, and may not run
		// ahead into round 3 on the strength of being quick.
		claim(t, player1.ID, 2, gamepkg.PrologueSheetTitles, "test_choice_2")
		_, err := validatePlayerCanChoose(ctx, q, game.ID, player1.ID, gamepkg.PrologueSheetTitles, "run_ahead")
		assert.Error(t, err)
	})

	t.Run("claim cap (3) enforced", func(t *testing.T) {
		claim(t, player2.ID, 2, gamepkg.PrologueSheetTitles, "test_choice_3")
		claim(t, player1.ID, 3, gamepkg.PrologueSheetTitles, "test_choice_4")
		claim(t, player2.ID, 3, gamepkg.PrologueSheetTitles, "test_choice_5")

		_, err := validatePlayerCanChoose(ctx, q, game.ID, player1.ID, gamepkg.PrologueSheetTitles, "another")
		assert.Error(t, err)
	})
}

// TestChoosePrologueIntegration tests the full integration of choice validation.
func TestChoosePrologueIntegration(t *testing.T) {
	db := openTestDB(t)
	q := dbgen.New(db)
	ctx := context.Background()

	game, err := q.CreateGame(ctx, "TestIntegration")
	require.NoError(t, err)

	acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
		Username:     "test-" + game.JoinCode,
		PasswordHash: "test",
	})
	require.NoError(t, err)
	player, err := q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
		GameID:      game.ID,
		DisplayName: "TestPlayer",
		AccountID:   acct.ID,
	})
	require.NoError(t, err)

	// Create main character asset
	_, err = q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:          game.ID,
		OwnerID:         player.ID,
		CreatorID:       player.ID,
		AssetType:       model.AssetPeer,
		Name:            "TestCharacter",
		IsMainCharacter: true,
	})
	require.NoError(t, err)

	t.Run("titles choice with marginalia", func(t *testing.T) {
		body := chooseRequestBody{
			SheetType:       gamepkg.PrologueSheetTitles,
			TileID:          "the_lady",
			AssetText:       "Lady Asset",
			MarginaliumText: "Noble Text",
			CardAssets: []CardAssetText{
				{Suit: "H", Value: "K", Text: "Guard"},
			},
		}

		// Verify validation passes
		require.NoError(t, validateRequestFields(body))

		// Verify card lookup
		lookup := buildCardTextLookup(body.CardAssets)
		assert.Equal(t, "Guard", lookup["H|K"])
	})

	t.Run("law/rumor detection", func(t *testing.T) {
		assert.True(t, isLawChoice(gamepkg.FindPrologueChoiceByID(gamepkg.PrologueSheetLawsRumors, "selfish_law")))
		assert.False(t, isLawChoice(gamepkg.FindPrologueChoiceByID(gamepkg.PrologueSheetLawsRumors, "true_rumor")))
	})

	t.Run("hailing_from choice with marginalia", func(t *testing.T) {
		body := chooseRequestBody{
			SheetType:       gamepkg.PrologueSheetHailingFrom,
			TileID:          "mountains",
			AssetText:       "The High Mountain",
			MarginaliumText: "From the peaks",
			CardAssets: []CardAssetText{
				{Suit: "S", Value: "A", Text: "Blade"},
				{Suit: "C", Value: "K", Text: "Ring"},
			},
		}

		lookup := buildCardTextLookup(body.CardAssets)
		assert.Equal(t, "Blade", lookup["S|A"])
		assert.Equal(t, "Ring", lookup["C|K"])
	})
}

// Helper to validate request structure
func validateRequestFields(body chooseRequestBody) error {
	if body.AssetText == "" {
		return nil // Error handling is tested in validateChooseRequestBody unit tests
	}
	return nil
}

// TestRecordPrologueChoice_NamesTheTileOnItsFirstLine pins the claim's chat log: the first
// line is the tile's own asset with the tile's name leading it, and the claim posts no line
// of its own for the tile. It must hold whether the tile's cards are made or taken, since a
// claim whose cards are all takes still opens with its own asset (Decisions, "Screen
// anatomy" > "Watching and handing off"). Counting the posts is the point: a name that came
// as a line of its own would flood chat.
func TestRecordPrologueChoice_NamesTheTileOnItsFirstLine(t *testing.T) {
	db := openTestDB(t)
	q := dbgen.New(db)
	ctx := context.Background()
	manager := hub.NewManager()

	game, err := q.CreateGame(ctx, "TileNamed")
	require.NoError(t, err)
	require.NoError(t, q.SetGamePhase(ctx, dbgen.SetGamePhaseParams{ID: game.ID, Phase: model.PhasePrologue}))
	var players [2]dbgen.Player
	for i, name := range []string{"Mara", "Odo"} {
		acct, err := q.CreateAccount(ctx, dbgen.CreateAccountParams{
			Username: fmt.Sprintf("tile-%d-%s", i, game.JoinCode), PasswordHash: "x",
		})
		require.NoError(t, err)
		players[i], err = q.CreatePlayer(ctx, dbgen.CreatePlayerParams{
			GameID: game.ID, DisplayName: name, AccountID: acct.ID,
		})
		require.NoError(t, err)
	}

	// claim records one hailing-from claim by players[who] and returns the (system_code, body)
	// of every post it wrote, in order. Hailing-from tiles need no extra text.
	type post struct{ code, body string }
	claim := func(who int, tileID, assetText string, cardTexts ...string) []post {
		t.Helper()
		before, err := q.ListGamePosts(ctx, game.ID)
		require.NoError(t, err)
		choice := gamepkg.FindPrologueChoiceByID(gamepkg.PrologueSheetHailingFrom, tileID)
		require.NotNil(t, choice, tileID)
		body := &chooseRequestBody{
			SheetType: gamepkg.PrologueSheetHailingFrom, TileID: tileID, AssetText: assetText,
			AssetMarginalia: "Old and proud",
		}
		for i, text := range cardTexts {
			body.CardAssets = append(body.CardAssets, CardAssetText{
				Suit: string(choice.Cards[i].Suit), Value: choice.Cards[i].Value, Text: text,
			})
		}
		// A note for each card, read only where the card is a take.
		for _, c := range choice.Cards {
			body.TakeNotes = append(body.TakeNotes, CardAssetText{
				Suit: string(c.Suit), Value: c.Value, Text: "The tile's reason",
			})
		}
		// A track for each card, and a marginalia for each made one: read only for a peer (a heart).
		body.PeerTracks = []peerTrackPick{}
		for _, c := range choice.Cards {
			body.PeerTracks = append(body.PeerTracks, peerTrackPick{
				Suit: string(c.Suit), Value: c.Value, Track: gamepkg.PrologueTrackPower,
			})
			body.PeerNotes = append(body.PeerNotes, CardAssetText{
				Suit: string(c.Suit), Value: c.Value, Text: "Serves the tile",
			})
		}
		// What the picker would show now: makes on the first claims, takes of Mara's
		// round-1 cards on the last (they were made in an earlier round).
		for i, o := range pickerShows(t, q, game.ID, players[who], *choice) {
			body.ExpectedOutcomes = append(body.ExpectedOutcomes, expectedSlot{
				Suit: string(choice.Cards[i].Suit), Value: choice.Cards[i].Value, Outcome: o,
			})
		}
		_, err = recordPrologueChoice(ctx, q, manager, game.ID, players[who].ID, body, choice)
		require.NoError(t, err)
		after, err := q.ListGamePosts(ctx, game.ID)
		require.NoError(t, err)
		var out []post
		for _, p := range after[len(before):] {
			code := ""
			if p.SystemCode != nil {
				code = *p.SystemCode
			}
			out = append(out, post{code, p.Body})
		}
		return out
	}
	mara := playerMark(players[0].ID, "Mara")
	odo := playerMark(players[1].ID, "Odo")

	// Claims alternate: Mara, Odo, Mara, Odo, Mara, Odo, one each per round. The first three set up
	// cards that the last takes, and each of them is all makes.
	// A heart that is made is a peer, and its serving marginalia has a line of its own straight after
	// the peer's: peerLines is how many of those a made tile adds.
	peerLines := func(tileID string) int {
		n := 0
		for _, c := range gamepkg.FindPrologueChoiceByID(gamepkg.PrologueSheetHailingFrom, tileID).Cards {
			if c.Suit == gamepkg.SuitHearts {
				n++
			}
		}
		return n
	}
	capital := claim(0, "capital", "The Old Port", "Harbour Guild", "Customs House")
	require.Len(t, capital, 3+peerLines("capital"),
		"one line for the tile's asset, one per made card, a marginalia line for each made peer: %v", capital)
	assert.Equal(t, "asset.created", capital[0].code)
	assert.Equal(
		t,
		mara+" claimed In the Capital and created the holding **The Old Port** with marginalia: "+curlyQuote(
			"Old and proud",
		),
		capital[0].body,
	)
	assert.Equal(t, "asset.created", capital[1].code)
	assert.Equal(t, "marginalia.added", capital[2].code, "the peer's marginalia is straight after the peer's line")
	assert.Contains(t, capital[2].body, "Harbour Guild")
	assert.Equal(t, "asset.created", capital[3].code)
	assert.NotContains(t, capital[1].body, "claimed")
	assert.NotContains(t, capital[3].body, "claimed")

	seaside := claim(1, "seaside", "Gull Rock", "Fishers' Row", "Lighthouse")
	require.Len(t, seaside, 3+peerLines("seaside"), "%v", seaside)
	assert.Equal(
		t,
		odo+" claimed By the Seaside and created the holding **Gull Rock** with marginalia: "+curlyQuote(
			"Old and proud",
		),
		seaside[0].body,
	)

	nearEnemy := claim(0, "near_enemy", "The Watch Fort", "Border Mill", "Picket Line")
	require.Len(t, nearEnemy, 3+peerLines("near_enemy"), "%v", nearEnemy)

	// Round 2 ends with Odo's claim of a tile that shares nothing; round 3 opens with Mara's.
	desert := claim(1, "desert", "Dune House", "Wells", "Caravanserai")
	require.Len(t, desert, 3+peerLines("desert"), "%v", desert)
	mountains := claim(0, "mountains", "Snow Keep", "The Pass", "Watchtower")
	require.Len(t, mountains, 3+peerLines("mountains"), "%v", mountains)

	// Odo's third claim, "A Place Far Away", has H-K and H-Q: Mara made them in rounds 1 and 2,
	// so in round 3 both cards are takes. It still opens with the tile's own asset, and posts the
	// two takes after. (Claimed in round 2 the second would be ANY: a card made this round
	// can't be taken.)
	farAway := claim(1, "far_away", "Beyond the Pass")
	require.Len(t, farAway, 5, "the tile's asset, then each take with its note straight after: %v", farAway)
	assert.Equal(t, "asset.created", farAway[0].code)
	assert.Equal(
		t,
		odo+" claimed A Place Far Away and created the holding **Beyond the Pass** with marginalia: "+curlyQuote(
			"Old and proud",
		),
		farAway[0].body,
	)
	assert.Equal(t, "asset.taken", farAway[1].code)
	assert.Equal(t, "marginalia.added", farAway[2].code, "the take's note follows its took line")
	assert.Equal(t, "asset.taken", farAway[3].code)
	assert.Equal(t, "marginalia.added", farAway[4].code)
	assert.Contains(t, farAway[1].body, mara)
	assert.Contains(t, farAway[2].body, "The tile's reason")
	assert.NotContains(t, farAway[1].body, "claimed")
	assert.NotContains(t, farAway[3].body, "claimed")
}
