//go:build integration

// handler/prologue_peer_track_integration_test.go — the track a peer serves on (RULINGS,
// "Points replace the ANY bidding"). A heart a claim makes or takes is a peer, and its gainer
// picks the track on the claim sheet. The pick is sealed from every other player until the
// round it was made in ends, so these tests read the table as a second player, before and
// after the round's last claim, through every path that sends a player_cards row: the cards
// read, the claim's broadcast and the claim's reply (which is the claimer's own).
//
// Tiles used (Hailing From): capital (H K, D K), plains (S Q, S J), far_away (H K, H Q),
// frozen_lands (D K, S A), woods (D A, D Q).

package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	gamepkg "uneasy/game"
	"uneasy/model"
)

func hailingTile(t *testing.T, id string) sheetTile {
	t.Helper()
	for _, tile := range hailingTiles() {
		if tile.ID == id {
			return sheetTile{gamepkg.PrologueSheetHailingFrom, tile}
		}
	}
	t.Fatalf("no Hailing From tile %q", id)
	return sheetTile{}
}

// claimAs claims st as player, with peer tracks keyed "H|K" (a card not named gets none).
func (h *roundsHarness) claimAs(player int, st sheetTile, tracks map[string]string) *httpResult {
	h.t.Helper()
	body := h.body(req(player, st))
	picks := []map[string]string{}
	for _, c := range st.tile.Cards {
		if track, ok := tracks[string(c.Suit)+"|"+c.Value]; ok {
			picks = append(picks, map[string]string{"suit": string(c.Suit), "value": c.Value, "track": track})
		}
	}
	body["peer_tracks"] = picks
	rec := postJSON(h.t, h.q, h.router, h.path, h.players[player], body)
	return &httpResult{code: rec.Code, body: rec.Body.String()}
}

// cardRow is a row of the cards read as a client sees it.
type cardRow struct {
	PlayerID  int64   `json:"player_id"`
	CardSuit  string  `json:"card_suit"`
	CardValue string  `json:"card_value"`
	PeerTrack *string `json:"peer_track"`
}

func rowFor(rows []cardRow, suit, value string) *cardRow {
	for i := range rows {
		if rows[i].CardSuit == suit && rows[i].CardValue == value {
			return &rows[i]
		}
	}
	return nil
}

// cardsAs is GET /prologue/cards as player.
func (h *roundsHarness) cardsAs(player int) []cardRow {
	h.t.Helper()
	rr := getAs(h.t, h.q, h.router, fmt.Sprintf("/api/tables/%d/prologue/cards", h.game.ID), h.players[player])
	require.Equal(h.t, http.StatusOK, rr.Code, rr.Body.String())
	var out struct {
		Cards []cardRow `json:"cards"`
	}
	require.NoError(h.t, json.Unmarshal(rr.Body.Bytes(), &out))
	return out.Cards
}

// replyCards are the rows of a claim's own HTTP reply.
func replyCards(t *testing.T, res *httpResult) []cardRow {
	t.Helper()
	require.Equal(t, http.StatusOK, res.code, res.body)
	var out struct {
		Cards []cardRow `json:"cards"`
	}
	require.NoError(t, json.Unmarshal([]byte(res.body), &out))
	return out.Cards
}

// assertNoTrackInFrames fails if any frame the table's client was sent carries a track value.
func assertNoTrackInFrames(t *testing.T, frames []string, msg string) {
	t.Helper()
	for _, f := range frames {
		assert.NotRegexp(t, `"peer_track":\s*"`, f, msg)
	}
}

func (h *roundsHarness) postBodies(code string) []string {
	h.t.Helper()
	posts, err := h.q.ListGamePosts(h.t.Context(), h.game.ID)
	require.NoError(h.t, err)
	var out []string
	for _, p := range posts {
		if p.SystemCode != nil && *p.SystemCode == code {
			out = append(out, p.Body)
		}
	}
	return out
}

// The core of it. Alice makes a peer in round 1 and picks Esteem. Until Bob's claim ends the
// round, Bob's read of the cards, every frame the table was sent and every log line carry no
// track, though the card's row (and so its face and holder) is there. Alice's own read and her
// claim's reply carry it. Once the round has ended, Bob's read has it too.
func TestPeerTrack_SealedUntilTheRoundEnds(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.events()

	res := h.claimAs(0, hailingTile(t, "capital"), map[string]string{"H|K": "esteem"})
	reply := rowFor(replyCards(t, res), "H", "K")
	require.NotNil(t, reply)
	require.NotNil(t, reply.PeerTrack, "the claimer's own reply carries their pick")
	assert.Equal(t, "esteem", *reply.PeerTrack)

	frames := h.events()
	assertNoTrackInFrames(t, frames, "the broadcast goes to every player")
	claimed := payloadsOf[model.PrologueChoiceClaimedPayload](t, frames, model.EventPrologueChoiceClaimed)
	require.Len(t, claimed, 1, "the claim was broadcast, only without the track")
	round, _, _ := h.state()
	require.Equal(t, 1, round, "the round is still open")

	bob := rowFor(h.cardsAs(1), "H", "K")
	require.NotNil(t, bob, "another player keeps the card's row")
	assert.Equal(t, h.players[0].ID, bob.PlayerID)
	assert.Nil(t, bob.PeerTrack, "but not its track, while the round is open")
	alice := rowFor(h.cardsAs(0), "H", "K")
	require.NotNil(t, alice)
	require.NotNil(t, alice.PeerTrack, "the holder always sees their own")
	assert.Equal(t, "esteem", *alice.PeerTrack)
	assert.Empty(t, h.postBodies("prologue.round_ended"), "no reveal line yet")
	for _, p := range h.postBodies("asset.created") {
		assert.NotContains(t, p, "Esteem", "a claim's line names the peer and never its track")
	}

	// Bob's claim is the round's last.
	last := h.claimAs(1, hailingTile(t, "plains"), nil)
	require.Equal(t, http.StatusOK, last.code, last.body)
	assertNoTrackInFrames(t, h.events(), "a later claim's broadcast carries none either")
	bob = rowFor(h.cardsAs(1), "H", "K")
	require.NotNil(t, bob.PeerTrack, "the round is over: the pick is public")
	assert.Equal(t, "esteem", *bob.PeerTrack)

	lines := h.postBodies("prologue.round_ended")
	require.Len(t, lines, 1)
	assert.Contains(t, lines[0], "Round 1 is over.")
	assert.Contains(t, lines[0], "**Holding HK**")
	assert.Contains(t, lines[0], "in Esteem")
	assert.Contains(t, lines[0], fmt.Sprintf("@@%d|", h.players[0].ID), "the holder is named")
}

// Whoever takes a peer picks again, the new pick is sealed in its round, and the maker's own
// earlier pick (public once round 1 ended) is replaced.
func TestPeerTrack_ATakeOverwritesAndSealsAgain(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(claimReq{player: 0, sheet: gamepkg.PrologueSheetHailingFrom, tile: hailingTile(t, "capital").tile})
	h.expectOK(req(1, hailingTile(t, "plains")))
	h.events()

	// Round 2: Bob takes the K of hearts through far_away and serves it on Power.
	res := h.claimAs(1, hailingTile(t, "far_away"), map[string]string{"H|K": "power", "H|Q": "knowledge"})
	own := rowFor(replyCards(t, res), "H", "K")
	require.NotNil(t, own.PeerTrack)
	assert.Equal(t, "power", *own.PeerTrack)
	assertNoTrackInFrames(t, h.events(), "a take's broadcast carries no track")

	row := rowFor(h.cardsAs(0), "H", "K")
	assert.Equal(t, h.players[1].ID, row.PlayerID, "Bob holds it now")
	assert.Nil(t, row.PeerTrack, "Alice cannot read Bob's new pick until round 2 ends")
	assert.Nil(t, rowFor(h.cardsAs(0), "H", "Q").PeerTrack, "nor the peer he made")
	require.NotNil(t, rowFor(h.cardsAs(1), "H", "K").PeerTrack)

	h.expectOK(req(0, hailingTile(t, "woods")))
	row = rowFor(h.cardsAs(0), "H", "K")
	require.NotNil(t, row.PeerTrack)
	assert.Equal(t, "power", *row.PeerTrack, "overwritten, and public with the round's end")
	assert.Equal(t, "knowledge", *rowFor(h.cardsAs(0), "H", "Q").PeerTrack)
	lines := h.postBodies("prologue.round_ended")
	require.Len(t, lines, 2)
	assert.Contains(t, lines[1], "in Power")
	assert.Contains(t, lines[1], "in Knowledge")
	assert.Contains(t, lines[1], "Round 2 is over.")
}

// Nothing is written for a claim that fails the new checks, and the old tab gets the reload 409.
func TestPeerTrack_RequiredBeforeAnyWrite(t *testing.T) {
	capital := hailingTile(t, "capital")
	cases := map[string]struct {
		mutate func(body map[string]any)
		code   int
		text   string
	}{
		"no peer_tracks field at all (a tab from before) gets the reload": {
			mutate: func(b map[string]any) { delete(b, "peer_tracks"); delete(b, "peer_notes") },
			code:   http.StatusConflict, text: "Reload",
		},
		"a field with the heart left out is a 400": {
			mutate: func(b map[string]any) { b["peer_tracks"] = []map[string]string{} },
			code:   http.StatusBadRequest, text: "track is required",
		},
		"a track that is not one is a 400": {
			mutate: func(b map[string]any) {
				b["peer_tracks"] = []map[string]string{{"suit": "H", "value": "K", "track": "wealth"}}
			},
			code: http.StatusBadRequest, text: "track is required",
		},
		"a made peer with no marginalia is a 400": {
			mutate: func(b map[string]any) {
				b["peer_tracks"] = []map[string]string{{"suit": "H", "value": "K", "track": "power"}}
				b["peer_notes"] = []map[string]string{{"suit": "H", "value": "K", "text": "   "}}
			},
			code: http.StatusBadRequest, text: "marginalia",
		},
		"a made peer with no peer_notes field is a 400": {
			mutate: func(b map[string]any) {
				b["peer_tracks"] = []map[string]string{{"suit": "H", "value": "K", "track": "power"}}
				delete(b, "peer_notes")
			},
			code: http.StatusBadRequest, text: "marginalia",
		},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			h := newRoundsHarness(t, 2)
			body := h.body(req(0, capital))
			tc.mutate(body)
			h.events()
			posts, assets := h.postCount(), h.assetCount()
			rec := postJSON(t, h.q, h.router, h.path, h.players[0], body)
			require.Equal(t, tc.code, rec.Code, rec.Body.String())
			assert.Contains(t, rec.Body.String(), tc.text)
			assert.Equal(t, 0, h.claimCount(), "the claim consumed nothing")
			assert.Equal(t, assets, h.assetCount())
			assert.Equal(t, posts, h.postCount())
			assert.Equal(t, 0, h.cardCount())
			assert.Empty(t, h.events())
		})
	}
}

// A take needs a track too (and no marginalia of its own: its take note is its only one), and
// a tile with no heart never asks for either, so an old tab can still claim one.
func TestPeerTrack_TakeNeedsATrackButNoMarginalia(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, hailingTile(t, "capital")))
	h.expectOK(req(1, hailingTile(t, "plains")))
	far := hailingTile(t, "far_away")

	body := h.body(req(1, far))
	body["peer_tracks"] = []map[string]string{
		{"suit": "H", "value": "Q", "track": "power"},
	} // the K is a take: left out
	rec := postJSON(t, h.q, h.router, h.path, h.players[1], body)
	require.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
	assert.Equal(t, 2, h.claimCount(), "nothing written")

	res := h.claimAs(1, far, map[string]string{"H|K": "esteem", "H|Q": "power"})
	require.Equal(t, http.StatusOK, res.code, res.body)
	kAsset := h.cardAsset(gamepkg.Card{Suit: gamepkg.SuitHearts, Value: "K"})
	assert.Len(t, h.notesOn(kAsset.ID), 2, "the maker's serving marginalia and the take's own: no second serving one")

	// A tile with no heart: an old tab's body (no fields) is fine.
	h2 := newRoundsHarness(t, 2)
	body = h2.body(req(0, hailingTile(t, "plains")))
	delete(body, "peer_tracks")
	delete(body, "peer_notes")
	rec = postJSON(t, h2.q, h2.router, h2.path, h2.players[0], body)
	assert.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
}

// A made peer's serving marginalia is its first (position 1), has its own line straight after the
// claim's line for the asset, and is not sealed.
func TestPeerTrack_MadePeerGetsItsServingMarginalia(t *testing.T) {
	h := newRoundsHarness(t, 2)
	before := h.postCount()
	res := h.claimAs(0, hailingTile(t, "capital"), map[string]string{"H|K": "knowledge"})
	require.Equal(t, http.StatusOK, res.code, res.body)
	peer := h.cardAsset(gamepkg.Card{Suit: gamepkg.SuitHearts, Value: "K"})
	notes := h.notesOn(peer.ID)
	require.Len(t, notes, 1)
	assert.Equal(t, int16(1), notes[0].Position)
	assert.Equal(t, "Serves HK", notes[0].Text)
	codes := postCodesSince(t, h, before)
	at := slicesIndex(codes, "marginalia.added")
	require.Positive(t, at, "%v", codes)
	assert.Equal(t, "asset.created", codes[at-1], "straight after the peer's line: %v", codes)
}

// Each slot with no asset records its kind: moved when its card moved this round, held when the
// claimer already held it. The chat line says what the values file pays for it, in the owner's words.
func TestPeerTrack_NoAssetSlotRecordsItsPoints(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, hailingTile(t, "capital")))
	// Bob's frozen_lands carries D K, which Alice made this round: a slot with no asset, moved.
	h.expectOK(req(1, hailingTile(t, "frozen_lands")))
	// Round 2: Alice's far_away carries H K, which she holds: held. Its H Q is a make.
	h.expectOK(req(0, hailingTile(t, "far_away")))

	anys, err := h.q.ListPrologueSlotAnysByGame(t.Context(), h.game.ID)
	require.NoError(t, err)
	byCard := map[string]*string{}
	for _, a := range anys {
		byCard[a.CardSuit+"|"+a.CardValue] = a.Kind
	}
	require.NotNil(t, byCard["D|K"])
	assert.Equal(t, gamepkg.SlotKindMoved, *byCard["D|K"], "a card that moved this round")
	require.NotNil(t, byCard["H|K"])
	assert.Equal(t, gamepkg.SlotKindHeld, *byCard["H|K"], "a card the claimer already holds")

	bodies := h.postBodies("prologue.slot_any")
	require.Len(t, bodies, 2)
	assert.Contains(
		t,
		bodies[0],
		fmt.Sprintf("gained no other asset, and %d on every track", gamepkg.Values.NoAssetSlot["moved"]),
	)
	assert.Contains(
		t,
		bodies[1],
		fmt.Sprintf("gained no other asset, and %d on every track", gamepkg.Values.NoAssetSlot["held"]),
	)
	for _, b := range bodies {
		assert.NotContains(t, b, "ANY")
	}
}

// The round-end line comes with the claim that ends the round, in all three rounds, and only
// then: the claims before it post none.
func TestPeerTrack_RoundEndLineInEveryRound(t *testing.T) {
	h := newRoundsHarness(t, 2)
	picks := [][2]string{{"capital", "plains"}, {"far_away", "woods"}, {"seaside", "cliffs"}}
	for round, tiles := range picks {
		h.expectOK(req(0, hailingTile(t, tiles[0])))
		assert.Len(t, h.postBodies("prologue.round_ended"), round, "no line before the round's last claim")
		h.expectOK(req(1, hailingTile(t, tiles[1])))
		lines := h.postBodies("prologue.round_ended")
		require.Len(t, lines, round+1)
		assert.Contains(t, lines[round], fmt.Sprintf("Round %d is over.", round+1))
	}
	posts, err := h.q.ListGamePosts(t.Context(), h.game.ID)
	require.NoError(t, err)
	var all []string
	for _, p := range posts {
		all = append(all, p.Body)
	}
	assert.NotContains(t, strings.Join(all, "\n"), "gained ANY")
}

// A heart with no track (a peer made before the track was kept) is left out of the line, and the
// round's end never fails on it.
func TestPeerTrack_AHeartWithNoTrackIsSkipped(t *testing.T) {
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, hailingTile(t, "capital")))
	_, err := h.pool.Exec(t.Context(), `UPDATE player_cards SET peer_track = NULL WHERE game_id = $1`, h.game.ID)
	require.NoError(t, err)
	h.expectOK(req(1, hailingTile(t, "plains")))
	assert.Empty(t, h.postBodies("prologue.round_ended"))
	assert.Nil(t, rowFor(h.cardsAs(1), "H", "K").PeerTrack)
}
