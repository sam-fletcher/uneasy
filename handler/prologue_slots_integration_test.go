//go:build integration

// handler/prologue_slots_integration_test.go — make, take or ANY for each card of a
// claimed tile, and the stale-claim guard (game/prologue_slots.go; DECISIONS,
// "Simultaneous Prologue rounds"). They drive the real claim route.

package handler

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

const staleMessage = "This tile changed while you were choosing."

// sheetTile is a tile and the sheet it is on.
type sheetTile struct {
	sheet string
	tile  gamepkg.PrologueChoice
}

// aCardOnFourTiles finds a card carried by two tiles of each of two sheets and by no
// Hailing From tile (whose tiles fill the other players' claims without touching it), and
// returns the card with the sheets' tiles: a1, a2 on one sheet and b1, b2 on the other.
func aCardOnFourTiles(t *testing.T) (card gamepkg.Card, a1, a2, b1, b2 sheetTile) {
	t.Helper()
	held := map[gamepkg.Card][]sheetTile{}
	var order []gamepkg.Card
	inHailing := map[gamepkg.Card]bool{}
	for _, s := range gamepkg.PrologueSheets {
		for _, tile := range s.Choices {
			for _, c := range tile.Cards {
				if s.Type == gamepkg.PrologueSheetHailingFrom {
					inHailing[c] = true
					continue
				}
				if _, seen := held[c]; !seen {
					order = append(order, c)
				}
				held[c] = append(held[c], sheetTile{s.Type, tile})
			}
		}
	}
	for _, c := range order {
		tiles := held[c]
		if !inHailing[c] && len(tiles) == 4 && tiles[0].sheet == tiles[1].sheet &&
			tiles[2].sheet == tiles[3].sheet && tiles[0].sheet != tiles[2].sheet {
			return c, tiles[0], tiles[1], tiles[2], tiles[3]
		}
	}
	t.Fatal("no card sits on two tiles of each of two sheets and on none of Hailing From")
	return card, a1, a2, b1, b2
}

func req(player int, st sheetTile) claimReq {
	return claimReq{player: player, sheet: st.sheet, tile: st.tile}
}

// unclaimedHailingTile is a Hailing From tile nobody has claimed, for the claims that
// only have to be made.
func (h *roundsHarness) unclaimedHailingTile() sheetTile {
	h.t.Helper()
	claimed := map[string]bool{}
	claims, err := h.q.ListPrologueChoiceClaimsByGame(context.Background(), h.game.ID)
	require.NoError(h.t, err)
	for _, c := range claims {
		claimed[c.TileID] = true
	}
	for _, tile := range hailingTiles() {
		if !claimed[tile.ID] {
			return sheetTile{gamepkg.PrologueSheetHailingFrom, tile}
		}
	}
	h.t.Fatal("every Hailing From tile is claimed")
	return sheetTile{}
}

// anysOf are the ANY recorded for one card. Other claims' ANY (the fillers' tiles share
// cards among themselves) are not these.
func (h *roundsHarness) anysOf(card gamepkg.Card) []dbgen.PrologueSlotAny {
	h.t.Helper()
	all, err := h.q.ListPrologueSlotAnysByGame(context.Background(), h.game.ID)
	require.NoError(h.t, err)
	var out []dbgen.PrologueSlotAny
	for _, a := range all {
		if a.CardSuit == string(card.Suit) && a.CardValue == card.Value {
			out = append(out, a)
		}
	}
	return out
}

// held reads who holds a card and the round it last moved in.
func (h *roundsHarness) held(card gamepkg.Card) (holderID int64, movedRound *int16) {
	h.t.Helper()
	row, err := h.q.GetPlayerCard(context.Background(), dbgen.GetPlayerCardParams{
		GameID: h.game.ID, CardSuit: string(card.Suit), CardValue: card.Value,
	})
	require.NoError(h.t, err)
	return row.PlayerID, row.MovedRound
}

// assetOwner is the owner of the asset linked to the card.
func (h *roundsHarness) assetOwner(card gamepkg.Card) int64 {
	h.t.Helper()
	suit := string(card.Suit)
	a, err := h.q.GetAssetByLinkedCard(context.Background(), dbgen.GetAssetByLinkedCardParams{
		GameID: h.game.ID, LinkedCardSuit: &suit, LinkedCardValue: &card.Value,
	})
	require.NoError(h.t, err)
	return a.OwnerID
}

// expectOK claims and requires success.
func (h *roundsHarness) expectOK(r claimReq) {
	h.t.Helper()
	res := h.claimReq(r)
	require.Equalf(h.t, http.StatusOK, res.code, "%s", res.body)
}

// roundOne has every player claim, player 0 first with a1, which makes the card.
func (h *roundsHarness) roundOne(a1 sheetTile) {
	h.t.Helper()
	h.expectOK(req(0, a1))
	for p := 1; p < len(h.players); p++ {
		h.expectOK(req(p, h.unclaimedHailingTile()))
	}
}

// A claim that says nothing of the outcomes came from a tab on the client before the
// rule: it is refused, whatever else it holds, and writes nothing.
func TestSlots_AClaimWithNoExpectedOutcomesIsRefused(t *testing.T) {
	h := newRoundsHarness(t, 2)
	tile := hailingTiles()[0]
	body := hailingClaimBody(tile, makes()...)
	delete(body, "expected_outcomes")
	h.events()
	posts := h.postCount()
	rec := postJSON(t, h.q, h.router, h.path, h.players[0], body)
	assert.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "Reload")
	body["expected_outcomes"] = []map[string]string{}
	rec = postJSON(t, h.q, h.router, h.path, h.players[0], body)
	assert.Equal(t, http.StatusConflict, rec.Code, "an empty list says nothing either: %s", rec.Body.String())

	assert.Equal(t, 0, h.claimCount())
	assert.Equal(t, 0, h.cardCount())
	assert.Equal(t, posts, h.postCount())
	assert.Empty(t, eventTypes(t, h.events()))
}

// A stale claim, one slot at a time: the picker showed something the table no longer says.
// Each refusal is a 409 with the message, and leaves no row, asset, line, ANY or event.
func TestSlots_AStaleClaimIsRefusedAndWritesNothing(t *testing.T) {
	_, a1, _, b1, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, a1)) // alice makes the card in round 1

	// Bob's picker said "make" for a card alice has since made, and so now holds.
	stale := req(1, b1)
	stale.shown = make([]gamepkg.SlotOutcome, len(b1.tile.Cards))
	for i := range stale.shown {
		stale.shown[i] = gamepkg.SlotMake
	}
	// A claim that overstates the take, too: nothing is takeable in round 1.
	overstated := req(1, b1)
	overstated.shown = make([]gamepkg.SlotOutcome, len(b1.tile.Cards))
	for i := range overstated.shown {
		overstated.shown[i] = gamepkg.SlotTake
	}
	// And one that names the right outcomes for the wrong number of cards.
	short := req(1, b1)
	short.shown = []gamepkg.SlotOutcome{gamepkg.SlotMake}

	for name, r := range map[string]claimReq{"make is now ANY": stale, "take that isn't one": overstated} {
		t.Run(name, func(t *testing.T) {
			h.events()
			assets, posts, cards := h.assetCount(), h.postCount(), h.cardCount()
			res := h.claimReq(r)
			assert.Equal(t, http.StatusConflict, res.code, res.body)
			assert.Contains(t, res.body, staleMessage)
			assert.Equal(t, 1, h.claimCount(), "a refused claim records nothing")
			assert.Equal(t, assets, h.assetCount())
			assert.Equal(t, cards, h.cardCount())
			assert.Equal(t, posts, h.postCount(), "a refused claim writes no chat line")
			assert.Equal(t, 0, h.anyCount())
			assert.Empty(t, eventTypes(t, h.events()), "a refused claim broadcasts nothing")
		})
	}
	t.Run("a list that leaves a card out", func(t *testing.T) {
		res := h.claimReq(short)
		assert.Equal(t, http.StatusConflict, res.code, res.body)
	})
	// Shown what the table says, the same claim goes through (as ANY plus a make).
	h.expectOK(req(1, b1))
}

// A make slot needs the player's name for the asset: that is a 400 before anything is
// written, not a 500 after (the claim used to fail late, inside the transaction).
func TestSlots_AMakeWithNoNameIsRefusedBeforeAnyWrite(t *testing.T) {
	h := newRoundsHarness(t, 2)
	tile := hailingTiles()[0]
	body := hailingClaimBody(tile, makes()...)
	body["card_assets"] = []map[string]string{}
	rec := postJSON(t, h.q, h.router, h.path, h.players[0], body)
	assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	assert.Equal(t, 0, h.claimCount())
	assert.Equal(t, 0, h.cardCount())
}

// A card made in round 1 is takeable in round 2, then not again in round 2 (for the
// next claimant it is ANY), then takeable in round 3. A take stamps the round; ANY
// is recorded with the player, round and tile; the one asset moves only twice.
func TestSlots_ATakeOncePerRound(t *testing.T) {
	card, a1, a2, b1, b2 := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 3)
	alice, bob, carol := h.players[0], h.players[1], h.players[2]

	// Round 1: alice makes the card; the others claim tiles that never touch it.
	h.roundOne(a1)
	holder, moved := h.held(card)
	assert.Equal(t, alice.ID, holder)
	require.NotNil(t, moved)
	assert.Equal(t, int16(1), *moved, "made in round 1")
	assert.Empty(t, h.anysOf(card), "no ANY of this card yet")

	// Round 2. Both bob's and carol's pickers show a take, both on tiles that carry it.
	round, _, _ := h.state()
	require.Equal(t, 2, round)
	bobTile, carolTile := req(1, b1), req(2, a2)
	carolSeen := pickerShows(t, h.q, h.game.ID, carol, a2.tile)
	assert.Contains(t, carolSeen, gamepkg.SlotTake, "carol's picker shows a take before bob's claim")
	bobTile.shown = pickerShows(t, h.q, h.game.ID, bob, b1.tile)
	assert.Contains(t, bobTile.shown, gamepkg.SlotTake)

	h.expectOK(bobTile)
	assert.Equal(t, bob.ID, h.assetOwner(card), "bob took alice's asset")
	holder, moved = h.held(card)
	assert.Equal(t, bob.ID, holder)
	require.NotNil(t, moved)
	assert.Equal(t, int16(2), *moved, "moved in round 2")

	// Carol claims with the picker she had: refused, because the card has moved this round.
	carolTile.shown = carolSeen
	res := h.claimReq(carolTile)
	assert.Equal(t, http.StatusConflict, res.code, res.body)
	assert.Contains(t, res.body, staleMessage)
	assert.Equal(t, bob.ID, h.assetOwner(card), "the stale claim took nothing")

	// Shown a fresh picker, the card is ANY for her: no asset, nothing moves, and the ANY
	// is recorded with her, the round and the tile.
	carolTile.shown = nil
	assert.Contains(t, pickerShows(t, h.q, h.game.ID, carol, a2.tile), gamepkg.SlotAny)
	posts := h.postCount()
	h.expectOK(carolTile)
	assert.Equal(t, bob.ID, h.assetOwner(card), "ANY takes nothing")
	holder, moved = h.held(card)
	assert.Equal(t, bob.ID, holder)
	assert.Equal(t, int16(2), *moved)
	anys := h.anysOf(card)
	require.Len(t, anys, 1)
	assert.Equal(t, carol.ID, anys[0].PlayerID)
	assert.Equal(t, int16(2), anys[0].Round)
	assert.Equal(t, a2.sheet, anys[0].SheetType)
	assert.Equal(t, a2.tile.ID, anys[0].TileID)
	assert.Equal(t, string(card.Suit), anys[0].CardSuit)
	assert.Equal(t, card.Value, anys[0].CardValue)
	// The claim's lines: the tile's asset, then its other card's make or take, then the ANY, last.
	var codes, bodies []string
	rows, err := h.pool.Query(context.Background(),
		`SELECT system_code, body FROM scene_posts WHERE game_id=$1 AND id > (SELECT coalesce(max(id),0) FROM
		 (SELECT id FROM scene_posts WHERE game_id=$1 ORDER BY id LIMIT $2) x) ORDER BY id`, h.game.ID, posts)
	require.NoError(t, err)
	for rows.Next() {
		var c, body string
		require.NoError(t, rows.Scan(&c, &body))
		codes = append(codes, c)
		bodies = append(bodies, body)
	}
	rows.Close()
	require.NotEmpty(t, codes)
	assert.Equal(t, "asset.created", codes[0], "the claim's first line is the tile's own asset")
	assert.Equal(t, "prologue.slot_any", codes[len(codes)-1], "the ANY comes after the makes and takes")
	// The line says what was gained, never "an ANY" held like a thing, and never "wild" (owner, 2026-12-10).
	last := bodies[len(bodies)-1]
	assert.Regexp(t, `gained no other asset, and \d+ on every track`, last) // the unit test pins the words
	assert.Contains(t, last, " on every track")
	assert.NotContains(t, last, "ANY")
	assert.NotContains(t, last, "wild")
	assert.NotContains(t, last, "rank")

	// Alice, last in round 2, claims a tile that doesn't carry the card.
	h.expectOK(req(0, h.unclaimedHailingTile()))

	// Round 3: the card moved in round 2, so it is takeable again, from bob.
	round, _, _ = h.state()
	require.Equal(t, 3, round)
	aliceSeen := pickerShows(t, h.q, h.game.ID, alice, b2.tile)
	assert.Contains(t, aliceSeen, gamepkg.SlotTake, "an earlier round's asset is takeable again")
	h.expectOK(req(0, b2))
	assert.Equal(t, alice.ID, h.assetOwner(card), "alice took it back from bob, round 3")
	_, moved = h.held(card)
	assert.Equal(t, int16(3), *moved)

	// Each take is kept with the player it was taken from, so the chain keeps every link: bob's tile
	// took this card from alice in round 2 and the tile's other card from carol, and alice's took
	// this one back from bob in round 3. The card's own row names only the latest move.
	takes, err := h.q.ListPrologueTakesByGame(context.Background(), h.game.ID)
	require.NoError(t, err)
	var pairs [][2]int64
	for _, tk := range takes {
		pairs = append(pairs, [2]int64{tk.FromPlayerID, tk.TakerID})
	}
	assert.Equal(t, [][2]int64{{alice.ID, bob.ID}, {carol.ID, bob.ID}, {bob.ID, alice.ID}}, pairs)
}

// A card the claimant already holds is ANY, whatever round it was made in: nothing to
// take from oneself, and no asset to make.
func TestSlots_YourOwnCardIsAnANY(t *testing.T) {
	card, a1, _, b1, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.roundOne(a1)
	require.Contains(t, pickerShows(t, h.q, h.game.ID, h.players[0], b1.tile), gamepkg.SlotAny)
	posts := h.postCount()
	h.expectOK(req(0, b1))
	assert.Equal(t, h.players[0].ID, h.assetOwner(card))
	assert.Len(t, h.anysOf(card), 1)
	// The other card is a heart on this tile, so its make adds its peer's marginalia line.
	assert.Equal(t, posts+5, h.postCount(),
		"the tile's asset, its title or law, the other card's make and its peer's marginalia, the no-asset line")
}

// Two players take one earlier-round asset at once, each through a different tile that
// carries it (a card sits on two tiles of each sheet that uses its suit). Both pickers
// showed a take; whoever gets the lock first takes it, and for the other it is now ANY:
// refused as stale, with nothing written and nothing announced for it.
func TestSlots_TwoTakesOfOneAssetAtOnce(t *testing.T) {
	card, a1, a2, b1, _ := aCardOnFourTiles(t)
	for i := range 15 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 3)
			h.roundOne(a1)
			h.events()
			assets, posts, anysBefore := h.assetCount(), h.postCount(), h.anyCount()

			results := h.claimTogether(req(1, b1), req(2, a2))
			codes := []int{results[0].code, results[1].code}
			require.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes,
				"one takes and the other is stale: %v / %v", results[0].body, results[1].body)
			winner, loser := 1, 2
			loserRes := results[1]
			if results[0].code == http.StatusConflict {
				winner, loser = 2, 1
				loserRes = results[0]
			}
			assert.Contains(t, loserRes.body, staleMessage)
			assert.Equal(t, h.players[winner].ID, h.assetOwner(card), "the winner took the asset")
			assert.Equal(t, 3+1, h.claimCount(), "round 1's three claims and the winner's")
			// The winner's other card may be one of the winner's own (round 1's filler claims
			// make cards too), which would be ANY of theirs; the loser's are never recorded.
			anys, err := h.q.ListPrologueSlotAnysByGame(context.Background(), h.game.ID)
			require.NoError(t, err)
			anys = anys[anysBefore:] // round 1's own ANY (filler claims that met) came before
			for _, a := range anys {
				assert.Equal(t, h.players[winner].ID, a.PlayerID, "the loser kept no ANY")
			}
			// Only the winner's lines: the tile's asset, its title or law, one line for each card that made or took
			// something, and one for the ANY if any. The loser's tile asset would be one more.
			lines := 1 + 1 + (2 - len(anys)) // the tile's asset, its title or law, the cards
			if len(anys) > 0 {
				lines++
			}
			var lineCodes []string
			rows, qerr := h.pool.Query(
				context.Background(),
				`SELECT system_code FROM scene_posts WHERE game_id=$1 ORDER BY id DESC LIMIT $2`,
				h.game.ID,
				h.postCount()-posts,
			)
			require.NoError(t, qerr)
			for rows.Next() {
				var c string
				require.NoError(t, rows.Scan(&c))
				lineCodes = append(lineCodes, c)
			}
			rows.Close()
			// Every take (at least the contested one) has a note line straight after its took line.
			for _, c := range lineCodes {
				if c == "asset.taken" {
					lines++
				}
			}
			assert.Equal(
				t,
				lines,
				h.postCount()-posts,
				"only the winner's claim is written (loser %d): %v",
				loser,
				lineCodes,
			)
			assert.LessOrEqual(t, h.assetCount()-assets, 3, "the loser made no asset")
			evs := eventTypes(t, h.events())
			claimed := 0
			for _, e := range evs {
				if e == model.EventPrologueChoiceClaimed {
					claimed++
				}
			}
			assert.Equal(t, 1, claimed, "only the winner is announced")
		})
	}
}

// A game parked mid-Prologue when the rule deployed holds cards with no round recorded
// (the migration adds the column empty). They read as an earlier round, so they are
// takeable, exactly as every held card was before.
func TestSlots_ACardWithNoRoundRecordedIsTakeable(t *testing.T) {
	card, a1, _, _, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	// alice made the card before the migration: a hand row with no round, and its asset.
	suit := string(card.Suit)
	_, err := h.q.CreateAssetWithLinkedCard(context.Background(), dbgen.CreateAssetWithLinkedCardParams{
		GameID: h.game.ID, OwnerID: h.players[0].ID, CreatorID: h.players[0].ID,
		AssetType: model.AssetType(gamepkg.AssetTypeForSuit(card.Suit)), Name: "Old make",
		LinkedCardSuit: &suit, LinkedCardValue: &card.Value,
	})
	require.NoError(t, err)
	_, err = h.q.InsertPlayerCard(context.Background(), dbgen.InsertPlayerCardParams{
		GameID: h.game.ID, PlayerID: h.players[0].ID, CardSuit: suit, CardValue: card.Value,
	})
	require.NoError(t, err)
	h.seedClaim(0, 1, hailingTiles()[0].ID)

	// Bob is in round 1 with no claims; he is shown a take, since no round is recorded.
	seen := pickerShows(t, h.q, h.game.ID, h.players[1], a1.tile)
	assert.Contains(t, seen, gamepkg.SlotTake)
	h.expectOK(req(1, a1))
	assert.Equal(t, h.players[1].ID, h.assetOwner(card))
	_, moved := h.held(card)
	require.NotNil(t, moved)
	assert.Equal(t, int16(1), *moved, "the take stamps the round from now on")
}

// The tile's own asset stays out of this: it is never linked to a card, so it is never takeable
// and never ANY. A claim of a tile with two ANY slots still makes the tile's asset.
func TestSlots_TheTilesOwnAssetIsUntouchedByANYs(t *testing.T) {
	h := newRoundsHarness(t, 2)
	a, b, _ := sharedCard(t)
	h.expectOK(pair(0, a))
	h.expectOK(pair(1, h.unclaimedHailingTile().tile))
	// Round 2, alice again: any tile of hers whose both cards she holds would be two ANY; with
	// the shared card one ANY. Either way the tile's asset is made and owned by her.
	before := h.assetCount()
	h.expectOK(pair(0, b))
	assert.GreaterOrEqual(t, h.assetCount(), before+1, "the tile's own asset is made")
}
