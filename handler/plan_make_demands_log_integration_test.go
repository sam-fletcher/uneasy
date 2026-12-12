//go:build integration

// handler/plan_make_demands_log_integration_test.go — how the action log words a
// step a Make Demands perform-steps winner (the stand-in) takes in the preparer's
// place (owner, 2026-12-06): "At bob's demand, alice asked carol: …".
//
// The preparer's character acts and the demander made them, so one line names
// both. Each test drives a step as the stand-in and checks the exact line, then a
// no-demand twin checks the line is unchanged. A third party acting in their own
// role gets no prefix, and neither does the stand-in acting in another seat of
// their own.
//
// The prefix changes only who is named: none of these tests may find a secret's
// text in a log line, and the reworded secret lines carry none.

package handler

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// demandedBy is the start of a stand-in's line: the demander's prefix and the
// preparer's character, marked the way the log marks them.
func demandedBy(h *planLifecycle, winnerIdx, prepIdx int) string {
	return "At " + h.mark(winnerIdx) + "'s demand, " + h.mark(prepIdx)
}

// requireLogLine fails unless a log body equals want exactly, and returns it.
func requireLogLine(t *testing.T, h *planLifecycle, want string) {
	t.Helper()
	bodies := allLogBodies(t, h)
	if slices.Contains(bodies, want) {
		return
	}
	require.Failf(t, "no such log line", "want %q in %q", want, bodies)
}

// requireLogContaining fails unless some log body contains every part; it
// returns that body.
func requireLogContaining(t *testing.T, h *planLifecycle, parts ...string) string {
	t.Helper()
	for _, b := range allLogBodies(t, h) {
		ok := true
		for _, p := range parts {
			ok = ok && strings.Contains(b, p)
		}
		if ok {
			return b
		}
	}
	require.Failf(t, "no such log line", "want a body with %q in %q", parts, allLogBodies(t, h))
	return ""
}

// mcMark is the marked name of a player's main character, as a log line shows it.
func mcMark(t *testing.T, h *planLifecycle, idx int) string {
	t.Helper()
	a, err := h.q.GetAssetByID(t.Context(), clMC(t, h, idx))
	require.NoError(t, err)
	return bareMark(a.Name)
}

// requireNoDemandPrefix fails when any log body names a demander.
func requireNoDemandPrefix(t *testing.T, h *planLifecycle) {
	t.Helper()
	for _, b := range allLogBodies(t, h) {
		assert.NotContains(t, strings.ToLower(b), "'s demand,", "nobody made the preparer act")
	}
}

// requireNoWinnerTitle fails when any log body still names "the Make Demands
// winner": the line names the demander by name and the preparer's character as the
// actor. It checks the rendered text, never the source.
func requireNoWinnerTitle(t *testing.T, h *planLifecycle) {
	t.Helper()
	for _, b := range allLogBodies(t, h) {
		assert.NotContains(t, b, "Make Demands winner", "log lines name the demander, not their title")
	}
}

// ── Chronicle Histories ──────────────────────────────────────────────────────

// A make step the stand-in takes reads "At bob's demand, alice …". A mar pick is
// every player's own, so the stand-in's own mar pick carries no prefix even while
// the demand is in force.
func TestDemandLog_Chronicle_MakeStep(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := chPrepareToRoll(t, h, "make", 2)
	standIdx := (prepIdx + 1) % 3
	demanderWins(h, plan.ID, standIdx)

	code, body := h.post(standIdx, planPath(plan.ID, "make-step"), map[string]any{"option": "total_control"})
	require.Equalf(t, http.StatusOK, code, "the winner takes the step: %v", body)

	requireLogLine(t, h, demandedBy(h, standIdx, prepIdx)+" took narrative control of a moment.")
}

func TestDemandLog_Chronicle_MakeStepWithoutADemandIsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := chPrepareToRoll(t, h, "make", 2)

	code, body := h.post(prepIdx, planPath(plan.ID, "make-step"), map[string]any{"option": "total_control"})
	require.Equalf(t, http.StatusOK, code, "the preparer takes the step: %v", body)

	requireLogLine(t, h, h.mark(prepIdx)+" took narrative control of a moment.")
	requireNoDemandPrefix(t, h)
}

func TestDemandLog_Chronicle_AMarPickIsTheirOwnRole(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := chPrepareToRoll(t, h, "mar", 1)
	standIdx := (prepIdx + 1) % 3
	demanderWins(h, plan.ID, standIdx)

	code, body := h.post(standIdx, planPath(plan.ID, "mar-choice"), map[string]any{"choice": "total_control"})
	require.Equalf(t, http.StatusOK, code, "the winner picks as themselves: %v", body)

	requireLogLine(t, h, h.mark(standIdx)+" took narrative control of a moment.")
	requireNoDemandPrefix(t, h)
}

// chRollBeforeDemand is chPrepareToRoll with the made demand seeded before the dice
// land. The success line is written as they land, so the demander must already hold
// the perform-steps option then. It returns the preparer's seat and the seat the
// demander would take (the next one round).
func chRollBeforeDemand(t *testing.T, h *planLifecycle, withDemand bool) (dbgen.Plan, int, int) {
	t.Helper()
	notes := "the lost charter"
	plan := h.prepare(PreparePlanRequest{
		PlanType:         model.PlanChronicleHistories,
		PreparationNotes: &notes,
	})
	require.NotNil(t, plan.RowNumber)
	saPinKnowledgeRank(t, h, plan.PreparerID, 3)
	h.jumpToRow(*plan.RowNumber)
	require.Nil(t, h.resolve(plan.ID), "Chronicle Histories opens the invoke phase with no roll")

	prepIdx := h.preparerIdxFor(plan.ID)
	standIdx := (prepIdx + 1) % 3
	if withDemand {
		demanderWins(h, plan.ID, standIdx)
	}
	roll := chCastRoll(t, h, plan.ID)
	h.forceRoll(roll.ID, "make", roll.Difficulty)
	return plan, prepIdx, standIdx
}

// The make's success line names the demander as the reason the preparer's character
// shapes the scene. With no demand it is unchanged.
func TestDemandLog_Chronicle_SuccessLine(t *testing.T) {
	t.Run("a perform-steps winner is named", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		_, prepIdx, standIdx := chRollBeforeDemand(t, h, true)
		requireLogLine(t, h, "Chronicle Histories succeeded — at "+h.mark(standIdx)+"'s demand, "+
			h.mark(prepIdx)+" shapes the scene from history.")
	})
	t.Run("without a demand it is unchanged", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		_, prepIdx, _ := chRollBeforeDemand(t, h, false)
		requireLogLine(t, h, "Chronicle Histories succeeded — "+h.mark(prepIdx)+" shapes the scene from history.")
		requireNoDemandPrefix(t, h)
	})
}

// ── Seek Answers ─────────────────────────────────────────────────────────────

// Declaring a truth, the reveal and the asked line each read behind the prefix.
// The reveal names the preparer, who is who learns the secrets now (PR #337), and
// the secret's text reaches no log line.
func TestDemandLog_SeekAnswers_DeclareRevealAndAsk(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 4)
	standIdx, targetIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	holder := h.seedPeer(targetIdx, "Lady Verrin")
	const secretText = "the vault code is 1789"
	h.seedSecret(holder, targetIdx, secretText)
	saPinKnowledgeRank(t, h, h.tg.Players[prepIdx].ID, 2) // nobody outranks the preparer: no veto
	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"declare_truth", "reveal_secret", "ask_question"})
	by := demandedBy(h, standIdx, prepIdx)

	code, body := h.post(standIdx, planPath(plan.ID, "declare-truth"), map[string]any{"text": "The crown is bankrupt."})
	require.Equalf(t, http.StatusOK, code, "declare: %v", body)
	requireLogLine(t, h, by+" declared a truth: "+curlyQuote("The crown is bankrupt."))

	code, body = h.post(standIdx, planPath(plan.ID, "reveal-secret"), map[string]any{"asset_id": holder})
	require.Equalf(t, http.StatusOK, code, "reveal: %v", body)
	requireLogLine(t, h, by+" learned the secrets of **Lady Verrin**.")

	code, body = h.post(standIdx, planPath(plan.ID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[targetIdx].ID, "question": "Where were you?"})
	require.Equalf(t, http.StatusOK, code, "ask: %v", body)
	code, body = h.post(targetIdx, planPath(plan.ID, "answer-question"), map[string]any{"answer": "At home."})
	require.Equalf(t, http.StatusOK, code, "answer: %v", body)
	// The asker is the preparer's character, made to ask by the demander; the
	// answerer acts in their own role and is named without a prefix.
	requireLogLine(
		t,
		h,
		by+" asked "+h.mark(targetIdx)+": "+curlyQuote("Where were you?")+" — they answered: "+curlyQuote("At home."),
	)

	for _, b := range allLogBodies(t, h) {
		assert.NotContains(t, b, secretText, "the secret's text never reaches the log")
	}
}

func TestDemandLog_SeekAnswers_BreakResource(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 2)
	standIdx, thirdIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	resource, margs := saSeedResource(t, h, thirdIdx, "the third player's ledger", 2)
	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"break_resource"})

	code, body := h.post(standIdx, planPath(plan.ID, "break-resource"),
		map[string]any{"asset_id": resource, "marginalia_id": margs[0]})
	require.Equalf(t, http.StatusOK, code, "break: %v", body)

	requireLogContaining(t, h, demandedBy(h, standIdx, prepIdx)+" broke **the third player's ledger**.")
}

// Without a demand the preparer's lines read as they always did, and a Make Demands
// plan whose perform-steps winner IS the preparer changes nothing either.
func TestDemandLog_SeekAnswers_WithoutADemandIsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 4)
	targetIdx := (prepIdx + 1) % 3
	holder := h.seedPeer(targetIdx, "Lady Verrin")
	h.seedSecret(holder, targetIdx, "the vault code is 1789")
	h.makeChoiceAs(prepIdx, plan.ID, "make", []string{"reveal_secret", "declare_truth"})

	code, body := h.post(prepIdx, planPath(plan.ID, "reveal-secret"), map[string]any{"asset_id": holder})
	require.Equalf(t, http.StatusOK, code, "reveal: %v", body)
	requireLogLine(t, h, h.mark(prepIdx)+" learned the secrets of **Lady Verrin**.")

	demanderWins(h, plan.ID, prepIdx) // the preparer won their own perform-steps option
	code, body = h.post(prepIdx, planPath(plan.ID, "declare-truth"), map[string]any{"text": "Nothing changes."})
	require.Equalf(t, http.StatusOK, code, "declare: %v", body)
	requireLogLine(t, h, h.mark(prepIdx)+" declared a truth: "+curlyQuote("Nothing changes."))
	requireNoDemandPrefix(t, h)
}

// The player who vetoes acts in their own role: no prefix on their line.
func TestDemandLog_SeekAnswers_AVetoIsTheirOwnRole(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, _ := saPrepareToRoll(t, h, "make", 4)
	standIdx, targetIdx := (prepIdx+1)%3, (prepIdx+2)%3
	demanderWins(h, plan.ID, standIdx)
	saPinKnowledgeRank(t, h, h.tg.Players[targetIdx].ID, 2) // the target outranks the preparer: they may veto
	h.makeChoiceAs(standIdx, plan.ID, "make", []string{"ask_question"})

	code, body := h.post(standIdx, planPath(plan.ID, "ask-question"),
		map[string]any{"target_id": h.tg.Players[targetIdx].ID, "question": "Where were you?"})
	require.Equalf(t, http.StatusOK, code, "ask: %v", body)
	code, body = h.post(targetIdx, planPath(plan.ID, "veto-question"), nil)
	require.Equalf(t, http.StatusOK, code, "veto: %v", body)

	requireLogContaining(t, h, h.mark(targetIdx)+" vetoed "+h.mark(prepIdx)+"'s question")
	requireNoDemandPrefix(t, h)
}

// ── Propose Decree ───────────────────────────────────────────────────────────

func TestDemandLog_ProposeDecree_Addendum(t *testing.T) {
	for _, withDemand := range []bool{true, false} {
		h := newPlanLifecycle(t, 3)
		plan := pdPrepareAndResolve(t, h, 0) // a Monarch preparer is their own signatory
		prepIdx := h.preparerIdxFor(plan.ID)
		demanderIdx := (prepIdx + 1) % 3
		pdDeclineRemaining(t, h, plan.ID)
		roll := pdCallRoll(t, h, plan.ID, prepIdx)
		h.forceRoll(roll.ID, "make", roll.Difficulty)

		signerIdx := prepIdx
		want := h.mark(prepIdx) + " placed the signatory's addendum at the end of the law:"
		if withDemand {
			demanderWins(h, plan.ID, demanderIdx)
			signerIdx = demanderIdx
			want = demandedBy(h, demanderIdx, prepIdx) + " placed the signatory's addendum at the end of the law:"
		}
		code, body := h.post(signerIdx, planPath(plan.ID, "set-addendum"),
			map[string]any{"connector": "and", "addendum": "exempting grain"})
		require.Equalf(t, http.StatusOK, code, "withDemand=%v: %v", withDemand, body)
		requireLogContaining(t, h, want)
		if !withDemand {
			requireNoDemandPrefix(t, h)
		}
	}
}

// A signatory who is a third party signs in their own role: the demander does not
// stand behind that signature.
func TestDemandLog_ProposeDecree_AThirdPartySignatoryIsTheirOwnRole(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	plan := pdPrepareAndResolve(t, h, 2)
	prepIdx := h.preparerIdxFor(plan.ID)
	pd := pdData(t, h, plan.ID)
	require.NotNil(t, pd.SignatoryID)
	sigIdx := pdPlayerIdx(t, h, *pd.SignatoryID)
	require.NotEqual(t, prepIdx, sigIdx)
	pdDeclineRemaining(t, h, plan.ID)
	roll := pdCallRoll(t, h, plan.ID, sigIdx)
	h.forceRoll(roll.ID, "make", roll.Difficulty)
	demanderWins(h, plan.ID, 3)

	code, body := h.post(sigIdx, planPath(plan.ID, "set-addendum"),
		map[string]any{"connector": "and", "addendum": "so be it"})
	require.Equalf(t, http.StatusOK, code, "the signatory signs: %v", body)

	requireLogContaining(t, h, h.mark(sigIdx)+" placed the signatory's addendum")
	requireNoDemandPrefix(t, h)
}

// A made decree's enactment and its resource are two halves of one post. The
// enactment stays plain (signing is the signatory's own act); the resource half
// names the demander when one stood in for the preparer, and is unchanged otherwise.
func TestDemandLog_ProposeDecree_ResourceLine(t *testing.T) {
	const resourceName, marginalia = "The Royal Granary", "a trait"
	for _, withDemand := range []bool{true, false} {
		h := newPlanLifecycle(t, 3)
		plan := pdPrepareAndResolve(t, h, 0) // a Monarch preparer is their own signatory
		prepIdx := h.preparerIdxFor(plan.ID)
		demanderIdx := (prepIdx + 1) % 3
		pdDeclineRemaining(t, h, plan.ID)
		roll := pdCallRoll(t, h, plan.ID, prepIdx)
		h.forceRoll(roll.ID, "make", roll.Difficulty)

		enactIdx := prepIdx
		if withDemand {
			demanderWins(h, plan.ID, demanderIdx)
			enactIdx = demanderIdx
		}
		code, body := h.post(enactIdx, planPath(plan.ID, "set-addendum"),
			map[string]any{"connector": "and", "addendum": "exempting grain"})
		require.Equalf(t, http.StatusOK, code, "withDemand=%v set-addendum: %v", withDemand, body)
		code, body = h.post(enactIdx, planPath(plan.ID, "enact-law"),
			map[string]any{"resource_name": resourceName, "resource_marginalia": []string{marginalia}})
		require.Equalf(t, http.StatusOK, code, "withDemand=%v enact-law: %v", withDemand, body)

		enacted := requireLogContaining(t, h, "The decree was enacted, signed by ")
		enactment, _, _ := strings.Cut(enacted, "\n\n")
		assert.NotContains(t, enactment, "demand", "the enactment half is the signatory's own act")
		resource := bareMark(resourceName) + ", with marginalia: " + curlyQuote(marginalia) + "."
		if withDemand {
			assert.Contains(t, enacted, demandedBy(h, demanderIdx, prepIdx)+" created a new resource, "+resource,
				"the resource half names the demander")
			assert.Less(t, strings.Index(enacted, "The decree was enacted"),
				strings.Index(enacted, "created a new resource"), "the enactment half comes first")
		} else {
			assert.Contains(
				t,
				enacted,
				"A new resource, "+bareMark(resourceName)+", was created, with marginalia: "+
					curlyQuote(marginalia)+".",
				"unchanged without a demand",
			)
			requireNoDemandPrefix(t, h)
		}
	}
}

// ── Spread Propaganda ────────────────────────────────────────────────────────

func TestDemandLog_SpreadPropaganda_Artifact(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepared(t, h)
	standIdx := (prepIdx + 1) % 3
	roll := h.resolveAndCast(plan.ID)
	h.forceRoll(roll.ID, "make", 0)
	h.requireAutoApplied(plan.ID, "make", "create_artifact")
	demanderWins(h, plan.ID, standIdx)
	code, body := h.post(standIdx, srPath(plan.ID, "create-artifact"), map[string]any{
		"narration": "Guilds close their doors.", "name": "The Bread Riots", "marginalia": []string{"Born in a queue"},
	})
	require.Equalf(t, http.StatusOK, code, "create-artifact: %v", body)
	by := demandedBy(h, standIdx, prepIdx)
	requireLogContaining(t, h, by+" authored a new artifact, **The Bread Riots**, embodying the societal shift")
	// What the winner types is the preparer's character's words at the demander's demand:
	// a system line, the narration in curly quotes exactly as typed, never a post
	// under the winner's byline.
	requireLogLine(t, h, by+" described the changes society undergoes: "+curlyQuote("Guilds close their doors."))
	for _, b := range allLogBodies(t, h) {
		assert.NotContains(t, b, "The changes society undergoes:", "no player post carries the winner's words")
	}
	posts, err := h.q.ListGamePosts(t.Context(), h.tg.Game.ID)
	require.NoError(t, err)
	for _, p := range posts {
		if strings.Contains(p.Body, "described the changes society undergoes") {
			require.NotNil(t, p.SystemCode, "it is a system line")
			assert.Equal(t, model.SeverityDefault, p.Severity)
		}
	}
}

// A mar: the winner breaks the preparer's own asset and gives a peer away.
func TestDemandLog_SpreadPropaganda_BreakSelfAndGivePeer(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepareToMar(t, h)
	standIdx := (prepIdx + 1) % 3
	demanderWins(h, plan.ID, standIdx)
	spStripRetinue(t, h, prepIdx)
	own := h.seedPeer(prepIdx, "Old Tam")
	marg, _ := seedTwoNotes(t, h, own)
	require.GreaterOrEqual(t, spMarBudget(t, h, plan.ID), 2, "the mar owes two picks")
	h.makeChoiceAs(standIdx, plan.ID, "mar", []string{spOptBreakSelf, spOptGivePeer})
	by := demandedBy(h, standIdx, prepIdx)

	code, body := h.post(standIdx, spPath(plan.ID, "break-self"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "break-self: %v", body)
	requireLogContaining(t, h, by+" broke their own **Old Tam** amid the backlash.")

	code, body = h.post(standIdx, spPath(plan.ID, "give-peer"),
		map[string]any{"peer_asset_id": own, "to_player_id": h.tg.Players[standIdx].ID})
	require.Equalf(t, http.StatusOK, code, "give-peer: %v", body)
	requireLogContaining(t, h, by+" lost the peer **Old Tam** to "+h.mark(standIdx)+".")
}

func TestDemandLog_SpreadPropaganda_WithoutADemandIsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx := spPrepared(t, h)
	roll := h.resolveAndCast(plan.ID)
	h.forceRoll(roll.ID, "make", 0)
	h.requireAutoApplied(plan.ID, "make", "create_artifact")
	code, body := h.post(prepIdx, srPath(plan.ID, "create-artifact"), map[string]any{
		"narration": "Guilds close their doors.", "name": "The Bread Riots", "marginalia": []string{"Born in a queue"},
	})
	require.Equalf(t, http.StatusOK, code, "create-artifact: %v", body)
	requireLogContaining(
		t,
		h,
		h.mark(prepIdx)+" authored a new artifact, **The Bread Riots**, embodying the societal shift",
	)
	requireNoDemandPrefix(t, h)
}

// ── Clandestinely Liaise ─────────────────────────────────────────────────────

// secretEventAuthors returns the author_id each secret.written post carries, in order.
func secretEventAuthors(t *testing.T, h *planLifecycle) []int64 {
	t.Helper()
	posts, err := h.q.ListGamePosts(t.Context(), h.tg.Game.ID)
	require.NoError(t, err)
	var out []int64
	for _, p := range posts {
		if p.SystemCode == nil || *p.SystemCode != "secret.written" {
			continue
		}
		var data map[string]any
		require.NoError(t, json.Unmarshal(p.SystemData, &data))
		out = append(out, int64(data["author_id"].(float64)))
	}
	return out
}

// requireNoSecretText fails when any log body or any system post's data carries text.
func requireNoSecretText(t *testing.T, h *planLifecycle, text string) {
	t.Helper()
	posts, err := h.q.ListGamePosts(t.Context(), h.tg.Game.ID)
	require.NoError(t, err)
	for _, p := range posts {
		assert.NotContains(t, p.Body, text, "secret text never reaches the log")
		assert.NotContains(t, string(p.SystemData), text, "nor a post's data")
	}
}

// Every step of a demanded liaison reads behind the prefix for the preparer's
// seat; the partner's own seat is their own role and reads plain. The
// secret.written event's author_id is the typist, who is the stand-in: that is the
// stored author, no reader of the event needs the seat, and a payload change would
// be a deploy hazard.
func TestDemandLog_Liaise_StandInWalk(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const standIdx, partnerIdx = 2, 1
	m := clPrepareAndResolve(t, h)
	demanderWins(h, m.plan.ID, standIdx)
	by := demandedBy(h, standIdx, 0)

	clAdvanceAs(t, h, m.plan.ID, standIdx)
	requireLogLine(t, h, by+" moved the liaison on to Secrets We Keep.")

	const secretText = "the ledger went to the river"
	code, body := h.post(standIdx, clPath(m.plan.ID, "keep-secret"),
		map[string]any{"asset_id": clMC(t, h, 0), "text": secretText})
	require.Equalf(t, http.StatusOK, code, "stand-in keeps a secret: %v", body)
	requireLogLine(t, h, by+" wrote a secret on "+mcMark(t, h, 0))
	clKeepSecretWith(t, h, m.plan.ID, partnerIdx, new("my own meeting"))
	requireLogLine(t, h, h.mark(partnerIdx)+" wrote a secret on "+mcMark(t, h, partnerIdx))

	assert.Equal(t,
		[]int64{h.tg.Players[standIdx].ID, h.tg.Players[partnerIdx].ID},
		secretEventAuthors(t, h), "author_id is who typed it")

	sharePath := clPath(m.plan.ID, "share-choice")
	code, body = h.post(standIdx, sharePath,
		map[string]any{"choice": "look_at_secret", "target_asset_id": m.partnerPeerID})
	require.Equalf(t, http.StatusOK, code, "stand-in looks: %v", body)
	code, body = h.post(partnerIdx, sharePath,
		map[string]any{"choice": "look_at_secret", "target_asset_id": m.preparerPeerID})
	require.Equalf(t, http.StatusOK, code, "partner looks: %v", body)
	requireLogLine(t, h, by+" looked at the secrets of **partner's confidant**.")
	requireLogLine(t, h, h.mark(partnerIdx)+" looked at the secrets of **preparer's confidant**.")

	requireNoSecretText(t, h, secretText)
	requireNoSecretText(t, h, "my own meeting")
	requireNoWinnerTitle(t, h)
}

func TestDemandLog_Liaise_WithoutADemandIsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clPrepareAndResolve(t, h)

	clAdvanceAs(t, h, m.plan.ID, 0)
	noLogWith(t, h, "moved the liaison on") // the preparer pressing it is the ordinary course: no line
	code, body := clKeepSecretWith(t, h, m.plan.ID, 0, new("mine alone"))
	require.Equalf(t, http.StatusOK, code, "the preparer keeps: %v", body)
	requireLogLine(t, h, h.mark(0)+" wrote a secret on "+mcMark(t, h, 0))
	assert.Equal(t, []int64{h.tg.Players[0].ID}, secretEventAuthors(t, h))
	requireNoDemandPrefix(t, h)
	requireNoSecretText(t, h, "mine alone")
}

// The demander who is also the partner holds two seats: the preparer's, which they
// fill at the preparer's demand-line, and their own, which they act in as
// themselves. Their own seat reads plain.
func TestDemandLog_Liaise_TheDemanderWhoIsAlsoThePartner(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	const partnerIdx = 1
	m := clAtSecretsWeKeep(t, h)
	demanderWins(h, m.plan.ID, partnerIdx)

	code, body := clStandInKeeps(t, h, m.plan.ID, partnerIdx, "for the preparer")
	require.Equalf(t, http.StatusOK, code, "the preparer's seat: %v", body)
	code, body = clKeepSecretWith(t, h, m.plan.ID, partnerIdx, new("for myself"))
	require.Equalf(t, http.StatusOK, code, "their own seat: %v", body)

	bodies := allLogBodies(t, h)
	assert.Contains(t, bodies, demandedBy(h, partnerIdx, 0)+" wrote a secret on "+mcMark(t, h, 0),
		"the preparer's seat is made at the demander's demand")
	assert.Contains(t, bodies, h.mark(partnerIdx)+" wrote a secret on "+mcMark(t, h, partnerIdx),
		"their own seat is their own, with no prefix")
	requireNoSecretText(t, h, "for the preparer")
	requireNoSecretText(t, h, "for myself")
}

// ── Spread Rumors ────────────────────────────────────────────────────────────

// A stand-in's break-target and hide-source. The tear and the hidden-source secret
// both read behind the prefix; the secret.written author is the typist; the rumor
// text, which is the secret's text, is in no log line or post data.
func TestDemandLog_SpreadRumors_BreakTargetAndHideSource(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, ownerIdx, subject := srRumorAbout(t, h, nil)
	standIdx := (prepIdx + 2) % 3
	demanderWins(h, plan.ID, standIdx)
	marg, _ := seedTwoNotes(t, h, subject)
	h.jumpToRow(*plan.RowNumber)
	h.resolve(plan.ID)
	const rumor = "The Duchess sold the northern pass."
	roll := srCast(t, h, plan.ID, rumor)
	h.forceRoll(roll.ID, makeOutcome, 1)
	h.makeChoiceAs(standIdx, plan.ID, makeOutcome, []string{"break_target", "hide_source"})
	by := demandedBy(h, standIdx, prepIdx)

	code, body := h.post(standIdx, srPath(plan.ID, "break-target"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "break-target: %v", body)
	requireLogContaining(t, h, by+" tore "+h.mark(ownerIdx)+"'s marginalia ", "on **the Duchess**")

	coverStory := h.seedPeer(prepIdx, "Cover Story")
	code, body = h.post(standIdx, srPath(plan.ID, "hide-source"), map[string]any{"secret_asset_id": coverStory})
	require.Equalf(t, http.StatusOK, code, "hide-source: %v", body)
	requireLogLine(t, h, by+" wrote a secret on **Cover Story**")
	requireLogLine(t, h, by+" hid themselves as the source — no one at court knows the rumor came from them.")
	assert.Equal(t, []int64{h.tg.Players[standIdx].ID}, secretEventAuthors(t, h), "author_id is who typed it")

	// The secret's own text (not the rumor, which is public) is in no line or post data.
	stored, err := h.q.ListSecretsByAsset(t.Context(), coverStory)
	require.NoError(t, err)
	require.Len(t, stored, 1)
	requireNoSecretText(t, h, stored[0].Text)
	requireNoWinnerTitle(t, h)
}

func TestDemandLog_SpreadRumors_WithoutADemandIsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, prepIdx, ownerIdx, subject := srRumorAbout(t, h, nil)
	marg, _ := seedTwoNotes(t, h, subject)
	h.jumpToRow(*plan.RowNumber)
	h.resolve(plan.ID)
	roll := srCast(t, h, plan.ID, "The Duchess sold the northern pass.")
	h.forceRoll(roll.ID, makeOutcome, 1)
	h.makeChoice(plan.ID, makeOutcome, []string{"break_target", "hide_source"})

	code, body := h.post(prepIdx, srPath(plan.ID, "break-target"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "break-target: %v", body)
	requireLogContaining(t, h, h.mark(prepIdx)+" tore "+h.mark(ownerIdx)+"'s marginalia ")
	coverStory := h.seedPeer(prepIdx, "Cover Story")
	code, body = h.post(prepIdx, srPath(plan.ID, "hide-source"), map[string]any{"secret_asset_id": coverStory})
	require.Equalf(t, http.StatusOK, code, "hide-source: %v", body)
	requireLogLine(
		t,
		h,
		h.mark(prepIdx)+" hid themselves as the source — no one at court knows the rumor came from them.",
	)
	assert.Equal(t, []int64{h.tg.Players[prepIdx].ID}, secretEventAuthors(t, h))
	requireNoDemandPrefix(t, h)
}

// ── Exchange Courtiers ───────────────────────────────────────────────────────

// The target's messy break is the target acting in their own role, so a demand in
// force on the plan does not reach it.
func TestDemandLog_ExchangeCourtiers_AMessyBreakIsTheTargetsOwnRole(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	plan, _, marg := ecMessyBreak(t, h, 2)
	demanderWins(h, plan.ID, 2)

	code, body := h.post(1, planPath(plan.ID, "messy-break"), map[string]any{"marginalia_id": marg})
	require.Equalf(t, http.StatusOK, code, "messy-break: %v", body)

	requireLogContaining(t, h, h.mark(1), "broke", h.mark(0), "**Silver Courtier**")
	requireNoDemandPrefix(t, h)
}

// ── Make Introductions ───────────────────────────────────────────────────────

// An arriving peer is made by the preparer's character at the demander's demand.
func TestDemandLog_MakeIntroductions_Arrival(t *testing.T) {
	for _, withDemand := range []bool{true, false} {
		h := newPlanLifecycle(t, 3)
		prepIdx := h.focusPlayerIdx()
		demanderIdx := (prepIdx + 1) % 3
		notes := "introductions"
		plan := h.prepare(
			PreparePlanRequest{PlanType: model.PlanMakeIntroductions, PeerCount: 1, PreparationNotes: &notes},
		)
		h.jumpToRow(*plan.RowNumber)
		require.Nil(t, h.resolve(plan.ID))
		if withDemand {
			demanderWins(h, plan.ID, demanderIdx)
		}
		code, body := h.post(prepIdx, planPath(plan.ID, "create-peer"), map[string]any{"name": "Lord Pell"})
		require.Equalf(t, http.StatusCreated, code, "create-peer: %v", body)
		drafts := miDraftsOf(t, h, plan.ID)
		code, body = h.post(prepIdx, planPath(plan.ID, "finalize-peers"), nil)
		require.Equalf(t, http.StatusCreated, code, "finalize: %v", body)
		h.forceRoll(int64(body["roll"].(map[string]any)["id"].(float64)), "make", 0)
		actor := prepIdx
		if withDemand {
			actor = demanderIdx
		}
		h.requireAutoAppliedAs(actor, plan.ID, "make", "peers_arrive")
		code, body = h.post(actor, planPath(plan.ID, "introductions-arrival"),
			map[string]any{"draft_id": drafts[0].ID, "name": drafts[0].Name, "marginalia": "owes a favour"})
		require.Equalf(t, http.StatusCreated, code, "arrival: %v", body)

		want := h.mark(prepIdx) + " created the peer **Lord Pell**"
		if withDemand {
			want = demandedBy(h, demanderIdx, prepIdx) + " created the peer **Lord Pell**"
		}
		requireLogContaining(t, h, want)
		if !withDemand {
			requireNoDemandPrefix(t, h)
		}
	}
}

// ── Spread Rumors: the gloat ─────────────────────────────────────────────────

// Revealing yourself as the source is the demander's ruin lever, so a stand-in's
// choice of it reads behind the prefix. The sentence's second mention is plain.
func TestDemandLog_SpreadRumors_Gloat(t *testing.T) {
	for _, withDemand := range []bool{true, false} {
		h := newPlanLifecycle(t, 3)
		plan, prepIdx, _, _ := srRumorAbout(t, h, nil)
		standIdx := (prepIdx + 2) % 3
		chooser := prepIdx
		if withDemand {
			demanderWins(h, plan.ID, standIdx)
			chooser = standIdx
		}
		h.jumpToRow(*plan.RowNumber)
		h.resolve(plan.ID)
		roll := srCast(t, h, plan.ID, "The Duchess sold the northern pass.")
		h.forceRoll(roll.ID, makeOutcome, 1)
		h.makeChoiceAs(chooser, plan.ID, makeOutcome, []string{"reveal_source"})

		who := h.mark(prepIdx)
		if withDemand {
			who = demandedBy(h, standIdx, prepIdx)
		}
		want := who + " basks in the glory of the rumor about **the Duchess** — it is on every tongue at court, and " +
			h.mark(prepIdx) + " makes very sure everyone knows whose handiwork it is."
		requireLogLine(t, h, want)
		if !withDemand {
			requireNoDemandPrefix(t, h)
		}
	}
}

// ── Liaise: a gift taken in the preparer's seat ──────────────────────────────

// clGiftTake drives a take_gift in both seats and returns the log. The preparer's
// seat is filled by whoever the caller names; the partner takes the preparer's trinket.
func clGiftTake(t *testing.T, h *planLifecycle, planID int64, preparerSeatIdx int) {
	t.Helper()
	ctx := t.Context()
	partnerGift, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[1].ID,
		CreatorID: h.tg.Players[1].ID, AssetType: model.AssetArtifact, Name: "partner's locket",
	})
	require.NoError(t, err)
	preparerGift, err := h.q.CreateAsset(ctx, dbgen.CreateAssetParams{
		GameID: h.tg.Game.ID, OwnerID: h.tg.Players[0].ID,
		CreatorID: h.tg.Players[0].ID, AssetType: model.AssetArtifact, Name: "preparer's trinket",
	})
	require.NoError(t, err)
	sharePath := clPath(planID, "share-choice")
	code, body := h.post(1, sharePath, map[string]any{"choice": "take_gift", "target_asset_id": preparerGift.ID})
	require.Equalf(t, http.StatusOK, code, "partner take_gift: %v", body)
	code, body = h.post(
		preparerSeatIdx,
		sharePath,
		map[string]any{"choice": "take_gift", "target_asset_id": partnerGift.ID},
	)
	require.Equalf(t, http.StatusOK, code, "preparer's seat take_gift: %v", body)
}

// The perform-steps winner takes the gift in the preparer's seat; the gift goes to
// the keep-assets winner. When that is the same player the line says so once; when it
// is another player the line names them, since "their" would be ambiguous.
func TestDemandLog_Liaise_TakeGiftAsStandIn(t *testing.T) {
	cases := []struct {
		name       string
		keepAssets int
		wantTail   func(h *planLifecycle) string
	}{
		{
			"the stand-in also keeps the assets",
			2,
			func(h *planLifecycle) string { return "; it went to " + h.mark(2) + "." },
		},
		{"another player keeps the assets", 1, func(h *planLifecycle) string {
			return "; it went to " + h.mark(1) + " under " + h.mark(1) + "'s demand."
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 3)
			m := clDriveToThingsWeShare(t, h)
			h.seedMadeDemand(2, m.plan.ID, gamepkg.DemandOptionWinners{
				gamepkg.DemandOptionPerformSteps: h.tg.Players[2].ID,
				gamepkg.DemandOptionKeepAssets:   h.tg.Players[c.keepAssets].ID,
			})
			clGiftTake(t, h, m.plan.ID, 2)
			requireLogLine(t, h, demandedBy(h, 2, 0)+" took **partner's locket** as a gift"+c.wantTail(h))
			noLogWith(t, h, "under their demand")
		})
	}
}

// Only a keep-assets winner: today's line, untouched.
func TestDemandLog_Liaise_TakeGiftOnlyKeepAssetsIsUnchanged(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	m := clDriveToThingsWeShare(t, h)
	h.seedMadeDemand(2, m.plan.ID, gamepkg.DemandOptionWinners{
		gamepkg.DemandOptionKeepAssets: h.tg.Players[2].ID,
	})
	clGiftTake(t, h, m.plan.ID, 0)
	requireLogLine(t, h, h.mark(0)+"'s liaison yielded **partner's locket** as a gift — seized by "+
		h.mark(2)+" under their demand.")
	requireNoDemandPrefix(t, h)
}

// ── Make Introductions: a broken journey ─────────────────────────────────────

// The journey's tear is the preparer's character's when a stand-in brought the peer
// in: torn_by is the preparer, the line and the arrival both read behind the prefix
// (the "created" line is already worded that way), and the tear is not news to the
// stand-in who chose it.
func TestDemandLog_MakeIntroductions_BrokenJourneyIsThePreparers(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	planID, prepIdx, drafts := miToMar(t, h, 1)
	standIdx := (prepIdx + 1) % 3
	demanderWins(h, planID, standIdx)

	code, body := h.post(standIdx, planPath(planID, "introductions-mar"), map[string]any{
		"draft_id": drafts[0].ID, "outcome": "broken_journey",
		"text": "a weary traveller", "journey_text": "limped in, half-starved",
	})
	require.Equalf(t, http.StatusOK, code, "the winner brings the peer in broken: %v", body)

	peer := miAssetNamed(t, h, drafts[0].Name)
	require.NotNil(t, peer)
	margs, err := h.q.ListMarginaliaByAsset(t.Context(), peer.ID)
	require.NoError(t, err)
	var torn int
	for _, m := range margs {
		if m.IsTorn {
			torn++
			require.NotNil(t, m.TornByID)
			assert.Equal(t, h.tg.Players[prepIdx].ID, *m.TornByID, "the preparer's character tore it")
		}
	}
	require.Equal(t, 1, torn)
	requireLogContaining(t, h, demandedBy(h, standIdx, prepIdx)+" created the peer")
	requireLogLine(t, h, "**"+drafts[0].Name+"** survived an arduous journey — arrived broken, marked by "+
		curlyQuote("limped in, half-starved")+".")
}

// ── Host Festivity ───────────────────────────────────────────────────────────

// A stand-in's host steps read "At bob's demand, alice …" and pin their exact text.
func TestDemandLog_HostFestivity_Steps(t *testing.T) {
	h := newPlanLifecycle(t, 4)
	plan, hostIdx := hfPrepareToSocializing(t, h)
	demanderIdx := (hostIdx + 1) % 4
	insisterIdx := (hostIdx + 2) % 4
	_, hostMargs := hfSeedMCMarginalia(t, h, hostIdx, 2)
	hfGuestRoll(t, h, plan.ID, insisterIdx, "make", "spread_rumor", map[string]any{"rumor_text": "a whisper"})
	code, body := h.post(insisterIdx, hfPath(plan.ID, "insist-host-mar"), nil)
	require.Equalf(t, http.StatusOK, code, "insist: %v", body)
	demanderWins(h, plan.ID, demanderIdx)
	by := demandedBy(h, demanderIdx, hostIdx)

	code, body = h.post(demanderIdx, hfPath(plan.ID, "host-choice"),
		map[string]any{"choice": "spread_rumor", "rumor_text": "The harvest was never blessed."})
	require.Equalf(t, http.StatusOK, code, "host-choice: %v", body)
	requireLogLine(t, h, by+" spread a new rumor at the event: "+curlyQuote("The harvest was never blessed."))

	code, body = h.post(demanderIdx, hfPath(plan.ID, "resolve-host-mar"), map[string]any{
		"insister_id": h.tg.Players[insisterIdx].ID, "mar_option": "break_self", "marginalia_id": hostMargs[0],
	})
	require.Equalf(t, http.StatusOK, code, "resolve-host-mar: %v", body)
	requireLogLine(t, h, by+" chose to break themselves in answer to "+h.mark(insisterIdx)+"'s insistence.")
	requireLogLine(t, h, by+" broke themselves — word of their gaffe gets around. The torn marginalia read "+
		curlyQuote("note")+". "+h.mark(hostIdx)+", how has the asset changed?")
	requireNoWinnerTitle(t, h)
}
