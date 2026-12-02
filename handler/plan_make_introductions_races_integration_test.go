//go:build integration

package handler

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// On a Make Introductions mar each introduced peer's outcome names its own author, so
// several players can be writing a marginalia at once. The route read the plan's
// resolution_data before its transaction and saved the whole blob inside it, so two
// authors at once both saved from the same copy: both peers were created, but one
// author's Done flag and arrival entry were lost. These tests fire the writes at once,
// a fresh game per round.

func marginaliaCall(h *planLifecycle, idx int, planID int64, draftID, text string) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-marginalia",
			map[string]any{"draft_id": draftID, "text": text})
	}
}

func countAssetsNamed(t *testing.T, h *planLifecycle, name string) int {
	t.Helper()
	assets, err := h.q.ListAssetsByGame(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for i := range assets {
		if assets[i].Name == name {
			n++
		}
	}
	return n
}

// Two authors write their newcomers' marginalia in the same instant. Both outcomes must
// read Done with an arrival each, each peer must exist once, and the plan must finish
// once. Before the fix one author's Done and arrival were erased by the other's save.
func TestMakeIntroductions_Mar_TwoAuthorsAtOnce_BothArrivalsRecorded(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 2)
		require.Len(t, drafts, 2)
		authorA := (preparerIdx + 1) % len(h.tg.Players)
		authorB := (preparerIdx + 2) % len(h.tg.Players)

		marPath := "/api/plans/" + strconv.FormatInt(planID, 10) + "/introductions-mar"
		code, body := h.post(preparerIdx, marPath, map[string]any{
			"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[authorA].ID})
		require.Equalf(t, http.StatusOK, code, "round %d, other_retinue: %v", round, body)
		code, body = h.post(preparerIdx, marPath, map[string]any{
			"draft_id": drafts[1].ID, "outcome": "broken_arrival", "target_player_id": h.tg.Players[authorB].ID})
		require.Equalf(t, http.StatusOK, code, "round %d, broken_arrival: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally"),
			marginaliaCall(h, authorB, planID, drafts[1].ID, "a cruel rumour"),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, first author: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, second author: %v", round, res[1].body)

		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		require.NotNil(t, mi)
		assert.Lenf(t, mi.Arrivals, 2, "round %d: both arrivals recorded", round)
		for _, d := range drafts {
			out := mi.MarOutcomeFor(d.ID)
			require.NotNilf(t, out, "round %d", round)
			assert.Truef(t, out.Done, "round %d: %s reads as written", round, d.Name)
			assert.Equalf(t, 1, countAssetsNamed(t, h, d.Name), "round %d: %s materialised once", round, d.Name)
		}
		h.requireResolved(planID, "mar")

		joined := 0
		for _, b := range allLogBodies(t, h) {
			if strings.Contains(b, "joined") && strings.Contains(b, "retinue") {
				joined++
			}
		}
		assert.Equalf(t, 2, joined, "round %d: each arrival is announced once", round)
	}
}

// One author double-submits one newcomer at once. One write lands; the other is refused
// and must leave no second peer behind (before the fix both passed the Done check on one
// read, so the peer was created twice).
func TestMakeIntroductions_Mar_SameAuthorTwiceAtOnce_OnePeer(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 1)
		author := (preparerIdx + 1) % len(h.tg.Players)
		marPath := "/api/plans/" + strconv.FormatInt(planID, 10) + "/introductions-mar"
		code, body := h.post(preparerIdx, marPath, map[string]any{
			"draft_id": drafts[0].ID, "outcome": "broken_arrival", "target_player_id": h.tg.Players[author].ID})
		require.Equalf(t, http.StatusOK, code, "round %d: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, author, planID, drafts[0].ID, "first telling"),
			marginaliaCall(h, author, planID, drafts[0].ID, "second telling"),
		)
		assert.ElementsMatchf(t, []int{http.StatusOK, http.StatusConflict}, []int{res[0].code, res[1].code},
			"round %d: one write lands, the other is refused (%v, %v)", round, res[0].body, res[1].body)
		assert.Equalf(t, 1, countAssetsNamed(t, h, drafts[0].Name), "round %d: one peer", round)
		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		assert.Lenf(t, mi.Arrivals, 1, "round %d: one arrival", round)
	}
}

func marOutcomeCall(h *planLifecycle, idx int, planID int64, body map[string]any) func() (int, map[string]any) {
	return func() (int, map[string]any) {
		return postConcurrently(h, idx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-mar", body)
	}
}

// The preparer resolves the second peer while the first peer's author is writing their
// marginalia. introductions-mar is a second writer of the same blob: its stale save used
// to drop the author's Done flag and arrival while the peer already existed, so the
// author's retry created the peer a second time. Both must stand.
func TestMakeIntroductions_Mar_PreparerResolvesWhileAnAuthorWrites_BothStand(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 2)
		require.Len(t, drafts, 2)
		authorA := (preparerIdx + 1) % len(h.tg.Players)
		authorB := (preparerIdx + 2) % len(h.tg.Players)

		code, body := h.post(preparerIdx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-mar", map[string]any{
			"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[authorA].ID})
		require.Equalf(t, http.StatusOK, code, "round %d, first outcome: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally"),
			marOutcomeCall(h, preparerIdx, planID, map[string]any{
				"draft_id": drafts[1].ID, "outcome": "broken_arrival", "target_player_id": h.tg.Players[authorB].ID}),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, author: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, preparer: %v", round, res[1].body)

		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		require.NotNil(t, mi)
		first, second := mi.MarOutcomeFor(drafts[0].ID), mi.MarOutcomeFor(drafts[1].ID)
		require.NotNilf(t, first, "round %d: the first outcome is recorded", round)
		require.NotNilf(t, second, "round %d: the preparer's outcome is recorded", round)
		assert.Truef(t, first.Done, "round %d: the author's Done flag survived the preparer's save", round)
		assert.Lenf(t, mi.Arrivals, 1, "round %d: the author's arrival survived", round)
		assert.Equalf(t, 1, countAssetsNamed(t, h, drafts[0].Name), "round %d: the peer exists once", round)
		assert.Zerof(t, countAssetsNamed(t, h, drafts[1].Name), "round %d: the second peer waits for its author", round)

		// The retry the old bug invited is refused, not a second peer.
		code, body = marginaliaCall(h, authorA, planID, drafts[0].ID, "a second telling")()
		assert.Equalf(t, http.StatusConflict, code, "round %d: a retry is refused: %v", round, body)
		assert.Equalf(t, 1, countAssetsNamed(t, h, drafts[0].Name), "round %d: still one peer", round)
	}
}

// A peer resolved by the preparer is created inside the same transaction as its outcome:
// a broken_journey peer arrives with its torn marginalia and the outcome records it, once.
func TestMakeIntroductions_Mar_BrokenJourneyWhileAnAuthorWrites_BothStand(t *testing.T) {
	for round := range raceRounds {
		h := newPlanLifecycle(t, 3)
		planID, preparerIdx, drafts := miToMar(t, h, 2)
		authorA := (preparerIdx + 1) % len(h.tg.Players)
		code, body := h.post(preparerIdx, "/api/plans/"+strconv.FormatInt(planID, 10)+"/introductions-mar", map[string]any{
			"draft_id": drafts[0].ID, "outcome": "other_retinue", "target_player_id": h.tg.Players[authorA].ID})
		require.Equalf(t, http.StatusOK, code, "round %d: %v", round, body)

		res := fireTogether(
			marginaliaCall(h, authorA, planID, drafts[0].ID, "a useful ally"),
			marOutcomeCall(h, preparerIdx, planID, map[string]any{
				"draft_id": drafts[1].ID, "outcome": "broken_journey",
				"text": "a courier with a ledger", "journey_text": "bandits took an ear"}),
		)
		require.Equalf(t, http.StatusOK, res[0].code, "round %d, author: %v", round, res[0].body)
		require.Equalf(t, http.StatusOK, res[1].code, "round %d, preparer: %v", round, res[1].body)

		mi := loadResolutionData(planOf(t, h, planID).ResolutionData).MakeIntroductions
		assert.Lenf(t, mi.Arrivals, 2, "round %d: both arrivals recorded", round)
		for _, d := range drafts {
			out := mi.MarOutcomeFor(d.ID)
			require.NotNilf(t, out, "round %d", round)
			assert.Truef(t, out.Done, "round %d: %s is Done", round, d.Name)
			assert.Equalf(t, 1, countAssetsNamed(t, h, d.Name), "round %d: %s exists once", round, d.Name)
		}
		h.requireResolved(planID, "mar")
	}
}
