//go:build integration

// handler/shake_up_title_on_full_peer_integration_test.go — "Claim a new title" on a peer whose
// four marginalia slots are full (owner, 2026-12-15): the spender picks one of its marginalia
// when the cost is settled, rewrites it, and the title is stamped on it. Driven through the real
// announce / pick / commit routes, so the tokens, the rollback and the log are the routes' own.
//
// Before this, a spend whose peer filled up while it was open (AddMarginalia has no phase
// check) could be neither committed nor abandoned at its base cost.
package handler

import (
	"context"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/gametest"
	"uneasy/hub"
	"uneasy/model"
)

// titleSpend is an open claim_title spend on one of the spender's ordinary peers, which carries
// `notes` ordinary marginalia, with nobody left to react (so it can be committed at once). The
// main character may bear a title too (owner, 2026-12-15); TestShakeUpClaimTitle_AMainCharacter...
// claims on it.
type titleSpend struct {
	h          *shakeUpSpendHarness
	spenderIdx int
	spenderID  int64
	peerID     int64
	spendID    int64
	titleID    string
}

// newTitleBoard seeds a 2-player Shake-Up, gives the spender an ordinary peer and fills it with
// `notes` marginalia, with no spend announced yet. The spender holds 5 tokens and the other
// player none, so no reaction is pending until a test gives them one.
func newTitleBoard(t *testing.T, notes int, titleID string) *titleSpend {
	t.Helper()
	h := newShakeUpSpendHarness(t, 2,
		gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(5))
	ctx := context.Background()
	// "Claim a new title" is a Power option: the board starts on Esteem.
	power, spending := gamepkg.ShakeUpCategoryPower, gamepkg.ShakeUpStepSpending
	require.NoError(t, h.q.SetShakeUpStep(ctx, dbgen.SetShakeUpStepParams{
		ID: h.gameID(), ShakeUpCategory: &power, ShakeUpStep: &spending,
	}))
	idx := h.currentActorIdx(t)
	spender := h.seeded.Players[idx]
	require.NoError(t, h.q.ZeroShakeUpTokens(ctx, h.gameID()))
	_, err := h.q.AddShakeUpTokens(ctx, dbgen.AddShakeUpTokensParams{ID: spender.ID, ShakeUpTokens: 5})
	require.NoError(t, err)

	peer, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID:    h.gameID(),
		OwnerID:   spender.ID,
		CreatorID: spender.ID,
		AssetType: model.AssetPeer,
		Name:      "Vessa the Quiet",
	})
	require.NoError(t, err)
	s := &titleSpend{h: h, spenderIdx: idx, spenderID: spender.ID, peerID: peer.ID, titleID: titleID}
	for pos := 1; pos <= notes; pos++ {
		s.addNote(t, fmt.Sprintf("note %d", pos))
	}
	return s
}

// announceClaim sends the claim's announce as the spender.
func (s *titleSpend) announceClaim(t *testing.T) (int, map[string]any) {
	t.Helper()
	return s.h.do(t, s.spenderIdx, "POST", fmt.Sprintf("/api/tables/%d/shake-up/spend", s.h.gameID()),
		map[string]any{
			"option_key": gamepkg.ShakeUpOptClaimTitle, "target_title_id": s.titleID, "target_asset_id": s.peerID,
		})
}

// newTitleSpend is newTitleBoard with the claim announced.
func newTitleSpend(t *testing.T, notes int, titleID string) *titleSpend {
	t.Helper()
	s := newTitleBoard(t, notes, titleID)
	status, body := s.announceClaim(t)
	require.Equal(t, http.StatusOK, status, body)
	s.spendID = asInt64(t, asMap(t, body, "spend")["id"])
	return s
}

// addNote adds an ordinary marginalia to the peer in its first free position, as the owner's
// retinue does (no phase check).
func (s *titleSpend) addNote(t *testing.T, text string) dbgen.Marginalium {
	t.Helper()
	pos, err := findOpenMarginaliaPosition(context.Background(), s.h.q, s.peerID)
	require.NoError(t, err)
	require.NotZero(t, pos, "the peer has no free slot to add to")
	m, err := s.h.q.CreateMarginalia(context.Background(), dbgen.CreateMarginaliaParams{
		AssetID: s.peerID, Position: pos, Text: text,
	})
	require.NoError(t, err)
	return m
}

func (s *titleSpend) notes(t *testing.T) []dbgen.Marginalium {
	t.Helper()
	ms, err := s.h.q.ListMarginaliaByAsset(context.Background(), s.peerID)
	require.NoError(t, err)
	return ms
}

func (s *titleSpend) tokens(t *testing.T) int16 {
	t.Helper()
	p, err := s.h.q.GetPlayerByID(context.Background(), s.spenderID)
	require.NoError(t, err)
	return p.ShakeUpTokens
}

// commit sends the commit as the spender. note is nil for none; intent may be "".
func (s *titleSpend) commit(t *testing.T, intent string, note map[string]any) (int, map[string]any) {
	t.Helper()
	body := map[string]any{"spend_id": s.spendID}
	if intent != "" {
		body["intent"] = intent
	}
	maps.Copy(body, note)
	return s.h.do(t, s.spenderIdx, "POST", fmt.Sprintf("/api/tables/%d/shake-up/commit", s.h.gameID()), body)
}

func pickNote(m dbgen.Marginalium, text string) map[string]any {
	return map[string]any{"title_marginalia_id": m.ID, "title_marginalia_text": text}
}

// requireUntouched asserts a refused commit left everything as it was: the spend still open,
// the spender's tokens as given, no note titled, no committed line in the log.
func (s *titleSpend) requireUntouched(t *testing.T, tokens int16, before []dbgen.Marginalium) {
	t.Helper()
	spend, err := s.h.q.GetShakeUpSpend(context.Background(), s.spendID)
	require.NoError(t, err)
	assert.False(t, spend.CommittedAt.Valid, "a refused commit leaves the spend open")
	assert.False(t, spend.AbandonedAt.Valid)
	assert.Equal(t, tokens, s.tokens(t), "a refused commit charges nothing, the extra cost included")
	assert.Equal(t, before, s.notes(t), "a refused commit changes no marginalia")
	assert.Empty(t, committedPosts(t, s.h.q, s.h.gameID()))
}

func refusal(t *testing.T, status int, body map[string]any, want int) string {
	t.Helper()
	require.Equal(t, want, status, body)
	msg, _ := body["error"].(string)
	return msg
}

// The spend that was full at the announce commits onto the marginalia picked, worded as
// typed: one title, the whole spend charged once, one log line quoting the final words.
func TestShakeUpClaimTitle_FullPeerCommitsOntoThePickedMarginalia(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
	before := s.notes(t)
	picked := before[2]
	require.EqualValues(t, 4, s.tokens(t), "setup: announcing took one token of five")

	status, body := s.commit(t, "", pickNote(picked, "  Reads every letter in the realm — The Spymaster  "))
	require.Equal(t, http.StatusOK, status, body)
	assert.Equal(t, "committed", body["outcome"])

	after := s.notes(t)
	require.Len(t, after, len(before), "no fifth marginalia: the title went onto an existing one")
	for i, m := range after {
		if m.ID == picked.ID {
			require.NotNil(t, m.Title)
			assert.Equal(t, gamepkg.TitleSpymaster, *m.Title)
			assert.Equal(t, "Reads every letter in the realm — The Spymaster", m.Text, "the words are trimmed and kept")
			assert.Equal(t, before[i].Position, m.Position)
			continue
		}
		assert.Equal(t, before[i], m, "the other marginalia are not touched")
	}
	assert.EqualValues(t, 4, s.tokens(t), "one token for the spend, charged at the announce, and nothing more")

	posts := committedPosts(t, s.h.q, s.h.gameID())
	require.Len(t, posts, 1, "one line for the claim")
	assert.Contains(t, posts[0], "claim the title **The Spymaster**")
	assert.Contains(
		t,
		posts[0],
		curlyQuote("Reads every letter in the realm — The Spymaster"),
		"it quotes the final words",
	)
	assert.Empty(t, postsWithCode(t, s.h.q, s.h.gameID(), "marginalia.edited"), "no separate edited line")

	spend, err := s.h.q.GetShakeUpSpend(context.Background(), s.spendID)
	require.NoError(t, err)
	assert.True(t, spend.Applied)
}

// A second tap, or a second tab, finds the spend closed: one title, one line, one charge.
func TestShakeUpClaimTitle_AFullPeersSecondCommitChangesNothing(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
	picked := s.notes(t)[0]

	status, body := s.commit(t, "", pickNote(picked, "Spymaster of the realm"))
	require.Equal(t, http.StatusOK, status, body)
	afterFirst := s.notes(t)
	tokens := s.tokens(t)

	other := s.notes(t)[1]
	status, body = s.commit(t, "", pickNote(other, "Spymaster again"))
	assert.Equal(t, "spend is not open in this table", refusal(t, status, body, http.StatusConflict))
	assert.Equal(t, afterFirst, s.notes(t), "the second tap titles nothing")
	assert.Equal(t, tokens, s.tokens(t))
	assert.Len(t, committedPosts(t, s.h.q, s.h.gameID()), 1)
}

// The stuck case: three marginalia at the announce, a fourth added while the spend is open.
// The commit with no pick is refused and says to reload (a tab from before the picker);
// with a pick it finishes, at its base cost.
func TestShakeUpClaimTitle_AFourthMarginaliaAddedWhileOpenCanStillFinish(t *testing.T) {
	s := newTitleSpend(t, 3, gamepkg.TitleMonarch)
	fourth := s.addNote(t, "a fourth, added while the spend was open")
	before := s.notes(t)
	require.Len(t, before, int(gamepkg.MaxMarginalia))

	status, body := s.commit(t, "", nil)
	msg := refusal(t, status, body, http.StatusConflict)
	assert.Contains(t, msg, "reload", "a tab that knows nothing of the picker is told what to do")
	s.requireUntouched(t, 4, before)

	status, body = s.commit(t, "", pickNote(fourth, "The Monarch, crowned in the autumn"))
	require.Equal(t, http.StatusOK, status, body)
	got, err := s.h.q.GetMarginaliaByID(context.Background(), fourth.ID)
	require.NoError(t, err)
	require.NotNil(t, got.Title)
	assert.Equal(t, gamepkg.TitleMonarch, *got.Title)

	// The monarch's claim establishes the throne exactly as the other claim paths do.
	g, err := s.h.q.GetGameByID(context.Background(), s.h.gameID())
	require.NoError(t, err)
	assert.True(t, g.ThroneEstablished)
	_, _, ok, err := currentMonarch(context.Background(), s.h.q, s.h.gameID())
	require.NoError(t, err)
	assert.True(t, ok, "the monarch is the peer the title went onto")
}

// A raised cost: Pay needs the pick too, and a refusal rolls the extra token back with it.
func TestShakeUpClaimTitle_PayingMoreOntoAFullPeerRollsBackWhenRefused(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
	other := 1 - s.spenderIdx
	_, err := s.h.q.AddShakeUpTokens(context.Background(),
		dbgen.AddShakeUpTokensParams{ID: s.h.seeded.Players[other].ID, ShakeUpTokens: 2})
	require.NoError(t, err)
	status, body := s.h.adjust(t, other, s.spendID, 1)
	require.Equal(t, http.StatusOK, status, body)

	before := s.notes(t)
	tokens := s.tokens(t)

	// No pick: the extra token was not taken.
	status, body = s.commit(t, "pay", nil)
	refusal(t, status, body, http.StatusConflict)
	s.requireUntouched(t, tokens, before)

	// A pick that no longer fits (torn meanwhile) refuses just as cleanly.
	torn := before[0]
	_, err = s.h.q.TearMarginalia(context.Background(), dbgen.TearMarginaliaParams{ID: torn.ID, TornByID: &s.spenderID})
	require.NoError(t, err)
	beforeTear := s.notes(t)
	status, body = s.commit(t, "pay", pickNote(torn, "too late"))
	refusal(t, status, body, http.StatusConflict)
	s.requireUntouched(t, tokens, beforeTear)

	status, body = s.commit(t, "pay", pickNote(before[1], "Spymaster"))
	require.Equal(t, http.StatusOK, status, body)
	assert.Equal(t, tokens-1, s.tokens(t), "the extra token is charged once, with the title")
}

// Abandoning a raised cost never waits on a pick, whether or not the peer is full.
func TestShakeUpClaimTitle_AbandonNeedsNoPick(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
	other := 1 - s.spenderIdx
	_, err := s.h.q.AddShakeUpTokens(context.Background(),
		dbgen.AddShakeUpTokensParams{ID: s.h.seeded.Players[other].ID, ShakeUpTokens: 2})
	require.NoError(t, err)
	status, body := s.h.adjust(t, other, s.spendID, 1)
	require.Equal(t, http.StatusOK, status, body)
	before := s.notes(t)

	status, body = s.commit(t, "abandon", nil)
	require.Equal(t, http.StatusOK, status, body)
	assert.Equal(t, "abandoned", body["outcome"])
	assert.Equal(t, before, s.notes(t))
}

// The limit counts characters, as the field's counter does, not bytes: 160 two-byte characters
// are 320 bytes and fit; one more does not.
func TestShakeUpClaimTitle_TheLimitCountsCharactersNotBytes(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
	before := s.notes(t)
	tokens := s.tokens(t)
	status, body := s.commit(t, "", pickNote(before[0], strings.Repeat("é", maxMarginaliaLen+1)))
	assert.Contains(t, refusal(t, status, body, http.StatusBadRequest), "at most 160 characters (this one is 161)")
	s.requireUntouched(t, tokens, before)

	fits := strings.Repeat("é", maxMarginaliaLen)
	require.Greater(t, len(fits), maxMarginaliaLen, "setup: more bytes than the limit")
	status, body = s.commit(t, "", pickNote(before[0], fits))
	require.Equal(t, http.StatusOK, status, body)
	assert.Equal(t, fits, s.notes(t)[0].Text)
}

// marginaliaFrame is a marginalia.added / marginalia.updated payload as a client reads it.
type marginaliaFrame struct {
	AssetID    int64             `json:"asset_id"`
	Marginalia dbgen.Marginalium `json:"marginalia"`
}

// The table is told through marginalia.updated, carrying the new words and the title: the client
// ignores an "added" marginalia whose id it already holds, so a wrong event type here leaves every
// screen on the old words with no crown until a reload.
func TestShakeUpClaimTitle_TellsTheTableThroughAnUpdateCarryingTheTitle(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleMonarch)
	other := s.h.seeded.Players[1-s.spenderIdx]
	hb := s.h.manager.GetOrCreate(s.h.gameID())
	watcher := hub.NewClient(hb, nil, other, slog.Default())
	require.True(t, hb.Register(watcher))
	drain := func() []string {
		var out []string
		for {
			select {
			case msg := <-watcher.Outbox():
				out = append(out, string(msg))
			default:
				return out
			}
		}
	}
	drain()

	picked := s.notes(t)[1]
	status, body := s.commit(t, "", pickNote(picked, "Rules in all but name — The Monarch"))
	require.Equal(t, http.StatusOK, status, body)

	frames := drain()
	for _, p := range payloadsOf[marginaliaFrame](t, frames, model.EventMarginaliaAdded) {
		assert.NotEqual(t, picked.ID, p.Marginalia.ID, "an existing marginalia is not announced as added")
	}
	updates := payloadsOf[marginaliaFrame](t, frames, model.EventMarginaliaUpdated)
	require.Len(t, updates, 1, "one update for the marginalia that took the title")
	assert.Equal(t, s.peerID, updates[0].AssetID)
	assert.Equal(t, picked.ID, updates[0].Marginalia.ID)
	assert.Equal(t, "Rules in all but name — The Monarch", updates[0].Marginalia.Text)
	require.NotNil(t, updates[0].Marginalia.Title)
	assert.Equal(t, gamepkg.TitleMonarch, *updates[0].Marginalia.Title)
}

// What a pick may not be, each refused with the spend left open and nothing charged.
func TestShakeUpClaimTitle_RefusedPicks(t *testing.T) {
	long := strings.Repeat("x", maxMarginaliaLen+1)
	type tc struct {
		name   string
		pick   func(t *testing.T, s *titleSpend) map[string]any
		status int
		words  string
	}
	cases := []tc{
		{"a marginalia already bearing a title", func(t *testing.T, s *titleSpend) map[string]any {
			m := s.notes(t)[0]
			mTitle := gamepkg.TitleTrueHeir
			_, err := s.h.q.SetMarginaliaTitle(context.Background(),
				dbgen.SetMarginaliaTitleParams{ID: m.ID, AssetID: s.peerID, Text: m.Text, Title: &mTitle})
			require.NoError(t, err)
			return pickNote(m, "overwrite the heir")
		}, http.StatusConflict, "can no longer carry the title"},
		{"a torn marginalia", func(t *testing.T, s *titleSpend) map[string]any {
			m := s.notes(t)[0]
			_, err := s.h.q.TearMarginalia(context.Background(),
				dbgen.TearMarginaliaParams{ID: m.ID, TornByID: &s.spenderID})
			require.NoError(t, err)
			return pickNote(m, "torn")
		}, http.StatusConflict, "can no longer carry the title"},
		{"another asset's marginalia", func(t *testing.T, s *titleSpend) map[string]any {
			other := 1 - s.spenderIdx
			theirs, err := findMainCharacter(context.Background(), s.h.q, s.h.seeded.Players[other].ID)
			require.NoError(t, err)
			m, err := s.h.q.CreateMarginalia(context.Background(),
				dbgen.CreateMarginaliaParams{AssetID: theirs, Position: 1, Text: "theirs"})
			require.NoError(t, err)
			return pickNote(m, "not mine to title")
		}, http.StatusConflict, "can no longer carry the title"},
		{"no words", func(t *testing.T, s *titleSpend) map[string]any {
			return pickNote(s.notes(t)[0], "   ")
		}, http.StatusBadRequest, "write the marginalia"},
		{"words over the limit", func(t *testing.T, s *titleSpend) map[string]any {
			return pickNote(s.notes(t)[0], long)
		}, http.StatusBadRequest, "at most 160 characters"},
		{"words with no marginalia", func(t *testing.T, s *titleSpend) map[string]any {
			return map[string]any{"title_marginalia_text": "words"}
		}, http.StatusBadRequest, "needs title_marginalia_id"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
			pick := c.pick(t, s)
			before := s.notes(t)
			tokens := s.tokens(t)
			status, body := s.commit(t, "", pick)
			assert.Contains(t, refusal(t, status, body, c.status), c.words)
			// Another asset's marginalia is not on this peer, so only this peer's are compared.
			s.requireUntouched(t, tokens, before)
		})
	}
}

// A pick is for a full peer only: one sent for a peer with a free slot is refused (the title goes
// where the server says), and so is one sent with any other option.
func TestShakeUpClaimTitle_APickWhereNoneIsWanted(t *testing.T) {
	t.Run("a peer with a free slot", func(t *testing.T) {
		s := newTitleSpend(t, 2, gamepkg.TitleSpymaster)
		before := s.notes(t)
		status, body := s.commit(t, "", pickNote(before[0], "Spymaster"))
		assert.Contains(t, refusal(t, status, body, http.StatusConflict), "free marginalia slot")
		s.requireUntouched(t, 4, before)

		// Without the pick it takes the free slot, as it always has.
		status, body = s.commit(t, "", nil)
		require.Equal(t, http.StatusOK, status, body)
		assert.Len(t, s.notes(t), 3)
	})
	t.Run("another option", func(t *testing.T) {
		h := newShakeUpSpendHarness(t, 2,
			gametest.WithShakeUpStep(gamepkg.ShakeUpStepSpending), gametest.WithShakeUpTokens(5))
		ctx := context.Background()
		idx := h.currentActorIdx(t)
		require.NoError(t, h.q.ZeroShakeUpTokens(ctx, h.gameID()))
		_, err := h.q.AddShakeUpTokens(ctx,
			dbgen.AddShakeUpTokensParams{ID: h.seeded.Players[idx].ID, ShakeUpTokens: 5})
		require.NoError(t, err)
		spendID := h.announce(t, idx, map[string]any{"option_key": gamepkg.ShakeUpOptBumpKnowledge})
		status, body := h.do(t, idx, "POST", fmt.Sprintf("/api/tables/%d/shake-up/commit", h.gameID()),
			map[string]any{"spend_id": spendID, "title_marginalia_id": 1, "title_marginalia_text": "x"})
		assert.Contains(t, refusal(t, status, body, http.StatusBadRequest), "only a claimed title")
	})
}

// A full peer is eligible at the announce while one of its marginalia can carry a title, and
// not otherwise (a torn one keeps its slot but can't carry it, nor can one that already bears
// a title: a marginalia holds one).
func TestShakeUpClaimTitle_AnnounceAcceptsAFullPeerOnlyWithAMarginaliaToSpare(t *testing.T) {
	fill := func(t *testing.T, s *titleSpend, spare bool) {
		ms := s.notes(t)
		heir := gamepkg.TitleTrueHeir
		_, err := s.h.q.SetMarginaliaTitle(context.Background(),
			dbgen.SetMarginaliaTitleParams{ID: ms[0].ID, AssetID: s.peerID, Text: ms[0].Text, Title: &heir})
		require.NoError(t, err)
		_, err = s.h.q.TearMarginalia(context.Background(),
			dbgen.TearMarginaliaParams{ID: ms[1].ID, TornByID: &s.spenderID})
		require.NoError(t, err)
		if !spare {
			_, err = s.h.q.TearMarginalia(context.Background(),
				dbgen.TearMarginaliaParams{ID: ms[2].ID, TornByID: &s.spenderID})
			require.NoError(t, err)
			_, err = s.h.q.TearMarginalia(context.Background(),
				dbgen.TearMarginaliaParams{ID: ms[3].ID, TornByID: &s.spenderID})
			require.NoError(t, err)
		}
	}
	t.Run("one intact untitled marginalia is enough", func(t *testing.T) {
		s := newTitleBoard(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
		fill(t, s, true)
		status, body := s.announceClaim(t)
		require.Equal(t, http.StatusOK, status, body)
		// ...and it is the only one a commit may pick.
		s.spendID = asInt64(t, asMap(t, body, "spend")["id"])
		status, body = s.commit(t, "", pickNote(s.notes(t)[1], "torn"))
		refusal(t, status, body, http.StatusConflict)
		status, body = s.commit(t, "", pickNote(s.notes(t)[2], "the one left"))
		require.Equal(t, http.StatusOK, status, body)
	})
	t.Run("none is not", func(t *testing.T) {
		s := newTitleBoard(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
		fill(t, s, false)
		status, body := s.announceClaim(t)
		assert.Contains(t, refusal(t, status, body, http.StatusConflict), "no marginalia that can carry a title")
	})
}

// Nothing can change the spender's peer, the title, or the claim's validity while the spend is open,
// other than the spender adding a marginalia (which the pick covers): a unique index allows one open
// spend per game, plans, scenes and the Prologue are shut outside their phases, and the main-character
// swap, the one route that tears a marginalia of the spender's own, is shut in the Shake-Up. This
// pins the two routes that could have reached it.
func TestShakeUpClaimTitle_NothingElseChangesAnOpenSpendsPeer(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
	ctx := context.Background()
	before := s.notes(t)

	// The swap: promoting this peer would tear one of the old main character's marginalia and change
	// what the peer is.
	oldMC, err := findMainCharacter(ctx, s.h.q, s.spenderID)
	require.NoError(t, err)
	oldMCNotes, err := s.h.q.ListMarginaliaByAsset(ctx, oldMC)
	require.NoError(t, err)
	status, body := s.h.do(t, s.spenderIdx, "PUT", fmt.Sprintf("/api/assets/%d", s.peerID),
		map[string]any{"is_main_character": true, "tear_position": 1})
	assert.Equal(t, mainCharacterSwapClosedMessage, refusal(t, status, body, http.StatusConflict))
	assert.Equal(t, before, s.notes(t), "the swap changed nothing on the peer")
	afterMCNotes, err := s.h.q.ListMarginaliaByAsset(ctx, oldMC)
	require.NoError(t, err)
	assert.Equal(t, oldMCNotes, afterMCNotes, "the swap tore nothing of the old main character's")
	peer, err := s.h.q.GetAssetByID(ctx, s.peerID)
	require.NoError(t, err)
	assert.False(t, peer.IsMainCharacter)

	// Another player's marginalia on it: only the owner adds.
	other := 1 - s.spenderIdx
	status, _ = s.h.do(t, other, "POST", fmt.Sprintf("/api/assets/%d/marginalia", s.peerID),
		map[string]any{"text": "not yours to add"})
	assert.Equal(t, http.StatusForbidden, status)
	assert.Equal(t, before, s.notes(t))
}

// The marginalia the claim titles is news to every player but the spender, as a title stamped
// on a new one was (asset_news.go).
func TestShakeUpClaimTitle_TheTitledMarginaliaIsNewsToTheOthersOnly(t *testing.T) {
	s := newTitleSpend(t, int(gamepkg.MaxMarginalia), gamepkg.TitleSpymaster)
	picked := s.notes(t)[3]
	status, body := s.commit(t, "", pickNote(picked, "Spymaster"))
	require.Equal(t, http.StatusOK, status, body)

	newsFor := func(playerID int64) []dbgen.ListUnseenAssetNewsRow {
		news, err := s.h.q.ListUnseenAssetNews(context.Background(),
			dbgen.ListUnseenAssetNewsParams{GameID: s.h.gameID(), ViewerID: playerID})
		require.NoError(t, err)
		return news
	}
	hasNote := func(news []dbgen.ListUnseenAssetNewsRow) bool {
		for _, n := range news {
			if n.Kind == newsNoteAdded && n.MarginaliaID != nil && *n.MarginaliaID == picked.ID {
				return true
			}
		}
		return false
	}
	assert.True(t, hasNote(newsFor(s.h.seeded.Players[1-s.spenderIdx].ID)), "another player sees the claim as new")
	assert.False(t, hasNote(newsFor(s.spenderID)), "the spender never gets a dot for their own change")
}

// The main character may bear a claimed title (owner, 2026-12-15), on a free slot and, when its
// four are full, on the marginalia the spender picks.
func TestShakeUpClaimTitle_AMainCharacterMayBearIt(t *testing.T) {
	onMainCharacter := func(t *testing.T, notes int) *titleSpend {
		s := newTitleBoard(t, 0, gamepkg.TitleSpymaster)
		mc, err := findMainCharacter(context.Background(), s.h.q, s.spenderID)
		require.NoError(t, err)
		s.peerID = mc
		ms := s.notes(t)
		for len(ms) < notes {
			s.addNote(t, fmt.Sprintf("the main character's marginalia %d", len(ms)+1))
			ms = s.notes(t)
		}
		status, body := s.announceClaim(t)
		require.Equal(t, http.StatusOK, status, body)
		s.spendID = asInt64(t, asMap(t, body, "spend")["id"])
		return s
	}
	t.Run("on a free slot", func(t *testing.T) {
		s := onMainCharacter(t, 2)
		before := s.notes(t)
		status, body := s.commit(t, "", nil)
		require.Equal(t, http.StatusOK, status, body)
		after := s.notes(t)
		require.Len(t, after, len(before)+1, "a new marginalia in the free slot")
		require.NotNil(t, after[len(after)-1].Title)
		assert.Equal(t, gamepkg.TitleSpymaster, *after[len(after)-1].Title)
	})
	t.Run("on a full one, onto the picked marginalia", func(t *testing.T) {
		s := onMainCharacter(t, int(gamepkg.MaxMarginalia))
		before := s.notes(t)
		require.Len(t, before, int(gamepkg.MaxMarginalia))
		status, body := s.commit(t, "", pickNote(before[1], "The Spymaster — the main character's marginalia 2"))
		require.Equal(t, http.StatusOK, status, body)
		after := s.notes(t)
		require.Len(t, after, len(before))
		require.NotNil(t, after[1].Title)
		assert.Equal(t, gamepkg.TitleSpymaster, *after[1].Title)
		mc, err := s.h.q.GetAssetByID(context.Background(), s.peerID)
		require.NoError(t, err)
		assert.True(t, mc.IsMainCharacter, "setup: it is the main character")
	})
}
