//go:build integration

package handler

// plan_seek_answers_truths_integration_test.go — Seek Answers' truths on the
// Rumors tab (owner's ruling, 2026-12-13; migration 083). What the preparer
// learned before the roll, a declared truth and a truthful answer are each a truths row with a rev from the laws and rumors
// sequence, listed with the rumors and counted by that tab's "new" dot.

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"strconv"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

func saPath(planID int64, route string) string {
	return "/api/plans/" + strconv.FormatInt(planID, 10) + "/" + route
}

// saAskedQuestion leaves a made Seek Answers waiting on a question's answer,
// from a target who outranks the preparer (so they may veto it instead). more
// are further picks, which keep the plan open once the question is settled.
func saAskedQuestion(t *testing.T, h *planLifecycle, more ...string) (dbgen.Plan, int) {
	t.Helper()
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
	targetIdx := (prepIdx + 1) % len(h.tg.Players)
	// Rank 2 is the top real slot in a 3-player game (a dummy sits at rank 1).
	saPinKnowledgeRank(t, h, h.tg.Players[targetIdx].ID, 2)
	h.makeChoice(plan.ID, "make", append([]string{"ask_question"}, more...))
	code, body := h.post(prepIdx, saPath(plan.ID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[targetIdx].ID, "question": "Who paid the garrison?"})
	require.Equalf(t, http.StatusOK, code, "ask: %v", body)
	require.Equal(t, true, body["vetoable"])
	return plan, targetIdx
}

func saTruths(t *testing.T, h *planLifecycle) []dbgen.Truth {
	t.Helper()
	truths, err := h.q.ListTruths(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	return truths
}

// saTruthsSinceCast is the truths declared or answered after the roll was cast:
// the record less the cast's own.
func saTruthsSinceCast(t *testing.T, h *planLifecycle) []dbgen.Truth {
	t.Helper()
	truths := saTruths(t, h)
	require.NotEmpty(t, truths, "the cast's truth")
	require.Equal(t, saLearned, truths[0].Text)
	return truths[1:]
}

// saOpenPreRoll leaves a Seek Answers waiting on its preparer's pre-roll, uncast.
func saOpenPreRoll(t *testing.T, h *planLifecycle) (dbgen.Plan, int) {
	t.Helper()
	notes := "researching the archives"
	plan := h.prepare(PreparePlanRequest{PlanType: model.PlanSeekAnswers, PreparationNotes: &notes})
	require.NotNil(t, plan.RowNumber)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID), "the pre-roll opens with no roll")
	return plan, h.preparerIdxFor(plan.ID)
}

// saRequireNothingLearned is the state a rolled-back cast must leave: no truth,
// no roll, no post, and the pre-roll still open.
func saRequireNothingLearned(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	require.Empty(t, saTruths(t, h), "a truth was left on the record")
	_, err := h.q.GetDiceRollByPlanID(context.Background(), &planID)
	require.Error(t, err, "a roll was left behind")
	require.Zero(t, saPostsSaying(t, h, saCastPost), "the narration was left behind")
	sa := loadResolutionData(mustGetPlan(t, h, planID).ResolutionData).SeekAnswers
	require.NotNil(t, sa)
	require.False(t, sa.PreRollDone)
}

func saPostsSaying(t *testing.T, h *planLifecycle, body string) int {
	t.Helper()
	posts, err := h.q.ListGamePosts(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	n := 0
	for _, p := range posts {
		if p.Body == body {
			n++
		}
	}
	return n
}

// saRequireNoTruth is the state a refused or rolled-back declare or answer must
// leave: no truth beyond the cast's, and no pick spent.
func saRequireNoTruth(t *testing.T, h *planLifecycle, planID int64) {
	t.Helper()
	require.Empty(t, saTruthsSinceCast(t, h), "a truth was left on the record")
	sa := loadResolutionData(mustGetPlan(t, h, planID).ResolutionData).SeekAnswers
	require.NotNil(t, sa)
	require.Zero(t, sa.DeclareTruthDone)
	require.Zero(t, sa.AskQuestionDone)
}

func rumorsMarker(t *testing.T, h *planLifecycle, idx int) int64 {
	t.Helper()
	m, err := h.q.GetLawsRumorsSeen(context.Background(), h.tg.Players[idx].ID)
	require.NoError(t, err)
	return m.RumorsSeenRev
}

// unseenRumor writes a rumor nobody's marker moves for.
func unseenRumor(t *testing.T, h *planLifecycle, text string) dbgen.Rumor {
	t.Helper()
	r, err := h.q.CreateRumor(context.Background(), dbgen.CreateRumorParams{GameID: h.tg.Game.ID, Text: text})
	require.NoError(t, err)
	return r
}

// saListedTruths reads the truths as seat idx sees them in GET /state, and the
// same list through GET /rumors, which must agree.
func saListedTruths(t *testing.T, h *planLifecycle, idx int) []map[string]any {
	t.Helper()
	gid := strconv.FormatInt(h.tg.Game.ID, 10)
	code, state := h.get(idx, "/api/tables/"+gid+"/state")
	require.Equal(t, http.StatusOK, code)
	code, rumors := h.get(idx, "/api/tables/"+gid+"/rumors")
	require.Equal(t, http.StatusOK, code)
	require.Equal(t, state["truths"], rumors["truths"], "GET /state and GET /rumors carry the same truths")
	raw, ok := state["truths"].([]any)
	require.True(t, ok, "truths is a list, never null")
	out := []map[string]any{}
	for _, e := range raw {
		out = append(out, e.(map[string]any))
	}
	return out
}

// What the preparer learned is listed once the roll is cast, to everyone, with no
// question and without the research. The preparer wrote it, so it is new to the
// others and not to them.
func TestSeekAnswersTruths_WhatWasLearnedIsOne(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := saOpenPreRoll(t, h)
	readerIdx := (prepIdx + 1) % len(h.tg.Players)
	require.Empty(t, saListedTruths(t, h, readerIdx), "nothing is learned until it is said")

	saCastRoll(t, h, plan.ID)

	got := saListedTruths(t, h, readerIdx)
	require.Len(t, got, 1)
	assert.Equal(t, saLearned, got[0]["text"])
	assert.Nil(t, got[0]["question"])
	assert.InDelta(t, plan.ID, got[0]["origin_plan_id"], 0)
	assert.InDelta(t, rumorsMarker(t, h, prepIdx), got[0]["rev"], 0, "the preparer's marker follows it")
	assert.Zero(t, rumorsMarker(t, h, readerIdx))
	assert.Equal(t, 1, saPostsSaying(t, h, saCastPost), "and the post carries both, research first")
	assert.Equal(t, &plan.PreparerID, saTruths(t, h)[0].AuthorID)
}

// A Make Demands winner declaring in the preparer's stead typed the truth, so it
// is theirs, and not new to them. The preparer didn't, so it is new to the preparer.
func TestSeekAnswersTruths_AStandInIsTheAuthorOfWhatTheyDeclare(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
	standInIdx := (prepIdx + 1) % len(h.tg.Players)
	standInID := h.tg.Players[standInIdx].ID
	h.seedMadeDemand(standInIdx, plan.ID, game.DemandOptionWinners{game.DemandOptionPerformSteps: standInID})
	code, body := h.post(standInIdx, "/api/plans/"+strconv.FormatInt(plan.ID, 10)+"/make-choice",
		map[string]any{"result": "make", "choices": []string{"declare_truth"}})
	require.Equalf(t, http.StatusOK, code, "make-choice: %v", body)
	// The stand-in has read what the preparer learned, so nothing holds their marker.
	cast := saTruths(t, h)[0]
	seen := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/seen/rumors"
	code, body = h.put(standInIdx, seen, map[string]any{"seen_rev": cast.Rev})
	require.Equalf(t, http.StatusOK, code, "mark: %v", body)

	code, body = h.post(standInIdx, saPath(plan.ID, "declare-truth"), map[string]any{"text": "The hold is empty."})
	require.Equalf(t, http.StatusOK, code, "declare: %v", body)

	declared := saTruthsSinceCast(t, h)[0]
	assert.Equal(t, &standInID, declared.AuthorID)
	assert.Equal(t, declared.Rev, rumorsMarker(t, h, standInIdx))
	assert.Equal(t, cast.Rev, rumorsMarker(t, h, prepIdx))
}

// A tab opened before the pre-roll had two fields is still running across the
// deploy and sends one. It can't be told apart, so it is the post and the truth.
func TestSeekAnswersTruths_AnOldTabsOneFieldStaysWhole(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := saOpenPreRoll(t, h)
	const whole = "I read the ledgers, and the seal was forged."

	code, body := h.post(prepIdx, saPath(plan.ID, "seek-cast-roll"), map[string]any{"narration": whole})
	require.Equalf(t, http.StatusOK, code, "cast: %v", body)

	truths := saTruths(t, h)
	require.Len(t, truths, 1)
	assert.Equal(t, whole, truths[0].Text)
	assert.Equal(t, &plan.PreparerID, truths[0].AuthorID)
	assert.Equal(t, 1, saPostsSaying(t, h, whole))
}

// Deleting a game takes its truths, authors and all.
func TestSeekAnswersTruths_GoWithTheirGame(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	saPrepareToRoll(t, h, "make", 1)
	require.Len(t, saTruths(t, h), 1)

	_, err := h.q.DeleteGame(context.Background(), h.tg.Game.ID)

	require.NoError(t, err)
	assert.Empty(t, saTruths(t, h))
}

// Two casts at once: one roll, one truth, one post, one refusal.
func TestSeekAnswersTruths_ADoubleCastLeavesOne(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := saOpenPreRoll(t, h)
	cast := func() (int, map[string]any) {
		return postConcurrently(h, prepIdx, saPath(plan.ID, "seek-cast-roll"), saCast())
	}

	first, second := saInTurn(t, h, plan.ID, cast, cast)

	assert.Equal(t, http.StatusOK, first)
	assert.Equal(t, http.StatusConflict, second, "the dice are cast")
	assert.Len(t, saTruths(t, h), 1)
	assert.Equal(t, 1, saPostsSaying(t, h, saCastPost))
}

// Declared truths and truthful answers are listed oldest first, each with a rev
// above what came before it, on a mar as well as a make.
func TestSeekAnswersTruths_ListedWithTheRumorsInRevOrder(t *testing.T) {
	for _, outcome := range []string{"make", "mar"} {
		t.Run(outcome, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prepIdx, _ := saPrepareToRoll(t, h, outcome, 1)
			targetIdx := (prepIdx + 1) % len(h.tg.Players)
			saPinKnowledgeRank(t, h, plan.PreparerID, 2)
			h.makeChoice(plan.ID, outcome, []string{"declare_truth", "ask_question"})
			before := unseenRumor(t, h, "An older rumor.")
			require.Len(t, saListedTruths(t, h, targetIdx), 1, "only what the preparer learned")

			code, body := h.post(
				prepIdx,
				saPath(plan.ID, "declare-truth"),
				map[string]any{"text": "The hold is empty."},
			)
			require.Equalf(t, http.StatusOK, code, "declare: %v", body)
			code, body = h.post(prepIdx, saPath(plan.ID, "ask-question"),
				map[string]any{"target_id": h.tg.Players[targetIdx].ID, "question": "Who paid the garrison?"})
			require.Equalf(t, http.StatusOK, code, "ask: %v", body)
			require.Len(t, saListedTruths(t, h, targetIdx), 2, "a pending question adds nothing")
			code, body = h.post(targetIdx, saPath(plan.ID, "answer-question"), map[string]any{"answer": "Nobody."})
			require.Equalf(t, http.StatusOK, code, "answer: %v", body)

			listed := saListedTruths(t, h, targetIdx)
			require.Len(t, listed, 3)
			assert.Equal(t, saLearned, listed[0]["text"])
			assert.Less(t, listed[0]["rev"], float64(before.Rev))
			got := listed[1:]
			assert.Equal(t, "The hold is empty.", got[0]["text"])
			assert.Nil(t, got[0]["question"], "a declared truth asks nothing")
			assert.Equal(t, "Nobody.", got[1]["text"])
			assert.Equal(t, "Who paid the garrison?", got[1]["question"])
			assert.InDelta(t, plan.ID, got[0]["origin_plan_id"], 0)
			assert.Greater(t, got[0]["rev"], float64(before.Rev))
			assert.Greater(t, got[1]["rev"], got[0]["rev"])

			// Each has its author on file, and none sends it.
			stored := saTruths(t, h)
			require.Len(t, stored, 3)
			assert.Equal(t, &plan.PreparerID, stored[0].AuthorID, "what was learned")
			assert.Equal(t, &plan.PreparerID, stored[1].AuthorID, "a declared truth")
			assert.Equal(t, &h.tg.Players[targetIdx].ID, stored[2].AuthorID, "an answer is the answerer's")
			for _, entry := range listed {
				assert.NotContains(t, entry, "author_id")
			}
		})
	}
}

func TestSeekAnswersTruths_AVetoedQuestionAddsNothing(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, targetIdx := saAskedQuestion(t, h)
	code, body := h.post(targetIdx, saPath(plan.ID, "veto-question"), nil)
	require.Equalf(t, http.StatusOK, code, "veto: %v", body)
	assert.Empty(t, saTruthsSinceCast(t, h))
}

// The clamp: a truth newer than the newest rumor can still be marked seen, and
// nothing past it can.
func TestSeekAnswersTruths_MarkRumorsSeenReachesATruth(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
	readerIdx := (prepIdx + 1) % len(h.tg.Players)
	h.makeChoice(plan.ID, "make", []string{"declare_truth"})
	unseenRumor(t, h, "An older rumor.")
	code, body := h.post(prepIdx, saPath(plan.ID, "declare-truth"), map[string]any{"text": "The hold is empty."})
	require.Equalf(t, http.StatusOK, code, "declare: %v", body)
	truth := saTruthsSinceCast(t, h)[0]

	path := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/seen/rumors"
	code, body = h.put(readerIdx, path, map[string]any{"seen_rev": truth.Rev + 100})
	require.Equalf(t, http.StatusOK, code, "mark: %v", body)
	assert.InDelta(t, truth.Rev, body["seen_rev"], 0, "clamped to the newest truth")
	assert.Equal(t, truth.Rev, rumorsMarker(t, h, readerIdx))
}

// The writer of a truth is not shown it as new: the declarer, or the answerer.
// Everyone else is, the asker of the question included.
func TestSeekAnswersTruths_TheWriterStaysCaughtUp(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
	targetIdx := (prepIdx + 1) % len(h.tg.Players)
	saPinKnowledgeRank(t, h, plan.PreparerID, 2)
	h.makeChoice(plan.ID, "make", []string{"declare_truth", "ask_question"})

	code, body := h.post(prepIdx, saPath(plan.ID, "declare-truth"), map[string]any{"text": "The hold is empty."})
	require.Equalf(t, http.StatusOK, code, "declare: %v", body)
	declared := saTruthsSinceCast(t, h)[0]
	assert.Equal(t, declared.Rev, rumorsMarker(t, h, prepIdx), "the declarer's marker follows their truth")
	assert.Zero(t, rumorsMarker(t, h, targetIdx))

	code, body = h.post(prepIdx, saPath(plan.ID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[targetIdx].ID, "question": "Who paid the garrison?"})
	require.Equalf(t, http.StatusOK, code, "ask: %v", body)
	// The answerer has an unseen truth behind their answer, so their marker must
	// stay: moving it would mark that truth seen.
	code, body = h.post(targetIdx, saPath(plan.ID, "answer-question"), map[string]any{"answer": "Nobody."})
	require.Equalf(t, http.StatusOK, code, "answer: %v", body)
	assert.Zero(t, rumorsMarker(t, h, targetIdx), "an unseen truth keeps the answerer's marker")
	assert.Equal(t, declared.Rev, rumorsMarker(t, h, prepIdx), "the answer is new to the asker")
}

func TestSeekAnswersTruths_TheAnswererIsCaughtUpAndAnUnseenRumorHoldsTheDeclarer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, targetIdx := saAskedQuestion(t, h)
	// The answerer has read what the preparer learned, so nothing holds their marker.
	seen := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10) + "/seen/rumors"
	code, body := h.put(targetIdx, seen, map[string]any{"seen_rev": saTruths(t, h)[0].Rev})
	require.Equalf(t, http.StatusOK, code, "mark: %v", body)
	code, body = h.post(targetIdx, saPath(plan.ID, "answer-question"), map[string]any{"answer": "Nobody."})
	require.Equalf(t, http.StatusOK, code, "answer: %v", body)
	assert.Equal(t, saTruthsSinceCast(t, h)[0].Rev, rumorsMarker(t, h, targetIdx))

	h2 := newPlanLifecycle(t, 3)
	plan2, prepIdx, _ := saPrepareToRoll(t, h2, "make", 1)
	h2.makeChoice(plan2.ID, "make", []string{"declare_truth"})
	unseenRumor(t, h2, "An older rumor.")
	code, body = h2.post(prepIdx, saPath(plan2.ID, "declare-truth"), map[string]any{"text": "The hold is empty."})
	require.Equalf(t, http.StatusOK, code, "declare: %v", body)
	assert.Equal(t, saTruths(t, h2)[0].Rev, rumorsMarker(t, h2, prepIdx),
		"an unseen rumor keeps the declarer's marker")
}

// The other direction: writing or editing a rumor must not mark an unseen truth
// seen, since both sit on one marker.
func TestSeekAnswersTruths_NotSkippedByALaterRumorOrEdit(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
	otherIdx := (prepIdx + 1) % len(h.tg.Players)
	otherID := h.tg.Players[otherIdx].ID
	h.makeChoice(plan.ID, "make", []string{"declare_truth"})
	code, body := h.post(prepIdx, saPath(plan.ID, "declare-truth"), map[string]any{"text": "The hold is empty."})
	require.Equalf(t, http.StatusOK, code, "declare: %v", body)

	mine, err := h.q.CreateRumor(ctx, dbgen.CreateRumorParams{
		GameID: h.tg.Game.ID, Text: "Mine.", SourcePlayerID: &otherID, WriterID: &otherID,
		OriginPlanID: &plan.ID, AuthorID: &otherID,
	})
	require.NoError(t, err)
	assert.Zero(t, rumorsMarker(t, h, otherIdx), "the unseen truth keeps the rumor writer's marker")
	code, body = h.send(otherIdx, http.MethodPatch, "/api/rumors/"+strconv.FormatInt(mine.ID, 10), "",
		`{"text":"Mine, again."}`)
	require.Equalf(t, http.StatusOK, code, "edit: %v", body)
	assert.Zero(t, rumorsMarker(t, h, otherIdx), "and the rumor editor's")
}

// Two declares at once for one pick: one truth, one refusal. A refused request
// leaves nothing on the record.
func TestSeekAnswersTruths_ADoubleDeclareLeavesOne(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
	h.makeChoice(plan.ID, "make", []string{"declare_truth"})

	codes := make([]int, 2)
	var wg sync.WaitGroup
	for i := range codes {
		wg.Go(func() {
			codes[i], _ = h.post(prepIdx, saPath(plan.ID, "declare-truth"), map[string]any{"text": "Once."})
		})
	}
	wg.Wait()

	assert.ElementsMatch(t, []int{http.StatusOK, http.StatusConflict}, codes)
	assert.Len(t, saTruthsSinceCast(t, h), 1)
}

// saInTurn holds the plan's row, sends first and waits until it is queued on it,
// then does the same with second, and lets both go: they overlap, and first
// writes first. Each order gets its own test, so no run depends on the scheduler.
func saInTurn(t *testing.T, h *planLifecycle, planID int64, first, second func() (int, map[string]any)) (int, int) {
	t.Helper()
	release := holdPlanLock(t, h, planID)
	var a, b int
	var wg sync.WaitGroup
	wg.Go(func() { a, _ = first() })
	waitForBlockedWriters(t, h, 1)
	wg.Go(func() { b, _ = second() })
	waitForBlockedWriters(t, h, 2)
	release()
	wg.Wait()
	return a, b
}

// Ask a question and declare a truth at once. Both save the plan's state, so the
// second must read what the first wrote: a question saved from an older copy
// would drop the truth from the plan while its row stayed on the record, and the
// pick could be spent again.
func TestSeekAnswersTruths_AnAskBesideADeclare(t *testing.T) {
	for _, declareFirst := range []bool{true, false} {
		name := map[bool]string{true: "the declare lands first", false: "the question lands first"}[declareFirst]
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 1)
			h.makeChoice(plan.ID, "make", []string{"declare_truth", "ask_question"})
			targetID := h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID
			declare := func() (int, map[string]any) {
				return postConcurrently(h, prepIdx, saPath(plan.ID, "declare-truth"), map[string]any{"text": "Once."})
			}
			ask := func() (int, map[string]any) {
				return postConcurrently(h, prepIdx, saPath(plan.ID, "ask-question"),
					map[string]any{"target_id": targetID, "question": "Who?"})
			}

			wantTruths := 0
			if declareFirst {
				declared, asked := saInTurn(t, h, plan.ID, declare, ask)
				assert.Equal(t, http.StatusOK, declared)
				assert.Equal(t, http.StatusOK, asked)
				wantTruths = 1
			} else {
				asked, declared := saInTurn(t, h, plan.ID, ask, declare)
				assert.Equal(t, http.StatusOK, asked)
				assert.Equal(t, http.StatusConflict, declared, "a question is out")
			}

			sa := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData).SeekAnswers
			require.NotNil(t, sa.PendingQuestion, "the question is out")
			assert.Len(t, saTruthsSinceCast(t, h), wantTruths)
			assert.Len(t, sa.DeclaredTruths, wantTruths, "the plan and the record agree")
			assert.EqualValues(t, wantTruths, sa.DeclareTruthDone, "and the pick is counted")
		})
	}
}

// Answer and veto at once, on one question: whichever lands first stands.
func TestSeekAnswersTruths_AnAnswerBesideAVeto(t *testing.T) {
	for _, answerFirst := range []bool{true, false} {
		name := map[bool]string{true: "the answer lands first", false: "the veto lands first"}[answerFirst]
		t.Run(name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			plan, targetIdx := saAskedQuestion(t, h, "declare_truth")
			answer := func() (int, map[string]any) {
				return postConcurrently(h, targetIdx, saPath(plan.ID, "answer-question"),
					map[string]any{"answer": "Nobody."})
			}
			veto := func() (int, map[string]any) {
				return postConcurrently(h, targetIdx, saPath(plan.ID, "veto-question"), nil)
			}

			wantTruths := 0
			if answerFirst {
				answered, vetoed := saInTurn(t, h, plan.ID, answer, veto)
				assert.Equal(t, http.StatusOK, answered)
				assert.Equal(t, http.StatusConflict, vetoed, "nothing is left to veto")
				wantTruths = 1
			} else {
				vetoed, answered := saInTurn(t, h, plan.ID, veto, answer)
				assert.Equal(t, http.StatusOK, vetoed)
				assert.Equal(t, http.StatusConflict, answered, "nothing is left to answer")
			}

			sa := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData).SeekAnswers
			assert.Nil(t, sa.PendingQuestion)
			assert.Len(t, saTruthsSinceCast(t, h), wantTruths)
			assert.Len(t, sa.AnsweredQuestions, wantTruths, "the plan and the record agree")
			assert.EqualValues(t, wantTruths, sa.AskQuestionDone)
		})
	}
}

// Migration 083 on games already in play, replayed inside a rolled-back
// transaction: truths from before it get revs in plan order, what each preparer
// learned (their post) ahead of the rest of its plan, a player caught up
// on rumors gets no dot, one with an unseen rumor keeps their marker, each
// game's markers move to its own newest truth, and a plan whose saved state is
// not JSON keeps its post and doesn't stop it. Each truth gets its author; an
// answer's is the player it was asked of, and none if that is no player here.
func TestMigration083_BackfillsTruthsFromSavedPlans(t *testing.T) {
	pool := openTestDB(t)
	ctx := context.Background()
	q := dbgen.New(pool)
	tg := newTestGame(t, q, 3)
	other := newTestGame(t, q, 3)

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	tq := q.WithTx(tx)
	exec := func(sql string, args ...any) {
		t.Helper()
		_, execErr := tx.Exec(ctx, sql, args...)
		require.NoError(t, execErr)
	}
	// Written before the table goes: the rumor statement itself reads truths.
	rumor, err := tq.CreateRumor(ctx, dbgen.CreateRumorParams{GameID: tg.Game.ID, Text: "An old rumor."})
	require.NoError(t, err)
	exec("DROP TABLE truths CASCADE") // and with it migration 090's view, which reads it

	// The other game has no rumors, so a player there who has read nothing is
	// caught up too.
	caughtUp, behind, elsewhere := tg.Players[0].ID, tg.Players[1].ID, other.Players[0].ID
	exec(`INSERT INTO player_laws_rumors_seen (player_id, rumors_seen_rev) VALUES ($1, $2), ($3, $4), ($5, 0)`,
		caughtUp, rumor.Rev, behind, rumor.Rev-1, elsewhere)

	seed := func(g testGame, row int16, saved string) int64 {
		t.Helper()
		var id int64
		require.NoError(t, tx.QueryRow(ctx, `
			INSERT INTO plans (game_id, plan_type, category, preparer_id, row_number, row_order,
				prepared_at_row, status, resolution_data)
			VALUES ($1, $2, 'knowledge', $3, $4, 0, 1, 'resolving', $5) RETURNING id`,
			g.Game.ID, model.PlanSeekAnswers, g.Players[0].ID, row, saved).Scan(&id))
		return id
	}
	// The later row first, so only the ordering can put it second.
	preparer, someoneElse, logLine := tg.Players[0].ID, tg.Players[1].ID, "plan.resolving"
	later := seed(tg, 9, fmt.Sprintf(`{"seek_answers":{"declared_truths":["Third."],
		"answered_questions":[{"target_id":%d,"question":"Elsewhere?","answer":"Fourth."}],
		"pending_question":{"target_id":2,"question":"Still out?"}}}`, elsewhere))
	earlier := seed(tg, 5, fmt.Sprintf(`{"seek_answers":{"declared_truths":["First.",""],
		"answered_questions":[{"target_id":%d,"question":"Who?","answer":"Second."}]}}`, someoneElse))
	broken := seed(tg, 6, `{"seek_answers":`)
	seed(tg, 7, `{"seek_answers":{"declared_truths":null}}`)
	theirs := seed(other, 3, `{"seek_answers":{"declared_truths":["Theirs."]}}`)

	post := func(author *int64, code *string, planID int64, body string) {
		t.Helper()
		exec(`INSERT INTO scene_posts (game_id, author_id, system_code, body, plan_id, severity)
			VALUES ($1, $2, $3, $4, $5, 0)`, tg.Game.ID, author, code, body, planID)
	}
	post(&preparer, nil, broken, "Learned at six.")
	post(&preparer, nil, earlier, "Learned at five.")
	// Only the preparer's own words are what was learned.
	post(&someoneElse, nil, earlier, "Someone else's post.")
	post(nil, &logLine, earlier, "A log line.")

	sql, err := os.ReadFile("../db/migrations/083_truths.up.sql")
	require.NoError(t, err)
	exec(string(sql))

	truths, err := tq.ListTruths(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, truths, 6, "the pending question, the empty string and others' posts add nothing")
	last := rumor.Rev
	for i, want := range []struct {
		words  string
		plan   int64
		author *int64
	}{
		{"Learned at five.", earlier, &preparer},
		{"First.", earlier, &preparer},
		{"Second.", earlier, &someoneElse},
		{"Learned at six.", broken, &preparer},
		{"Third.", later, &preparer},
		{"Fourth.", later, nil}, // asked of another game's player
	} {
		assert.Equal(t, want.words, truths[i].Text)
		assert.Equal(t, want.plan, truths[i].OriginPlanID)
		assert.Equal(t, want.author, truths[i].AuthorID, want.words)
		assert.Greater(t, truths[i].Rev, last)
		last = truths[i].Rev
	}
	require.NotNil(t, truths[2].Question)
	assert.Equal(t, "Who?", *truths[2].Question)

	others, err := tq.ListTruths(ctx, other.Game.ID)
	require.NoError(t, err)
	require.Len(t, others, 1)
	assert.Equal(t, theirs, others[0].OriginPlanID)
	for _, mine := range truths {
		assert.NotEqual(t, mine.Rev, others[0].Rev, "one sequence, no rev twice")
	}

	marker := func(player int64) int64 {
		t.Helper()
		m, markErr := tq.GetLawsRumorsSeen(ctx, player)
		require.NoError(t, markErr)
		return m.RumorsSeenRev
	}
	assert.Equal(t, truths[5].Rev, marker(caughtUp), "no dot for truths from before the deploy")
	assert.Equal(t, rumor.Rev-1, marker(behind), "an unseen rumor stays unseen")
	assert.Equal(t, others[0].Rev, marker(elsewhere), "each game's marker moves to its own newest truth")
	next, err := tq.CreateRumor(ctx, dbgen.CreateRumorParams{GameID: tg.Game.ID, Text: "A new rumor."})
	require.NoError(t, err)
	assert.Greater(t, next.Rev, max(truths[5].Rev, others[0].Rev), "later entries sit above every truth")

	// A player row only goes with its game. If one ever did by itself, the truth
	// they answered stays, without an author.
	exec(`DELETE FROM players WHERE id = $1`, someoneElse)
	truths, err = tq.ListTruths(ctx, tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, truths, 6)
	assert.Nil(t, truths[2].AuthorID)

	// Last: the refusal aborts the transaction.
	_, err = tq.CreateTruth(ctx, dbgen.CreateTruthParams{GameID: tg.Game.ID, OriginPlanID: earlier, Text: ""})
	require.ErrorContains(t, err, "truths_text_check")
}
