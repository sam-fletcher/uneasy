//go:build integration

// handler/prologue_take_note_integration_test.go — the take's note and the room kept on
// card assets (game/prologue_marginalia_cap.go; DECISIONS, "Simultaneous Prologue rounds").
// They drive the real claim route and the real marginalia route. Assertions run on the
// test goroutine; the goroutines only send.

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// cardAsset is the asset linked to a card.
func (h *roundsHarness) cardAsset(card gamepkg.Card) dbgen.Asset {
	h.t.Helper()
	suit := string(card.Suit)
	a, err := h.q.GetAssetByLinkedCard(context.Background(), dbgen.GetAssetByLinkedCardParams{
		GameID: h.game.ID, LinkedCardSuit: &suit, LinkedCardValue: &card.Value,
	})
	require.NoError(h.t, err)
	return a
}

func (h *roundsHarness) notesOn(assetID int64) []dbgen.Marginalium {
	h.t.Helper()
	m, err := h.q.ListMarginaliaByAsset(context.Background(), assetID)
	require.NoError(h.t, err)
	return m
}

// seedNotes writes n notes straight to an asset, as a game parked before the deploy had them.
func (h *roundsHarness) seedNotes(assetID int64, n int) {
	h.t.Helper()
	have := len(h.notesOn(assetID))
	for i := range n {
		_, err := h.q.CreateMarginalia(context.Background(), dbgen.CreateMarginaliaParams{
			AssetID: assetID, Position: int16(have + i + 1), Text: fmt.Sprintf("Parked note %d", have+i+1),
		})
		require.NoError(h.t, err)
	}
}

func (h *roundsHarness) addNotePath(assetID int64) string {
	return fmt.Sprintf("/api/assets/%d/marginalia", assetID)
}

// addNote is the player adding a note to an asset through the route.
func (h *roundsHarness) addNote(player int, assetID int64, text string) *httpResult {
	rec := postJSON(h.t, h.q, h.router, h.addNotePath(assetID), h.players[player], map[string]string{"text": text})
	return &httpResult{code: rec.Code, body: rec.Body.String()}
}

// sendReq is one prepared request, for a start-gate race.
type sendReq struct {
	path string
	tok  string
	raw  []byte
	// lag holds the send back after the gate opens, so a test can tilt which of two
	// requests reaches the lock first and see both orders.
	lag time.Duration
}

func (h *roundsHarness) prepareAdd(player int, assetID int64, text string) sendReq {
	raw, err := json.Marshal(map[string]string{"text": text})
	require.NoError(h.t, err)
	return sendReq{path: h.addNotePath(assetID), tok: sessionCookie(h.t, h.q, h.players[player]), raw: raw}
}

func (h *roundsHarness) prepareClaim(r claimReq) sendReq {
	raw, err := json.Marshal(h.body(r))
	require.NoError(h.t, err)
	return sendReq{path: h.path, tok: sessionCookie(h.t, h.q, h.players[r.player]), raw: raw}
}

// together sends the requests at the same instant and returns each result in order.
func (h *roundsHarness) together(reqs ...sendReq) []*httpResult {
	out := make([]*httpResult, len(reqs))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i := range reqs {
		wg.Go(func() {
			<-start
			time.Sleep(reqs[i].lag)
			rec := sendJSON(h.t, h.router, reqs[i].path, reqs[i].tok, reqs[i].raw)
			out[i] = &httpResult{code: rec.Code, body: rec.Body.String()}
		})
	}
	close(start)
	wg.Wait()
	return out
}

// finishRound has every player who has not claimed in the open round claim a tile no
// test card sits on.
func (h *roundsHarness) finishRound(except ...int) {
	h.t.Helper()
	_, claimants, _ := h.state()
	for p := range h.players {
		skip := false
		for _, e := range except {
			skip = skip || e == p
		}
		for _, id := range claimants {
			if !skip && id == h.players[p].ID {
				h.expectOK(req(p, h.unclaimedHailingTile()))
			}
		}
	}
}

func postCodesSince(t *testing.T, h *roundsHarness, before int) []string {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.game.ID)
	require.NoError(t, err)
	var out []string
	for _, p := range posts[before:] {
		code := ""
		if p.SystemCode != nil {
			code = *p.SystemCode
		}
		out = append(out, code)
	}
	return out
}

// A take with no note is a 400 and writes nothing: no claim, no asset moved, no line, no event.
func TestTakeNote_ATakeWithNoNoteIsRefusedBeforeAnyWrite(t *testing.T) {
	card, a1, _, b1, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.roundOne(a1)
	owner := h.assetOwner(card)

	for name, mutate := range map[string]func(body map[string]any){
		"no take_notes at all": func(body map[string]any) { delete(body, "take_notes") },
		"a blank note": func(body map[string]any) {
			body["take_notes"] = []map[string]string{{"suit": string(card.Suit), "value": card.Value, "text": "   "}}
		},
		"a note for another card": func(body map[string]any) {
			body["take_notes"] = []map[string]string{{"suit": "X", "value": "Z", "text": "Because"}}
		},
		"a note too long": func(body map[string]any) {
			body["take_notes"] = []map[string]string{{
				"suit": string(card.Suit), "value": card.Value, "text": strings.Repeat("x", maxMarginaliaLen+1),
			}}
		},
	} {
		t.Run(name, func(t *testing.T) {
			h.events()
			posts, assets, claims := h.postCount(), h.assetCount(), h.claimCount()
			body := h.body(req(1, b1))
			mutate(body)
			rec := postJSON(t, h.q, h.router, h.path, h.players[1], body)
			assert.Equal(t, http.StatusBadRequest, rec.Code, rec.Body.String())
			assert.Equal(t, claims, h.claimCount())
			assert.Equal(t, assets, h.assetCount())
			assert.Equal(t, posts, h.postCount(), "a refused claim writes no line")
			assert.Equal(t, owner, h.assetOwner(card), "nothing was taken")
			assert.Empty(t, h.notesOn(h.cardAsset(card).ID))
			assert.Empty(t, eventTypes(t, h.events()), "a refused claim announces nothing")
		})
	}
}

// A take's note lands on the taken asset at its first open position, is announced, and its
// line comes straight after the claim's "took" line. A note sent for a slot that is not a
// take is never written.
func TestTakeNote_TheNoteIsWrittenAndItsLineFollowsTheTookLine(t *testing.T) {
	card, a1, _, b1, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, a1))
	asset := h.cardAsset(card)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "Alice's own note").code)
	// A gap: a second note at position 3, as a torn-and-removed one would leave. The take's note
	// goes to the first open position (2), not after the last (4), and not at count + 1 (3, taken).
	_, err := h.q.CreateMarginalia(context.Background(), dbgen.CreateMarginaliaParams{
		AssetID: asset.ID, Position: 3, Text: "Alice's note after the gap",
	})
	require.NoError(t, err)
	h.expectOK(req(1, h.unclaimedHailingTile()))

	h.events()
	before := h.postCount()
	body := h.body(req(1, b1))
	body["take_notes"] = []map[string]string{
		{"suit": string(card.Suit), "value": card.Value, "text": "  The tile's reason  "},
		// A note for the tile's other card, which bob makes: ignored.
		{"suit": string(b1.tile.Cards[1].Suit), "value": b1.tile.Cards[1].Value, "text": "Never written"},
	}
	if b1.tile.Cards[1] == card {
		body["take_notes"] = body["take_notes"].([]map[string]string)[:1]
	}
	rec := postJSON(t, h.q, h.router, h.path, h.players[1], body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	notes := h.notesOn(asset.ID)
	require.Len(t, notes, 3)
	assert.Equal(t, int16(2), notes[1].Position, "the first open position, in the gap")
	assert.Equal(t, "The tile's reason", notes[1].Text, "trimmed")
	assert.Equal(t, int16(3), notes[2].Position, "the note after the gap stays where it was")
	assert.Equal(t, h.players[1].ID, h.assetOwner(card))

	// Lines: the tile's asset, then (in the tile's card order) each make or take, a take's
	// note straight after its "took" line.
	codes := postCodesSince(t, h, before)
	took := slicesIndex(codes, "asset.taken")
	require.GreaterOrEqual(t, took, 0, "%v", codes)
	require.Less(t, took+1, len(codes), "%v", codes)
	assert.Equal(t, "marginalia.added", codes[took+1], "the note's line is straight after the took line: %v", codes)
	// The take's note, and the made peer's serving marginalia if the tile's other card is a heart.
	wantNotes := 1
	if b1.tile.Cards[0].Suit == gamepkg.SuitHearts && b1.tile.Cards[0] != card ||
		b1.tile.Cards[1].Suit == gamepkg.SuitHearts && b1.tile.Cards[1] != card {
		wantNotes = 2
	}
	assert.Equal(t, wantNotes, strings.Count(strings.Join(codes, " "), "marginalia.added"), "%v", codes)

	evs := eventTypes(t, h.events())
	assert.Contains(t, evs, model.EventMarginaliaAdded)
	// The tile's other card was made, and its ignored note written nowhere.
	other := b1.tile.Cards[1]
	if other == card {
		other = b1.tile.Cards[0]
	}
	for _, n := range h.notesOn(h.cardAsset(other).ID) {
		assert.NotEqual(t, "Never written", n.Text, "a note sent for a make is read nowhere")
	}
}

func slicesIndex(s []string, v string) int {
	for i, x := range s {
		if x == v {
			return i
		}
	}
	return -1
}

// A game parked mid-Prologue across the deploy may hold a card asset with four notes. Its
// take writes no note and asks for none; nothing already written is removed.
func TestTakeNote_AFullAssetIsTakenWithNoNote(t *testing.T) {
	card, a1, _, b1, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.roundOne(a1)
	asset := h.cardAsset(card)
	h.seedNotes(asset.ID, 4)
	h.events()

	body := h.body(req(1, b1))
	delete(body, "take_notes")
	rec := postJSON(t, h.q, h.router, h.path, h.players[1], body)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, h.players[1].ID, h.assetOwner(card))
	assert.Len(t, h.notesOn(asset.ID), 4, "no note was added, and none removed")
	// The take adds no note to the full asset (the tile's other card may be a made peer, whose own
	// marginalia is on another asset).
	for _, p := range payloadsOf[model.MarginaliaPayload](t, h.events(), model.EventMarginaliaAdded) {
		assert.NotEqual(t, asset.ID, p.AssetID, "no note on the full asset")
	}
}

// The cap on a card asset, stage by stage: 2 in rounds 1 and 2, 3 in round 3, 4 once every
// claim is made. A tile asset and the main character are never held to it.
func TestTakeNote_TheRoomKeptOnCardAssets(t *testing.T) {
	card, a1, _, _, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 3)
	h.expectOK(req(0, a1))
	asset := h.cardAsset(card)
	require.Equal(t, h.players[0].ID, asset.OwnerID)

	// Round 1: two notes, not a third.
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "one").code)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "two").code)
	h.events()
	posts := h.postCount()
	res := h.addNote(0, asset.ID, "three")
	assert.Equal(t, http.StatusConflict, res.code, res.body)
	assert.Contains(t, res.body, "Room kept for the story of a take: opens in round 3")
	assert.Len(t, h.notesOn(asset.ID), 2)
	assert.Equal(t, posts, h.postCount(), "a refused add writes no line")
	assert.Empty(t, eventTypes(t, h.events()), "a refused add announces nothing")

	// Tile assets and the main character are not capped: fill each to four, then the usual 400.
	tileAssetID := h.firstTileAsset(0)
	for i := len(h.notesOn(tileAssetID)); i < 4; i++ {
		res := h.addNote(0, tileAssetID, fmt.Sprintf("tile %d", i))
		assert.Equal(t, http.StatusCreated, res.code, res.body)
	}
	assert.Equal(t, http.StatusBadRequest, h.addNote(0, tileAssetID, "a fifth").code)
	mcID, err := findMainCharacter(context.Background(), h.q, h.players[0].ID)
	require.NoError(t, err)
	for i := len(h.notesOn(mcID)); i < 4; i++ {
		res := h.addNote(0, mcID, fmt.Sprintf("mc %d", i))
		assert.Equal(t, http.StatusCreated, res.code, res.body)
	}

	// Round 2: still two.
	h.finishRound(0)
	h.expectOK(req(0, h.unclaimedHailingTile())) // alice's second claim, ending round 1
	round, _, _ := h.state()
	require.Equal(t, 2, round)
	res = h.addNote(0, asset.ID, "three")
	assert.Equal(t, http.StatusConflict, res.code, res.body)
	assert.Contains(t, res.body, "opens in round 3")

	// Round 3: a third, not a fourth, and the fourth waits for the end of the rounds.
	h.finishRound()
	round, _, _ = h.state()
	require.Equal(t, 3, round)
	res = h.addNote(0, asset.ID, "three")
	assert.Equal(t, http.StatusCreated, res.code, res.body)
	res = h.addNote(0, asset.ID, "four")
	assert.Equal(t, http.StatusConflict, res.code, res.body)
	assert.Contains(t, res.body, "Room kept for the story of a take: opens when the rounds end")

	// Every claim made: the usual four.
	h.finishRound()
	fresh, err := h.q.GetGameByID(context.Background(), h.game.ID)
	require.NoError(t, err)
	require.NotNil(t, fresh.PrologueRankingStep, "every claim is made")
	res = h.addNote(0, asset.ID, "four")
	assert.Equal(t, http.StatusCreated, res.code, res.body)
	assert.Len(t, h.notesOn(asset.ID), 4)
}

// firstTileAsset is the id of the tile asset the player made with their first claim.
func (h *roundsHarness) firstTileAsset(player int) int64 {
	h.t.Helper()
	var id int64
	require.NoError(h.t, h.pool.QueryRow(context.Background(),
		`SELECT id FROM assets WHERE game_id=$1 AND owner_id=$2 AND linked_card_suit IS NULL
		   AND NOT is_main_character ORDER BY id LIMIT 1`, h.game.ID, h.players[player].ID).Scan(&id))
	return id
}

// A game outside the Prologue is unchanged: a card-linked asset still takes its fourth note.
func TestTakeNote_NoCapOutsideThePrologue(t *testing.T) {
	card, a1, _, _, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, a1))
	asset := h.cardAsset(card)
	require.NoError(t, h.q.SetGamePhase(context.Background(),
		dbgen.SetGamePhaseParams{ID: h.game.ID, Phase: model.PhaseMainEvent}))
	for i := range 4 {
		res := h.addNote(0, asset.ID, fmt.Sprintf("note %d", i))
		assert.Equal(t, http.StatusCreated, res.code, res.body)
	}
}

// A game parked above the round's cap keeps every note; the cap only blocks more.
func TestTakeNote_AParkedAssetAboveTheCapKeepsItsNotes(t *testing.T) {
	card, a1, _, _, _ := aCardOnFourTiles(t)
	h := newRoundsHarness(t, 2)
	h.expectOK(req(0, a1))
	asset := h.cardAsset(card)
	h.seedNotes(asset.ID, 3)
	res := h.addNote(0, asset.ID, "another")
	assert.Equal(t, http.StatusConflict, res.code, res.body)
	assert.Contains(t, res.body, "opens when the rounds end", "three notes in round 1 wait for the end")
	assert.Len(t, h.notesOn(asset.ID), 3)
}

// Two adds at once on a card asset one below its cap: one lands and one is refused, so
// the total is the cap, never over it. Without the game lock both read "1 note" and both insert.
func TestTakeNote_TwoAddsAtOnceOneBelowTheCap(t *testing.T) {
	card, a1, _, _, _ := aCardOnFourTiles(t)
	for i := range 15 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h := newRoundsHarness(t, 2)
			h.expectOK(req(0, a1))
			asset := h.cardAsset(card)
			require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "first").code)

			results := h.together(h.prepareAdd(0, asset.ID, "left"), h.prepareAdd(0, asset.ID, "right"))
			codes := []int{results[0].code, results[1].code}
			assert.ElementsMatch(t, []int{http.StatusCreated, http.StatusConflict}, codes,
				"%s / %s", results[0].body, results[1].body)
			assert.Len(t, h.notesOn(asset.ID), 2, "the total equals the cap")
		})
	}
}

// roundThreeAtTwo is a three-player game in round 3 where alice's card asset holds two notes of
// her own and is still hers; bob may take it with b1.
func roundThreeAtTwo(t *testing.T) (h *roundsHarness, asset dbgen.Asset, card gamepkg.Card, b1 sheetTile) {
	t.Helper()
	card, a1, _, b1, _ := aCardOnFourTiles(t)
	h = newRoundsHarness(t, 3)
	h.expectOK(req(0, a1))
	asset = h.cardAsset(card)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "one").code)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "two").code)
	h.finishRound(0)
	h.expectOK(req(0, h.unclaimedHailingTile()))
	h.finishRound()
	round, _, _ := h.state()
	require.Equal(t, 3, round)
	require.Equal(t, h.players[0].ID, h.assetOwner(card), "unmoved since round 1")
	return h, asset, card, b1
}

func (h *roundsHarness) noteTexts(assetID int64) []string {
	var texts []string
	for _, n := range h.notesOn(assetID) {
		texts = append(texts, n.Text)
	}
	return texts
}

// The add's turn first: alice's note makes 3, the cap for round 3, and the take's note is
// the fourth. Both land.
func TestTakeNote_TheAddThenTheTakeBothLand(t *testing.T) {
	h, asset, card, b1 := roundThreeAtTwo(t)
	require.Equal(t, http.StatusCreated, h.addNote(0, asset.ID, "owner's third").code)
	rec := postJSON(t, h.q, h.router, h.path, h.players[1], h.body(req(1, b1)))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Len(t, h.notesOn(asset.ID), 4)
	assert.Contains(t, h.noteTexts(asset.ID), "Taken for "+string(card.Suit)+card.Value)
	assert.Equal(t, h.players[1].ID, h.assetOwner(card))
}

// The take's turn first: the asset is bob's, and alice's add is refused (403, not hers any
// more). It holds 3: her two and the take's.
func TestTakeNote_TheTakeThenTheAddIsRefused(t *testing.T) {
	h, asset, card, b1 := roundThreeAtTwo(t)
	rec := postJSON(t, h.q, h.router, h.path, h.players[1], h.body(req(1, b1)))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, http.StatusForbidden, h.addNote(0, asset.ID, "owner's third").code)
	assert.Len(t, h.notesOn(asset.ID), 3)
	assert.Contains(t, h.noteTexts(asset.ID), "Taken for "+string(card.Suit)+card.Value)
}

// An add and a take of the same asset at once, in round 3, with the asset at 2: the invariant
// whichever order they queue in. The take always lands, with its note, and the asset is never
// over four; neither interleaves with the other, so their positions never collide. The two
// orders themselves are pinned one at a time by the two tests above; here the start is tilted
// so a run usually sees both, but how many of each is timing, so it is logged, never asserted.
func TestTakeNote_AnAddAndATakeOfTheSameAssetAtOnce(t *testing.T) {
	addFirst, takeFirst := 0, 0
	for i := range 15 {
		t.Run(fmt.Sprintf("game %d", i), func(t *testing.T) {
			h, asset, card, b1 := roundThreeAtTwo(t)
			// Tilt the start so both orders turn up: the take a little late, level, the add a little late.
			addReq, takeReq := h.prepareAdd(0, asset.ID, "owner's third"), h.prepareClaim(req(1, b1))
			switch i % 3 {
			case 0:
				takeReq.lag = 4 * time.Millisecond
			case 2:
				addReq.lag = 4 * time.Millisecond
			}
			results := h.together(addReq, takeReq)
			add, take := results[0], results[1]
			require.Equal(t, http.StatusOK, take.code, "the take always lands: %s", take.body)
			notes := h.notesOn(asset.ID)
			positions := map[int16]bool{}
			for _, n := range notes {
				positions[n.Position] = true
			}
			assert.Len(t, positions, len(notes), "no two notes share a position")
			assert.Contains(
				t,
				h.noteTexts(asset.ID),
				"Taken for "+string(card.Suit)+card.Value,
				"the take's note is on the asset",
			)
			assert.Equal(t, h.players[1].ID, h.assetOwner(card))
			switch add.code {
			case http.StatusCreated:
				addFirst++
				assert.Len(t, notes, 4)
			case http.StatusForbidden:
				takeFirst++
				assert.Len(t, notes, 3)
			default:
				t.Errorf("the add is a 201 (before the take) or a 403 (after it): %d %s", add.code, add.body)
			}
		})
	}
	t.Logf("add first %d, take first %d", addFirst, takeFirst)
}
