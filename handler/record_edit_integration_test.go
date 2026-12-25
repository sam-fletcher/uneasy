//go:build integration

// handler/record_edit_integration_test.go — who may edit a law, a rumor or a truth,
// and until when (RULINGS, Turns, scenes and the record; migration 090): only whoever
// typed it, until the next row begins. Also what must never happen on the way: a
// refused save that changes anything, and anything that names who typed an entry.

package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/model"
)

// ── fixtures ─────────────────────────────────────────────────────────────────

// recordPlan is a plan on the game's current row for an entry to come from.
func recordPlan(h *planLifecycle, seat int, planType model.PlanType) dbgen.Plan {
	h.t.Helper()
	game, err := h.q.GetGameByID(context.Background(), h.tg.Game.ID)
	require.NoError(h.t, err)
	return createPlanOnRow(h.t, h.q, &game, &h.tg.Players[seat], planType,
		model.CategoryEsteem, max(game.CurrentRow, 1))
}

// decreeLaw is a law from a plan on the current row, its two parts typed by the two
// seats. A negative seat is nobody.
func decreeLaw(h *planLifecycle, textSeat, addendumSeat int) dbgen.Law {
	h.t.Helper()
	plan := recordPlan(h, 0, model.PlanProposeDecree)
	addendum := "and salt is exempt"
	p := func(seat int) *int64 {
		if seat < 0 {
			return nil
		}
		return &h.tg.Players[seat].ID
	}
	law, err := h.q.CreateLaw(context.Background(), dbgen.CreateLawParams{
		GameID: h.tg.Game.ID, Text: "No wine before noon.", Addendum: &addendum, OriginPlanID: &plan.ID,
		TextAuthorID: p(textSeat), AddendumAuthorID: p(addendumSeat),
	})
	require.NoError(h.t, err)
	return law
}

// hiddenRumor is a rumor whose source the record doesn't say, typed by seat.
func hiddenRumor(h *planLifecycle, seat int) dbgen.Rumor {
	h.t.Helper()
	plan := recordPlan(h, seat, model.PlanSpreadRumors)
	rumor, err := h.q.CreateRumor(context.Background(), dbgen.CreateRumorParams{
		GameID: h.tg.Game.ID, Text: "Someone sells the crown jewels.", OriginPlanID: &plan.ID,
		AuthorID: &h.tg.Players[seat].ID,
	})
	require.NoError(h.t, err)
	return rumor
}

func seatTruth(h *planLifecycle, seat int, words string) dbgen.Truth {
	h.t.Helper()
	plan := recordPlan(h, 0, model.PlanSeekAnswers)
	truth, err := h.q.CreateTruth(context.Background(), dbgen.CreateTruthParams{
		GameID: h.tg.Game.ID, OriginPlanID: plan.ID, Text: words, AuthorID: &h.tg.Players[seat].ID,
	})
	require.NoError(h.t, err)
	return truth
}

func patchEntry(h *planLifecycle, seat int, kind string, id int64, body string) (int, map[string]any) {
	h.t.Helper()
	return h.send(seat, http.MethodPatch, fmt.Sprintf("/api/%s/%d", kind, id), "", body)
}

// recordState is everything an edit can change: the entries' words and revs, the
// markers and the log.
func recordState(h *planLifecycle) string {
	h.t.Helper()
	var out string
	require.NoError(h.t, h.pool.QueryRow(context.Background(), `
		SELECT concat_ws(' | ',
		  (SELECT string_agg(concat_ws('/', text, addendum, rev), ',' ORDER BY id) FROM laws WHERE game_id = $1),
		  (SELECT string_agg(concat_ws('/', text, rev), ',' ORDER BY id) FROM rumors WHERE game_id = $1),
		  (SELECT string_agg(concat_ws('/', text, rev), ',' ORDER BY id) FROM truths WHERE game_id = $1),
		  (SELECT string_agg(concat_ws('/', s.player_id, s.laws_seen_rev, s.rumors_seen_rev), ',' ORDER BY s.player_id)
		     FROM player_laws_rumors_seen s JOIN players p ON p.id = s.player_id WHERE p.game_id = $1),
		  (SELECT count(*) FROM scene_posts WHERE game_id = $1))`, h.tg.Game.ID).Scan(&out))
	return out
}

func lawNow(h *planLifecycle, id int64) dbgen.Law {
	h.t.Helper()
	law, err := h.q.GetLawByID(context.Background(), id)
	require.NoError(h.t, err)
	return law
}

// refusedWithNothingDone checks a refusal: its answer, and that nothing moved, was
// logged or was announced.
func refusedWithNothingDone(
	h *planLifecycle, seat int, kind string, id int64, body string, status int, words string,
) {
	h.t.Helper()
	before := recordState(h)
	frames := captureFrames(h.t, h.manager, h.tg.Game.ID, h.tg.Players[0])
	mark := len(eventTypes(h.t, frames()))
	code, got := patchEntry(h, seat, kind, id, body)
	assert.Equalf(h.t, status, code, "seat %d %s %s: %v", seat, kind, body, got)
	assert.Equalf(h.t, words, got["error"], "seat %d %s %s", seat, kind, body)
	assert.Equalf(h.t, before, recordState(h), "seat %d %s %s: a refused save changed something", seat, kind, body)
	assert.Emptyf(
		h.t,
		eventTypes(h.t, frames())[mark:],
		"seat %d %s %s: a refused save was announced",
		seat,
		kind,
		body,
	)
}

const (
	notYourLaw      = "Only whoever wrote this law can change it."
	onlyYourRider   = "You can edit only this law's addendum. Reload the page to see its latest text."
	onlyYourText    = "You can edit only this law's text. Reload the page to see its latest addendum."
	lawRowPast      = "A new row has started, so this law can no longer be changed."
	rumorRowPast    = "A new row has started, so this rumor can no longer be changed."
	truthRowPast    = "A new row has started, so this truth can no longer be changed."
	noBlankAddendum = "A decree's addendum can't be left blank."
)

// ── a law's two typers ───────────────────────────────────────────────────────

func TestRecordEdit_ALawsTwoTypersEachChangeOnlyTheirOwnPart(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	law := decreeLaw(h, 0, 1)

	// The other part sent as it stands, as an old tab does, is left alone.
	code, body := patchEntry(h, 0, "laws", law.ID,
		`{"text":"No wine before dusk.","addendum":"and salt is exempt"}`)
	require.Equalf(t, http.StatusOK, code, "the text's typer: %v", body)
	code, body = patchEntry(h, 1, "laws", law.ID,
		`{"text":"No wine before dusk.","addendum":"but salt is taxed"}`)
	require.Equalf(t, http.StatusOK, code, "the addendum's typer: %v", body)
	got := lawNow(h, law.ID)
	assert.Equal(t, "No wine before dusk.", got.Text)
	assert.Equal(t, "but salt is taxed", *got.Addendum)

	// A part left out, or null, is not sent.
	code, body = patchEntry(h, 1, "laws", law.ID, `{"addendum":"but salt is free"}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	code, body = patchEntry(h, 0, "laws", law.ID, `{"text":"No wine at all.","addendum":null}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	got = lawNow(h, law.ID)
	assert.Equal(t, "No wine at all.", got.Text)
	assert.Equal(t, "but salt is free", *got.Addendum)

	// Another's part, said differently: the whole save, their own part with it.
	refusedWithNothingDone(h, 1, "laws", law.ID, `{"text":"Stale words.","addendum":"mine"}`,
		http.StatusForbidden, onlyYourRider)
	refusedWithNothingDone(h, 0, "laws", law.ID, `{"text":"Mine.","addendum":"stale rider"}`,
		http.StatusForbidden, onlyYourText)
	refusedWithNothingDone(h, 0, "laws", law.ID, `{"text":"Mine.","addendum":""}`,
		http.StatusForbidden, onlyYourText)
	// Nothing they may write was sent.
	refusedWithNothingDone(h, 1, "laws", law.ID, `{"text":"No wine at all."}`, http.StatusForbidden, onlyYourRider)
	refusedWithNothingDone(h, 0, "laws", law.ID, `{"addendum":"but salt is free"}`, http.StatusForbidden, onlyYourText)
	refusedWithNothingDone(h, 2, "laws", law.ID, `{"text":"No wine at all."}`, http.StatusForbidden, notYourLaw)
	// A decree keeps its addendum.
	refusedWithNothingDone(h, 1, "laws", law.ID, `{"addendum":"  "}`, http.StatusBadRequest, noBlankAddendum)

	lines := logBodiesInOrder(t, h)
	require.NotEmpty(t, lines)
	assert.Contains(t, lines[len(lines)-1], "No wine at all. but salt is free",
		"the line quotes the addendum: it may be all that changed")
}

// After a mar the council may have amended the text, so nobody edits it; its
// preparer gets no more than anyone else.
func TestRecordEdit_NobodyEditsAMarredDecreesText(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	law := decreeLaw(h, -1, 1)
	refusedWithNothingDone(h, 0, "laws", law.ID, `{"text":"Mine after all."}`, http.StatusForbidden, notYourLaw)
	refusedWithNothingDone(h, 1, "laws", law.ID, `{"text":"Mine after all."}`, http.StatusForbidden, onlyYourRider)
	code, body := patchEntry(h, 1, "laws", law.ID, `{"addendum":"but not on feast days"}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)
}

// A Prologue law's one typer has both parts, and never needed an addendum.
func TestRecordEdit_APrologueLawsAuthorHasBothParts(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	ctx := context.Background()
	require.NoError(t, addLawOrRumor(ctx, h.q, h.manager, h.tg.Game.ID, h.tg.Players[1].ID,
		gamepkg.FindPrologueChoiceByID(gamepkg.PrologueSheetLawsRumors, "selfish_law"), "No dogs."))
	laws, err := h.q.ListLaws(ctx, h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, laws, 1)

	for _, body := range []string{
		`{"text":"No hounds."}`,
		`{"text":"No hounds.","addendum":"but lapdogs"}`,
		`{"addendum":""}`,
	} {
		code, got := patchEntry(h, 1, "laws", laws[0].ID, body)
		require.Equalf(t, http.StatusOK, code, "%s: %v", body, got)
	}
	got := lawNow(h, laws[0].ID)
	assert.Equal(t, "No hounds.", got.Text)
	assert.Nil(t, got.Addendum, "cleared")
	refusedWithNothingDone(h, 0, "laws", laws[0].ID, `{"text":"Cats."}`, http.StatusForbidden, notYourLaw)
}

// The typers as the plan's own routes record them: the decree's text is the
// preparer's (nobody's on a mar), the addendum whoever placed it.
func TestRecordEdit_ADecreesRoutesRecordWhoTypedEachPart(t *testing.T) {
	typers := func(h *planLifecycle, planID int64) (text, addendum *int64) {
		pd := pdData(h.t, h, planID)
		require.NotNil(h.t, pd.LawID)
		law := lawNow(h, *pd.LawID)
		return law.TextAuthorID, law.AddendumAuthorID
	}
	enact := func(h *planLifecycle, seat int, planID int64, outcome string) {
		code, body := h.post(seat, planPath(planID, "enact-law"), pdEnactBody(outcome))
		require.Equalf(h.t, http.StatusOK, code, "enact-law: %v", body)
	}

	t.Run("make", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, preparer := pdAtEnact(t, h, makeOutcome)
		enact(h, preparer, planID, makeOutcome)
		text, addendum := typers(h, planID)
		assert.Equal(t, &h.tg.Players[preparer].ID, text)
		assert.Equal(t, &h.tg.Players[preparer].ID, addendum)
	})
	t.Run("mar", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, preparer := pdAtEnact(t, h, marOutcome)
		enact(h, preparer, planID, marOutcome)
		text, addendum := typers(h, planID)
		assert.Nil(t, text)
		assert.Equal(t, &h.tg.Players[preparer].ID, addendum)
	})
	t.Run("a stand-in places the addendum", func(t *testing.T) {
		h := newPlanLifecycle(t, 3)
		planID, preparer := pdAtAddendum(t, h, makeOutcome)
		standIn := (preparer + 1) % 3
		h.seedMadeDemand(standIn, planID, gamepkg.DemandOptionWinners{
			gamepkg.DemandOptionPerformSteps: h.tg.Players[standIn].ID,
		})
		code, body := h.post(standIn, planPath(planID, "set-addendum"), pdRider("exempting grain"))
		require.Equalf(t, http.StatusOK, code, "%v", body)
		enact(h, standIn, planID, makeOutcome)
		text, addendum := typers(h, planID)
		assert.Equal(t, &h.tg.Players[preparer].ID, text, "the preparer opened the debate")
		assert.Equal(t, &h.tg.Players[standIn].ID, addendum)
	})
}

// ── rumors and truths ────────────────────────────────────────────────────────

func TestRecordEdit_ARumorAndATruthAreTheirTypersAlone(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	rumor := hiddenRumor(h, 1)
	// The truth's plan is seat 0's; seat 2 typed the answer.
	truth := seatTruth(h, 2, "The hold is empty.")

	for _, seat := range []int{0, 2} {
		refusedWithNothingDone(h, seat, "rumors", rumor.ID, `{"text":"Mine."}`,
			http.StatusForbidden, "Only whoever wrote this rumor can change it.")
	}
	for _, seat := range []int{0, 1} {
		refusedWithNothingDone(h, seat, "truths", truth.ID, `{"text":"Mine."}`,
			http.StatusForbidden, "Only whoever wrote this truth can change it.")
	}
	for _, kind := range []string{"rumors", "truths"} {
		id, seat := rumor.ID, 1
		if kind == "truths" {
			id, seat = truth.ID, 2
		}
		refusedWithNothingDone(h, seat, kind, id, `{"text":"  "}`, http.StatusBadRequest, "text is required")
	}
	code, body := patchEntry(h, 1, "rumors", rumor.ID, `{"text":"Someone sells them piece by piece."}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	code, body = patchEntry(h, 2, "truths", truth.ID, `{"text":" The hold is bare. "}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)

	got, err := h.q.GetTruthByID(context.Background(), truth.ID)
	require.NoError(t, err)
	assert.Equal(t, "The hold is bare.", got.Text)
	assert.Greater(t, got.Rev, truth.Rev, "an edit is new again")
	lines := logBodiesInOrder(t, h)
	assert.Equal(t, 1, linesWith(lines, playerDisplayName(context.Background(), h.q, h.tg.Players[2].ID)+
		" edited a truth to"), "%v", lines)
}

// An edited truth keeps its place on the list, and its editor's marker follows it.
func TestRecordEdit_AnEditedTruthKeepsItsPlace(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	first, second := seatTruth(h, 0, "First."), seatTruth(h, 0, "Second.")
	_, err := h.q.MarkRumorsSeen(context.Background(), dbgen.MarkRumorsSeenParams{
		PlayerID: h.tg.Players[0].ID, RequestedRev: second.Rev, GameID: h.tg.Game.ID,
	})
	require.NoError(t, err)

	code, body := patchEntry(h, 0, "truths", first.ID, `{"text":"First, again."}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)

	truths, err := h.q.ListTruths(context.Background(), h.tg.Game.ID)
	require.NoError(t, err)
	require.Len(t, truths, 2)
	assert.Equal(t, []int64{first.ID, second.ID}, []int64{truths[0].ID, truths[1].ID})
	assert.Equal(t, truths[0].Rev, rumorsMarker(t, h, 0), "their own edit isn't new to them")
}

// ── until the next row ───────────────────────────────────────────────────────

// The row an entry was written on is its plan's, or 1 with no plan, and the Prologue
// counts as row 1. The Shake-Up is past every row, from the moment the row count
// passes 13, before the phase has changed.
func TestRecordEdit_UntilTheNextRowBegins(t *testing.T) {
	type table struct {
		phase model.GamePhase
		row   int16
	}
	cases := []struct {
		name        string
		writtenAt   table
		noPlan      bool
		open, shuts []table
	}{
		{
			name: "written in the Prologue", writtenAt: table{model.PhasePrologue, 0}, noPlan: true,
			open:  []table{{model.PhasePrologue, 0}, {model.PhaseMainEvent, 1}},
			shuts: []table{{model.PhaseMainEvent, 2}},
		},
		{
			name: "written on row 3", writtenAt: table{model.PhaseMainEvent, 3},
			open:  []table{{model.PhaseMainEvent, 3}},
			shuts: []table{{model.PhaseMainEvent, 4}},
		},
		{
			name: "written on row 13", writtenAt: table{model.PhaseMainEvent, 13},
			open:  []table{{model.PhaseMainEvent, 13}},
			shuts: []table{{model.PhaseMainEvent, 14}, {model.PhaseShakeUp, 14}},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newPlanLifecycle(t, 2)
			at := func(now table) {
				h.setPhase(now.phase)
				h.jumpToRow(now.row)
			}
			at(c.writtenAt)
			me := h.tg.Players[0].ID
			var origin *int64
			if !c.noPlan {
				plan := recordPlan(h, 0, model.PlanSpreadRumors)
				origin = &plan.ID
			}
			law, err := h.q.CreateLaw(context.Background(), dbgen.CreateLawParams{
				GameID: h.tg.Game.ID, Text: "A law.", OriginPlanID: origin, TextAuthorID: &me,
			})
			require.NoError(t, err)
			rumor, err := h.q.CreateRumor(context.Background(), dbgen.CreateRumorParams{
				GameID: h.tg.Game.ID, Text: "A rumor.", OriginPlanID: origin, AuthorID: &me,
			})
			require.NoError(t, err)

			for _, now := range c.open {
				at(now)
				for kind, id := range map[string]int64{"laws": law.ID, "rumors": rumor.ID} {
					code, body := patchEntry(h, 0, kind, id, `{"text":"Still open."}`)
					require.Equalf(t, http.StatusOK, code, "%v %s: %v", now, kind, body)
				}
			}
			for _, now := range c.shuts {
				at(now)
				refusedWithNothingDone(h, 0, "laws", law.ID, `{"text":"Too late."}`, http.StatusConflict, lawRowPast)
				refusedWithNothingDone(
					h,
					0,
					"rumors",
					rumor.ID,
					`{"text":"Too late."}`,
					http.StatusConflict,
					rumorRowPast,
				)
				// Past for everyone, so nobody is told it isn't theirs.
				refusedWithNothingDone(
					h,
					1,
					"rumors",
					rumor.ID,
					`{"text":"Too late."}`,
					http.StatusConflict,
					rumorRowPast,
				)
			}
		})
	}
}

// The writes carry the rule themselves, whatever a caller checked first.
func TestRecordEdit_TheUpdateItselfCarriesTheRule(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	ctx := context.Background()
	law, rumor, truth := decreeLaw(h, 0, 0), hiddenRumor(h, 0), seatTruth(h, 0, "A truth.")
	words := "Forced."
	write := func(seat int) []error {
		me := h.tg.Players[seat].ID
		_, lawErr := h.q.UpdateLawText(ctx, dbgen.UpdateLawTextParams{ID: law.ID, Text: &words, EditorID: me})
		_, riderErr := h.q.UpdateLawText(ctx, dbgen.UpdateLawTextParams{ID: law.ID, SetAddendum: true, EditorID: me})
		_, rumorErr := h.q.UpdateRumorText(ctx, dbgen.UpdateRumorTextParams{ID: rumor.ID, Text: words, EditorID: me})
		_, truthErr := h.q.UpdateTruthText(ctx, dbgen.UpdateTruthTextParams{ID: truth.ID, Text: words, EditorID: me})
		return []error{lawErr, riderErr, rumorErr, truthErr}
	}
	for _, err := range write(1) {
		require.ErrorIs(t, err, pgx.ErrNoRows, "not the typer")
	}
	h.jumpToRow(h.tg.Game.CurrentRow + 1)
	for _, err := range write(0) {
		require.ErrorIs(t, err, pgx.ErrNoRows, "the row is past")
	}
}

// A save and the row advance at once: whichever takes the game's row first. The
// save that loses changes nothing and says why.
func TestRecordEdit_ARowAdvanceAndASaveAtOnce(t *testing.T) {
	advance := func(h *planLifecycle) func() (int, map[string]any) {
		return func() (int, map[string]any) {
			_, err := h.q.AdvanceRow(context.Background(), h.tg.Game.ID)
			assert.NoError(h.t, err)
			return http.StatusOK, nil
		}
	}
	entries := func(h *planLifecycle) map[string]struct {
		id            int64
		rowPast, hold string
	} {
		law, rumor, truth := decreeLaw(h, 0, 0), hiddenRumor(h, 0), seatTruth(h, 0, "A truth.")
		return map[string]struct {
			id            int64
			rowPast, hold string
		}{
			"laws":   {law.ID, lawRowPast, "laws"},
			"rumors": {rumor.ID, rumorRowPast, "rumors"},
			"truths": {truth.ID, truthRowPast, "truths"},
		}
	}
	for _, kind := range []string{"laws", "rumors", "truths"} {
		t.Run(kind+": the row advances first", func(t *testing.T) {
			h := newPlanLifecycle(t, 2)
			e := entries(h)[kind]
			before := recordState(h)
			got := heldWhile(t, h,
				fmt.Sprintf(`SELECT 1 FROM games WHERE id = %d FOR NO KEY UPDATE`, h.tg.Game.ID),
				func(tx pgx.Tx) {
					_, err := tx.Exec(context.Background(),
						`UPDATE games SET current_row = current_row + 1 WHERE id = $1`, h.tg.Game.ID)
					require.NoError(t, err)
				},
				func() (int, map[string]any) { return patchEntry(h, 0, kind, e.id, `{"text":"Late."}`) })
			require.Equalf(t, http.StatusConflict, got[0].code, "%v", got[0].body)
			assert.Equal(t, e.rowPast, got[0].body["error"])
			assert.Equal(t, before, recordState(h))
		})
		t.Run(kind+": the save lands first", func(t *testing.T) {
			h := newPlanLifecycle(t, 2)
			e := entries(h)[kind]
			row := h.currentRow()
			got := heldWhile(t, h,
				fmt.Sprintf(`SELECT 1 FROM %s WHERE id = %d FOR UPDATE`, e.hold, e.id),
				func(pgx.Tx) {
					assert.Equal(t, row, h.currentRow(), "the advance waits for a save that is under way")
				},
				func() (int, map[string]any) { return patchEntry(h, 0, kind, e.id, `{"text":"In time."}`) },
				advance(h))
			require.Equalf(t, http.StatusOK, got[0].code, "%v", got[0].body)
			assert.Equal(t, row+1, h.currentRow())
		})
	}
}

// The preparer's text and the signatory's addendum, saved together.
func TestRecordEdit_BothTypersOfALawSavingAtOnceKeepBoth(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	law := decreeLaw(h, 0, 1)
	save := func(seat int, body string) func() (int, map[string]any) {
		return func() (int, map[string]any) { return patchEntry(h, seat, "laws", law.ID, body) }
	}
	// Each save sends the other part as it read it.
	got := heldWhile(t, h, fmt.Sprintf(`SELECT 1 FROM laws WHERE id = %d FOR UPDATE`, law.ID), nil,
		save(0, `{"text":"New words.","addendum":"and salt is exempt"}`),
		save(1, `{"addendum":"but salt is taxed"}`))
	for i, r := range got {
		require.Equalf(t, http.StatusOK, r.code, "%d: %v", i, r.body)
	}
	now := lawNow(h, law.ID)
	assert.Equal(t, "New words.", now.Text)
	assert.Equal(t, "but salt is taxed", *now.Addendum)
}

// ── what a player is told ────────────────────────────────────────────────────

type editableIDs struct {
	Editable *recordEditable `json:"record_editable"`
}

func editableFor(h *planLifecycle, seat int, path string) recordEditable {
	h.t.Helper()
	code, body := h.get(seat, "/api/tables/"+strconv.FormatInt(h.tg.Game.ID, 10)+path)
	require.Equalf(h.t, http.StatusOK, code, "%v", body)
	raw, err := json.Marshal(body)
	require.NoError(h.t, err)
	var out editableIDs
	require.NoError(h.t, json.Unmarshal(raw, &out))
	require.NotNil(h.t, out.Editable, "record_editable on %s", path)
	return *out.Editable
}

func TestRecordEdit_EachPlayerIsToldWhatTheyMayEdit(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	law := decreeLaw(h, 0, 1)
	rumor := hiddenRumor(h, 1)
	truth := seatTruth(h, 2, "A truth.")
	none := recordEditable{LawTexts: []int64{}, LawAddenda: []int64{}, Rumors: []int64{}, Truths: []int64{}}
	want := []recordEditable{none, none, none}
	want[0].LawTexts = []int64{law.ID}
	want[1].LawAddenda, want[1].Rumors = []int64{law.ID}, []int64{rumor.ID}
	want[2].Truths = []int64{truth.ID}

	for seat := range 3 {
		assert.Equalf(t, want[seat], editableFor(h, seat, "/record/editable"), "seat %d", seat)
		assert.Equalf(t, want[seat], editableFor(h, seat, "/state"), "seat %d, in the state", seat)
	}
	h.jumpToRow(h.tg.Game.CurrentRow + 1)
	for seat := range 3 {
		assert.Equalf(t, none, editableFor(h, seat, "/record/editable"), "seat %d, a row on", seat)
	}
}

// Nothing the table is sent says who typed an entry: not a read, not an edit's
// answer or event, and not the log of a rumor whose source is hidden.
func TestRecordEdit_NothingNamesWhoTypedAnEntry(t *testing.T) {
	h := newPlanLifecycle(t, 3)
	law := decreeLaw(h, 0, 0)
	rumor := hiddenRumor(h, 1)
	truth := seatTruth(h, 2, "A truth.")
	frames := captureFrames(t, h.manager, h.tg.Game.ID, h.tg.Players[0])

	answers := []any{}
	edit := func(seat int, kind string, id int64) {
		code, body := patchEntry(h, seat, kind, id, `{"text":"Edited."}`)
		require.Equalf(t, http.StatusOK, code, "%v", body)
		answers = append(answers, body)
	}
	edit(0, "laws", law.ID)
	edit(1, "rumors", rumor.ID)
	edit(2, "truths", truth.ID)
	table := "/api/tables/" + strconv.FormatInt(h.tg.Game.ID, 10)
	for _, path := range []string{"/laws", "/rumors", "/state"} {
		code, body := h.get(0, table+path)
		require.Equalf(t, http.StatusOK, code, "%v", body)
		for _, list := range []string{"laws", "rumors", "truths"} {
			answers = append(answers, body[list])
		}
	}
	// Every entry the table was sent, in a list, an answer or an event.
	var entries []any
	for _, frame := range frames() {
		var msg struct {
			Type    string         `json:"type"`
			Payload map[string]any `json:"payload"`
		}
		require.NoError(t, json.Unmarshal([]byte(frame), &msg))
		for _, key := range []string{"law", "rumor", "truth"} {
			if entry, ok := msg.Payload[key]; ok {
				entries = append(entries, entry)
			}
		}
	}
	require.Len(t, entries, 3, "one event for each edit")
	sent := mustJSON(t, append(entries, answers...))
	for _, key := range []string{`"author_id"`, `"text_author_id"`, `"addendum_author_id"`} {
		assert.NotContains(t, sent, key)
	}
	for _, key := range []string{`text_author_id`, `addendum_author_id`} {
		assert.NotContains(t, mustJSON(t, frames()), key)
	}
	types := eventTypes(t, frames())
	for _, want := range []string{model.EventLawUpdated, model.EventRumorUpdated, model.EventTruthUpdated} {
		assert.Contains(t, types, want)
	}

	var line string
	var data []byte
	require.NoError(t, h.pool.QueryRow(context.Background(),
		`SELECT body, system_data FROM scene_posts WHERE game_id = $1 AND system_code = 'rumor.edited'`,
		h.tg.Game.ID).Scan(&line, &data))
	assert.Equal(t, "A rumor was edited to "+curlyQuote("Edited."), line)
	assert.JSONEq(t, fmt.Sprintf(`{"rumor_id":%d}`, rumor.ID), string(data))
}

// At a festivity a Make Demands stand-in types the host's rumor, and the record
// gives the host as its source. The line names nobody, the host included.
func TestRecordEdit_AStandInsEditOfTheHostsRumorNamesNobody(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	host, standIn := h.tg.Players[0].ID, h.tg.Players[1].ID
	plan := recordPlan(h, 0, model.PlanHostFestivity)
	rumor, err := h.q.CreateRumor(context.Background(), dbgen.CreateRumorParams{
		GameID: h.tg.Game.ID, Text: "The host waters the wine.", OriginPlanID: &plan.ID,
		SourcePlayerID: &host, AuthorID: &standIn,
	})
	require.NoError(t, err)
	code, body := patchEntry(h, 1, "rumors", rumor.ID, `{"text":"Edited."}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	var line string
	var data []byte
	require.NoError(t, h.pool.QueryRow(context.Background(),
		`SELECT body, system_data FROM scene_posts WHERE game_id = $1 AND system_code = 'rumor.edited'`,
		h.tg.Game.ID).Scan(&line, &data))
	assert.Equal(t, "A rumor was edited to "+curlyQuote("Edited."), line)
	assert.JSONEq(t, fmt.Sprintf(`{"rumor_id":%d}`, rumor.ID), string(data))
}

// A rumor's public source is already on the record, so the line may name them.
func TestRecordEdit_ARumorsPublicSourceIsNamed(t *testing.T) {
	h := newPlanLifecycle(t, 2)
	me := h.tg.Players[0].ID
	rumor, err := h.q.CreateRumor(context.Background(), dbgen.CreateRumorParams{
		GameID: h.tg.Game.ID, Text: "Mine.", SourcePlayerID: &me, AuthorID: &me,
	})
	require.NoError(t, err)
	code, body := patchEntry(h, 0, "rumors", rumor.ID, `{"text":"Edited."}`)
	require.Equalf(t, http.StatusOK, code, "%v", body)
	lines := logBodiesInOrder(t, h)
	assert.Equal(t, 1, linesWith(lines,
		playerDisplayName(context.Background(), h.q, me)+" edited a rumor to "+curlyQuote("Edited.")), "%v", lines)
}
