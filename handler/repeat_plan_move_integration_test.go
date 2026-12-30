//go:build integration

package handler

// A plan move a player can owe several of, sent twice (move_step.go): the first copy lands, its
// answer is lost, and the second says the step the first was sent on. Each move that could land
// twice is here: sent again in turn, two copies at once, and with the connection dropped at every
// query of the first.

import (
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// stepTarget is one move as a test sends it, on a game set up to owe two or more of it.
type stepTarget struct {
	idx    int // the seat that sends it
	planID int64
	path   string
	body   map[string]any // carries its step, or the redelay's seat
	// landed is how many times the move has landed.
	landed func() int
	// repeat is the second copy's answer: 200 where the plan keeps what to compare, else 409.
	repeat int
}

func (s stepTarget) json(t *testing.T, without ...string) string {
	t.Helper()
	body := map[string]any{}
	maps.Copy(body, s.body)
	for _, k := range without {
		delete(body, k)
	}
	var parts []string
	for k, v := range body {
		parts = append(parts, fmt.Sprintf("%q:%s", k, mustJSON(t, v)))
	}
	return "{" + strings.Join(parts, ",") + "}"
}

func (h *planLifecycle) sendStep(s stepTarget, body string) (int, map[string]any) {
	h.t.Helper()
	return h.send(s.idx, http.MethodPost, s.path, "", body)
}

// stepMoves is every move that carries a step or a seat, each with how to set it up.
var stepMoves = []struct {
	name  string
	setup func(t *testing.T, h *planLifecycle) stepTarget
}{
	{"declare-truth", stepTruth},
	{"reveal-secret", stepReveal},
	{"ask-question", stepAsk},
	{"answer-question", stepAnswer},
	{"hide-source", stepHide},
	{"host rumor", stepHostRumor},
	{"host new peer", stepHostPeer},
	{"host challenge", stepHostChallenge},
	{"redelay face", stepRedelay},
}

func stepTruth(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	h.makeChoice(plan.ID, "make", []string{"declare_truth", "declare_truth"})
	return stepTarget{
		idx: prepIdx, planID: plan.ID, path: saPath(plan.ID, "declare-truth"), repeat: http.StatusOK,
		body: map[string]any{"text": "The wells are salted.", "step": 0},
		landed: func() int {
			return h.countWhere(
				`SELECT count(*) FROM truths WHERE origin_plan_id=$1 AND text='The wells are salted.'`,
				plan.ID,
			)
		},
	}
}

func stepReveal(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	other := (prepIdx + 1) % len(h.tg.Players)
	asset, _ := saSeedResource(t, h, other, "a ledger", 1)
	saSeedResource(t, h, other, "a second ledger", 1)
	h.makeChoice(plan.ID, "make", []string{"reveal_secret", "reveal_secret"})
	return stepTarget{
		idx: prepIdx, planID: plan.ID, path: saPath(plan.ID, "reveal-secret"), repeat: http.StatusOK,
		body: map[string]any{"asset_id": asset, "step": 0},
		landed: func() int {
			sa := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData).SeekAnswers
			return int(sa.RevealSecretDone)
		},
	}
}

func stepAsk(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	h.makeChoice(plan.ID, "make", []string{"ask_question", "ask_question"})
	target := h.tg.Players[(prepIdx+1)%len(h.tg.Players)].ID
	return stepTarget{
		idx: prepIdx, planID: plan.ID, path: saPath(plan.ID, "ask-question"), repeat: http.StatusOK,
		body: map[string]any{"target_id": target, "question": "Who paid?", "step": 0, "vetoed": false},
		landed: func() int {
			sa := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData).SeekAnswers
			if sa == nil {
				return 0
			}
			n := len(sa.AnsweredQuestions)
			if sa.PendingQuestion != nil {
				n++
			}
			return n
		},
	}
}

func stepAnswer(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	plan, targetIdx := saAskedQuestion(t, h, "ask_question")
	return stepTarget{
		idx: targetIdx, planID: plan.ID, path: saPath(plan.ID, "answer-question"), repeat: http.StatusOK,
		body: map[string]any{"answer": "The steward.", "step": 0, "vetoed": false},
		landed: func() int {
			sa := loadResolutionData(mustGetPlan(t, h, plan.ID).ResolutionData).SeekAnswers
			return len(sa.AnsweredQuestions)
		},
	}
}

func stepHide(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	plan, prepIdx, _, _ := srRumorAbout(t, h, nil)
	h.jumpToRow(*plan.RowNumber)
	h.resolve(plan.ID)
	roll := srCast(t, h, plan.ID, "The Duchess sold the northern pass.")
	h.forceRoll(roll.ID, makeOutcome, 2)
	h.makeChoice(plan.ID, makeOutcome, []string{"hide_source", "hide_source"})
	holder := h.mainCharacterID(prepIdx)
	return stepTarget{
		idx: prepIdx, planID: plan.ID, path: srPath(plan.ID, "hide-source"), repeat: http.StatusConflict,
		body: map[string]any{"secret_asset_id": holder, "secret_text": "A steward.", "step": 0},
		landed: func() int {
			return h.countWhere(`SELECT count(*) FROM secrets WHERE asset_id=$1 AND text='A steward.'`, holder)
		},
	}
}

// stepHost leaves the host owed three makes: one for hosting, one for each guest who sat out.
func stepHost(t *testing.T, h *planLifecycle, body map[string]any, landed func(planID int64) int) stepTarget {
	t.Helper()
	plan, hostIdx := hfPrepareToSocializing(t, h)
	for i := range h.tg.Players {
		if i == hostIdx {
			continue
		}
		code, out := h.post(i, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
		require.Equalf(t, http.StatusOK, code, "opt out: %v", out)
	}
	if _, named := body["target_player_id"]; named {
		body["target_player_id"] = h.tg.Players[(hostIdx+1)%len(h.tg.Players)].ID
	}
	body["step"] = 0
	return stepTarget{
		idx: hostIdx, planID: plan.ID, path: hfPath(plan.ID, "host-choice"), repeat: http.StatusConflict,
		body: body, landed: func() int { return landed(plan.ID) },
	}
}

func stepHostRumor(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	return stepHost(t, h, map[string]any{"choice": "spread_rumor", "rumor_text": "The wine is watered."},
		func(int64) int { return hfRumorCount(t, h) })
}

func stepHostPeer(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	return stepHost(t, h, map[string]any{
		"choice": "introduce_peer", "peer_name": "Nim", "peer_marginalia": []string{"quick"},
	}, func(planID int64) int { return len(hfChallengeState(t, h, planID).HostMakesTaken) })
}

func stepHostChallenge(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	body := hfChallengeBody(0)
	body["choice"] = "challenge_duel"
	return stepHost(t, h, body, func(planID int64) int {
		return len(hfChallengeState(t, h, planID).HostMakesTaken)
	})
}

// stepRedelay leaves one player, the partner who also won perform_steps, holding both seats of
// the parting's redelay reveal.
func stepRedelay(t *testing.T, h *planLifecycle) stepTarget {
	t.Helper()
	const dualIdx = 1
	partner := h.tg.Players[dualIdx].ID
	m, revealID := clDriveToRedelay(t, h)
	h.seedMadeDemand(dualIdx, m.plan.ID, gamepkg.DemandOptionWinners{gamepkg.DemandOptionPerformSteps: partner})
	return stepTarget{
		idx: dualIdx, planID: m.plan.ID, path: clPath(m.plan.ID, "redelay-reveal"),
		repeat: http.StatusOK,
		body:   map[string]any{"face": 3, "seat": partner},
		landed: func() int {
			return h.countWhere(
				`SELECT count(*) FROM simultaneous_reveal_entries WHERE reveal_id=$1 AND revealed_at IS NOT NULL`,
				revealID,
			)
		},
	}
}

// A second copy, sent once the first has landed, lands nowhere and says nothing to the table.
func TestRepeatPlanMove_TheSecondCopyLandsNowhere(t *testing.T) {
	for _, move := range stepMoves {
		t.Run(move.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := move.setup(t, h)
			code, body := h.sendStep(s, s.json(t))
			require.Lessf(t, code, 300, "the first copy: %v", body)
			require.Equal(t, 1, s.landed())
			quiet := h.quiet(t)

			code, body = h.sendStep(s, s.json(t))

			assert.Equalf(t, s.repeat, code, "%v", body)
			if s.repeat == http.StatusConflict {
				assert.Equal(t, errStepAlreadyTaken.Error(), body["error"])
			}
			assert.Equal(t, 1, s.landed())
			quiet()
		})
	}
}

// Two copies at once, both held in the queue for the plan: one lands.
func TestRepeatPlanMove_TwoCopiesAtOnceLandOnce(t *testing.T) {
	for _, move := range stepMoves {
		t.Run(move.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := move.setup(t, h)
			body := s.json(t)
			release := holdPlanLock(t, h, s.planID)
			codes := make([]int, 2)
			var wg sync.WaitGroup
			for i := range codes {
				wg.Go(func() { codes[i], _ = h.sendStep(s, body) })
				waitForBlockedWriters(t, h, i+1)
			}
			release()
			wg.Wait()

			assert.Less(t, codes[0], 300)
			if s.repeat == http.StatusOK {
				assert.Less(t, codes[1], 300)
			} else {
				assert.Equal(t, http.StatusConflict, codes[1])
			}
			assert.Equal(t, 1, s.landed())
		})
	}
}

// stepQueries is the distinct queries the move runs, in order.
func stepQueries(t *testing.T, h *planLifecycle, s stepTarget) []string {
	t.Helper()
	rec := &recordingDB{pool: h.pool}
	router := chi.NewRouter()
	Mount(router, RouteConfig{Store: &db.Store{Pool: h.pool, Q: dbgen.New(rec)}, Manager: h.manager})
	req := httptest.NewRequest(http.MethodPost, s.path, strings.NewReader(s.json(t)))
	req.AddCookie(&http.Cookie{Name: "player_token", Value: h.tokens[s.idx]})
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	require.Less(t, w.Code, 300, w.Body.String())
	require.NotEmpty(t, rec.seen)
	return rec.seen
}

// The connection drops at each query the move runs, the move finishes anyway, and the same
// request goes again: it has landed once, whichever point it was.
func TestRepeatPlanMove_EveryDropPointLandsOnce(t *testing.T) {
	for _, move := range stepMoves {
		t.Run(move.name, func(t *testing.T) {
			probe := newPlanLifecycle(t, 3)
			for _, query := range stepQueries(t, probe, move.setup(t, probe)) {
				t.Run(query, func(t *testing.T) {
					h := newPlanLifecycle(t, 3)
					s := move.setup(t, h)
					dropRequest(t, h, query, nil, s.idx, dropOptions{
						wait: 20 * time.Millisecond, inTx: true, method: http.MethodPost, path: s.path, body: s.json(t),
					})
					require.Equal(t, 1, s.landed(), "the first copy ran to its end")

					code, body := h.sendStep(s, s.json(t))

					assert.Equalf(t, s.repeat, code, "%v", body)
					assert.Equal(t, 1, s.landed())
				})
			}
		})
	}
}

// A tab that loaded before the step sends none, and is as it was: each copy is a move.
func TestRepeatPlanMove_NoStepIsAsBefore(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := stepTruth(t, h)
	for range 2 {
		code, body := h.sendStep(s, s.json(t, "step"))
		require.Equalf(t, http.StatusOK, code, "%v", body)
	}
	assert.Equal(t, 2, s.landed())
}

// The same words sent on purpose, once the first is known to be in, are a second truth; and the
// plan's last move is still answered when it comes again, after the plan has resolved.
func TestRepeatPlanMove_ADeliberateSecondAndTheLastOne(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := stepTruth(t, h)
	code, first := h.sendStep(s, s.json(t))
	require.Equalf(t, http.StatusOK, code, "%v", first)
	assert.EqualValues(t, 1, first["done"], "the page sends this as the next one's step")
	s.body["step"] = 1
	second := s.json(t)
	code, body := h.sendStep(s, second)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	require.Equal(t, 2, s.landed())
	require.Equal(t, "resolved", string(mustGetPlan(t, h, s.planID).Status))
	quiet := h.quiet(t)

	code, body = h.sendStep(s, second)

	assert.Equalf(t, http.StatusOK, code, "%v", body)
	assert.Equal(t, 2, s.landed())
	quiet()
}

// A different pick after a lost answer is never answered as done: it is refused, and lands once
// the page says the count as it is.
func TestRepeatPlanMove_ADifferentPickIsNeverAnsweredUnsaved(t *testing.T) {
	cases := []struct {
		name  string
		setup func(*testing.T, *planLifecycle) stepTarget
		other func(*planLifecycle, stepTarget)
	}{
		{"truth", stepTruth, func(_ *planLifecycle, s stepTarget) { s.body["text"] = "The bridge is down." }},
		{"reveal", stepReveal, func(h *planLifecycle, s stepTarget) {
			s.body["asset_id"] = h.countWhere(`SELECT id FROM assets WHERE game_id=$1 AND name='a second ledger'`,
				h.tg.Game.ID)
		}},
		{
			"hide-source",
			stepHide,
			func(h *planLifecycle, s stepTarget) { s.body["secret_asset_id"] = h.seedPeer(s.idx, "Cassius") },
		},
		{
			"host rumor",
			stepHostRumor,
			func(_ *planLifecycle, s stepTarget) { s.body["rumor_text"] = "The band is unpaid." },
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := c.setup(t, h)
			code, body := h.sendStep(s, s.json(t))
			require.Lessf(t, code, 300, "%v", body)
			posts := h.countWhere(`SELECT count(*) FROM scene_posts WHERE game_id=$1`, h.tg.Game.ID)

			c.other(h, s)
			code, body = h.sendStep(s, s.json(t))

			assert.Equalf(t, http.StatusConflict, code, "%v", body)
			assert.Equal(t, posts, h.countWhere(`SELECT count(*) FROM scene_posts WHERE game_id=$1`, h.tg.Game.ID))
			s.body["step"] = 1
			code, body = h.sendStep(s, s.json(t))
			assert.Lessf(t, code, 300, "with the count as it is: %v", body)
		})
	}
}

// Two different moves sent on one step, at once: whichever reaches the plan first lands, and
// the other is refused.
func TestRepeatPlanMove_TwoDifferentAtOnce(t *testing.T) {
	for _, firstWords := range []string{"The wells are salted.", "The bridge is down."} {
		t.Run(firstWords, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := stepTruth(t, h)
			words := []string{"The wells are salted.", "The bridge is down."}
			if firstWords != words[0] {
				words[0], words[1] = words[1], words[0]
			}
			call := func(text string) func() (int, map[string]any) {
				return func() (int, map[string]any) {
					return h.sendStep(s, fmt.Sprintf(`{"text":%q,"step":0}`, text))
				}
			}

			a, b := saInTurn(t, h, s.planID, call(words[0]), call(words[1]))

			assert.Equal(t, http.StatusOK, a)
			assert.Equal(t, http.StatusConflict, b)
			truths := saTruthsSinceCast(t, h)
			require.Len(t, truths, 1)
			assert.Equal(t, words[0], truths[0].Text)
		})
	}
}

// An answer that comes again after the asker has asked the next question never answers that one.
func TestRepeatPlanMove_ALateAnswerStaysOffTheNextQuestion(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := stepAnswer(t, h)
	asker := h.preparerIdxFor(s.planID)
	code, body := h.sendStep(s, s.json(t))
	require.Equalf(t, http.StatusOK, code, "%v", body)
	code, body = h.post(asker, saPath(s.planID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[s.idx].ID, "question": "And who else?"})
	require.Equalf(t, http.StatusOK, code, "%v", body)

	code, body = h.sendStep(s, s.json(t))

	assert.Equalf(t, http.StatusOK, code, "%v", body)
	assert.Equal(t, 1, s.landed())
	sa := loadResolutionData(mustGetPlan(t, h, s.planID).ResolutionData).SeekAnswers
	require.NotNil(t, sa.PendingQuestion, "the next question still waits")
	s.body["answer"] = "Nobody."
	code, _ = h.sendStep(s, s.json(t))
	assert.Equal(t, http.StatusConflict, code, "other words on the old step")
	assert.Equal(t, 1, s.landed())
}

// A question that was answered, or vetoed, between the two taps is not asked again; and after
// the veto the page's own tap, which shows it, goes through.
func TestRepeatPlanMove_AQuestionSettledBetweenTheTaps(t *testing.T) {
	t.Run("answered", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		s := stepAsk(t, h)
		code, body := h.sendStep(s, s.json(t))
		require.Equalf(t, http.StatusOK, code, "%v", body)
		target := (s.idx + 1) % len(h.tg.Players)
		code, body = h.post(target, saPath(s.planID, "answer-question"), map[string]any{"answer": "No."})
		require.Equalf(t, http.StatusOK, code, "%v", body)

		code, body = h.sendStep(s, s.json(t))

		assert.Equalf(t, http.StatusOK, code, "%v", body)
		assert.Equal(t, 1, s.landed())
	})
	t.Run("vetoed", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		s := stepAsk(t, h)
		target := (s.idx + 1) % len(h.tg.Players)
		saPinKnowledgeRank(t, h, h.tg.Players[target].ID, 2)
		code, body := h.sendStep(s, s.json(t))
		require.Equalf(t, http.StatusOK, code, "%v", body)
		code, body = h.post(target, saPath(s.planID, "veto-question"), nil)
		require.Equalf(t, http.StatusOK, code, "%v", body)

		code, body = h.sendStep(s, s.json(t))

		assert.Equalf(t, http.StatusConflict, code, "%v", body)
		assert.Equal(t, 0, s.landed())
		s.body["vetoed"] = true
		code, body = h.sendStep(s, s.json(t))
		assert.Equalf(t, http.StatusOK, code, "%v", body)
		assert.Equal(t, 1, s.landed())
	})
}

// The count is the host's own: a guest's turn in between doesn't refuse the host's next make.
func TestRepeatPlanMove_AGuestsMoveDoesNotRefuseTheHosts(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	guest, other := (hostIdx+1)%3, (hostIdx+2)%3
	code, body := h.post(guest, hfPath(plan.ID, "guest-roll"), map[string]any{"action": "opt_out"})
	require.Equalf(t, http.StatusOK, code, "%v", body)
	s := stepTarget{idx: hostIdx, planID: plan.ID, path: hfPath(plan.ID, "host-choice")}
	code, body = h.sendStep(s, `{"choice":"spread_rumor","rumor_text":"One.","step":0}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	assert.EqualValues(t, 1, body["done"])

	hfGuestRoll(t, h, plan.ID, other, "make", "spread_rumor", map[string]any{"rumor_text": "A guest's."})
	code, body = h.sendStep(s, `{"choice":"spread_rumor","rumor_text":"Two.","step":1}`)

	assert.Equalf(t, http.StatusOK, code, "%v", body)
}

// A challenge declined before the second tap is not thrown again, and a late answer to it does
// not answer a challenge from someone else.
func TestRepeatPlanMove_AChallengeAndItsAnswer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := stepHostChallenge(t, h)
	target := (s.idx + 1) % 3
	code, body := h.sendStep(s, s.json(t))
	require.Lessf(t, code, 300, "%v", body)
	decline := func(challenger int64) int {
		code, _ := h.post(target, hfPath(s.planID, "respond-challenge"),
			map[string]any{"accept": false, "challenger_id": challenger})
		return code
	}
	require.Equal(t, http.StatusConflict, decline(h.tg.Players[target].ID), "someone else's challenge")
	require.Equal(t, http.StatusOK, decline(h.tg.Players[s.idx].ID))

	code, body = h.sendStep(s, s.json(t))

	assert.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Nil(t, hfChallengeState(t, h, s.planID).PendingChallenge)
}

// Both seats: the same die for the second seat, named as the second, lands there; and the face
// that ended the liaison is answered when it comes again.
func TestRepeatPlanMove_TheSameDieForTheSecondSeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := stepRedelay(t, h)
	first := s.json(t)
	code, body := h.sendStep(s, first)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	code, body = h.sendStep(s, `{"face":5,"seat":`+mustJSON(t, s.body["seat"])+`}`)
	require.Equalf(t, http.StatusConflict, code, "another die for a seat that is in: %v", body)

	s.body["seat"] = h.tg.Players[0].ID
	second := s.json(t)
	code, body = h.sendStep(s, second)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	require.Equal(t, model.PlanResolved, planOf(t, h, s.planID).Status, "the second face ended the liaison")
	require.Equal(t, 2, s.landed())
	quiet := h.quiet(t)

	code, body = h.sendStep(s, second)

	assert.Equalf(t, http.StatusOK, code, "%v", body)
	quiet()
	// So is the first seat's, whose answer may be the one that was lost.
	code, body = h.sendStep(s, first)
	assert.Equalf(t, http.StatusOK, code, "%v", body)
	quiet()
	// Another die for a seat that is in has not landed, and there is nothing left to
	// put it on.
	code, body = h.sendStep(s, `{"face":5,"seat":`+mustJSON(t, s.body["seat"])+`}`)
	assert.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Equal(t, "reveal is already complete", body["error"])
	quiet()
}

// The seat a face names is one of the sender's own: neither partner can fill the other's.
func TestRepeatPlanMove_AFaceFillsOnlyTheSendersSeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m, revealID := clDriveToRedelay(t, h)
	path := clPath(m.plan.ID, "redelay-reveal")
	const preparerIdx, partnerIdx = 0, 1

	for sender, other := range map[int]int{preparerIdx: partnerIdx, partnerIdx: preparerIdx} {
		code, body := h.post(sender, path, map[string]any{"face": 3, "seat": h.tg.Players[other].ID})

		assert.Equalf(t, http.StatusForbidden, code, "seat %d naming seat %d: %v", sender, other, body)
	}
	assert.Zero(t, h.countWhere(
		`SELECT count(*) FROM simultaneous_reveal_entries WHERE reveal_id=$1 AND revealed_at IS NOT NULL`, revealID))
}

// A question is a repeat only of the same words to the same player, out or answered.
func TestRepeatPlanMove_OnlyTheSameQuestionIsARepeat(t *testing.T) {
	for _, answered := range []bool{false, true} {
		t.Run(fmt.Sprintf("answered=%t", answered), func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			s := stepAsk(t, h)
			target, other := (s.idx+1)%3, (s.idx+2)%3
			code, body := h.sendStep(s, s.json(t))
			require.Equalf(t, http.StatusOK, code, "%v", body)
			if answered {
				code, body = h.post(target, saPath(s.planID, "answer-question"), map[string]any{"answer": "No."})
				require.Equalf(t, http.StatusOK, code, "%v", body)
			}
			asked := s.body["target_id"]

			s.body["question"] = "Who else?"
			code, body = h.sendStep(s, s.json(t))
			assert.Equalf(t, http.StatusConflict, code, "other words: %v", body)
			s.body["question"], s.body["target_id"] = "Who paid?", h.tg.Players[other].ID
			code, body = h.sendStep(s, s.json(t))
			assert.Equalf(t, http.StatusConflict, code, "another player: %v", body)
			assert.Equal(t, 1, s.landed())

			s.body["target_id"] = asked
			code, body = h.sendStep(s, s.json(t))
			assert.Equalf(t, http.StatusOK, code, "the same again: %v", body)
		})
	}
}

// An answer is a repeat only from the player who gave it.
func TestRepeatPlanMove_OnlyTheAnswerersAnswerIsARepeat(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := stepAnswer(t, h)
	code, body := h.sendStep(s, s.json(t))
	require.Equalf(t, http.StatusOK, code, "%v", body)

	s.idx = 3 - s.idx - h.preparerIdxFor(s.planID)
	code, body = h.sendStep(s, s.json(t))

	assert.Equalf(t, http.StatusConflict, code, "%v", body)
}

// An answer to a question vetoed before it arrived does not answer the one asked in its place.
func TestRepeatPlanMove_AnAnswerToAVetoedQuestionStaysOffItsReplacement(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	s := stepAnswer(t, h)
	asker := h.preparerIdxFor(s.planID)
	code, body := h.post(s.idx, saPath(s.planID, "veto-question"), nil)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	code, body = h.post(asker, saPath(s.planID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[s.idx].ID, "question": "Who paid the watch?"})
	require.Equalf(t, http.StatusOK, code, "%v", body)

	code, body = h.sendStep(s, s.json(t))

	assert.Equalf(t, http.StatusConflict, code, "%v", body)
	assert.Equal(t, 0, s.landed())
	s.body["vetoed"] = true
	code, body = h.sendStep(s, s.json(t))
	assert.Equalf(t, http.StatusOK, code, "%v", body)
}
