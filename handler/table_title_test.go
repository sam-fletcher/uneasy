package handler

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/stretchr/testify/require"

	dbgen "uneasy/db/gen"
	"uneasy/model"
)

// The title's choice is a function of the row state the gates decided and the
// snapshot they read, so it is tested the way the gates are: by building both.
// No database.

// rowStateKinds reads every RowStateKind constant out of model's source, so that
// a kind added later is checked without anyone adding it to a list here. It sees
// `X RowStateKind = "x"` and `X = RowStateKind("x")`; any other way of declaring
// one is left to the exhaustive linter, which titleStepFor's switch answers to.
func rowStateKinds(t *testing.T) []model.RowStateKind {
	t.Helper()
	files, err := filepath.Glob("../model/*.go")
	require.NoError(t, err)

	var kinds []model.RowStateKind
	add := func(e ast.Expr) {
		lit, ok := e.(*ast.BasicLit)
		require.True(t, ok, "a RowStateKind that is not a string literal")
		s, err := strconv.Unquote(lit.Value)
		require.NoError(t, err)
		kinds = append(kinds, model.RowStateKind(s))
	}
	isKind := func(e ast.Expr) bool {
		id, ok := e.(*ast.Ident)
		return ok && id.Name == "RowStateKind"
	}
	for _, f := range files {
		file, err := parser.ParseFile(token.NewFileSet(), f, nil, 0)
		require.NoError(t, err)
		ast.Inspect(file, func(n ast.Node) bool {
			spec, ok := n.(*ast.ValueSpec)
			if !ok {
				return true
			}
			for _, v := range spec.Values {
				if call, ok := v.(*ast.CallExpr); ok && isKind(call.Fun) {
					add(call.Args[0])
				} else if isKind(spec.Type) {
					add(v)
				}
			}
			return true
		})
	}
	// A parse that found nothing would pass everything below.
	require.Contains(t, kinds, model.RowStateSceneSetting)
	require.Contains(t, kinds, model.RowStatePlanResolving)
	return kinds
}

// titleReads is the row state's reads as far as a title looks at them.
func titleReads(plans []dbgen.Plan, openRoll *dbgen.DiceRoll) rowStateReads {
	return rowStateReads{Plans: plans, OpenRoll: openRoll}
}

// The owner's table (2026-12-25), by the kinds that are not inside a plan's
// resolution: every other kind is a plan's. A kind nobody has given a step falls
// here, so that no title drops to a bare "Row 6" for want of one.
func TestTitleStep_EveryRowStateKind(t *testing.T) {
	outsideAPlan := []struct {
		kind model.RowStateKind
		step model.TitleStep
	}{
		{model.RowStatePhaseNotMainEvent, ""},
		{model.RowStateAwaitBattleCost, model.TitleStepWar},
		{model.RowStateAwaitSurrenderClaim, model.TitleStepWar},
		{model.RowStateAwaitLateArrival, model.TitleStepArrival},
		{model.RowStateSceneSetting, model.TitleStepScene},
		{model.RowStateSceneActive, model.TitleStepScene},
		{model.RowStatePostSceneAction, model.TitleStepPrepare},
		{model.RowStateAwaitDelayReveal, model.TitleStepPrepare},
		{model.RowStateAwaitMainCharacterChoice, model.TitleStepMainCharacter},
		{model.RowStateAwaitEndgameVote, model.TitleStepEndingVote},
		{model.RowStateFinaleRowComplete, model.TitleStepRowOver},
	}
	for _, kind := range rowStateKinds(t) {
		want := model.TitleStepPlan
		for _, o := range outsideAPlan {
			if o.kind == kind {
				want = o.step
			}
		}
		require.Equal(t, want, titleStepFor(kind), string(kind))
	}
}

func titlePlanFixture(id int64, t model.PlanType, status model.PlanStatus) dbgen.Plan {
	return dbgen.Plan{ID: id, PlanType: t, Status: status}
}

// pausedFestivity is a resolving Host Festivity paused for the duel duelID.
func pausedFestivity(duelID int64) dbgen.Plan {
	p := titlePlanFixture(1, model.PlanHostFestivity, model.PlanResolving)
	p.ResolutionData = new(`{"festivity":{"pending_duel_plan_id":` + strconv.FormatInt(duelID, 10) + `}}`)
	return p
}

// The plan the title names, and the one around it.
func TestSetRowTitle(t *testing.T) {
	const duelID int64 = 2
	duel := titlePlanFixture(duelID, model.PlanProposeDuel, model.PlanResolving)
	seek := titlePlanFixture(3, model.PlanSeekAnswers, model.PlanResolving)
	war := titlePlanFixture(4, model.PlanMakeWar, model.PlanPending)
	finishedFestivity := pausedFestivity(duelID)
	finishedFestivity.Status = model.PlanResolved
	roll := func(planID *int64) *dbgen.DiceRoll { return &dbgen.DiceRoll{ID: 9, PlanID: planID} }

	tests := []struct {
		name      string
		rs        model.RowState
		reads     rowStateReads
		wantStep  model.TitleStep
		wantPlan  model.PlanType // "" for none
		wantOuter model.PlanType // "" for none
	}{
		{
			name:     "the plan the row state names",
			rs:       model.RowState{Kind: model.RowStatePlanResolving, PlanID: &seek.ID},
			reads:    titleReads([]dbgen.Plan{duel, seek}, nil),
			wantStep: model.TitleStepPlan, wantPlan: model.PlanSeekAnswers,
		},
		{
			name:     "a duel accepted at a festivity names both",
			rs:       model.RowState{Kind: model.RowStateAwaitDuelBout, PlanID: &duel.ID},
			reads:    titleReads([]dbgen.Plan{pausedFestivity(duelID), duel}, nil),
			wantStep: model.TitleStepPlan, wantPlan: model.PlanProposeDuel, wantOuter: model.PlanHostFestivity,
		},
		{
			name: "a duel prepared the ordinary way, beside a festivity paused for another",
			rs:   model.RowState{Kind: model.RowStateAwaitDuelBout, PlanID: &duel.ID},
			reads: titleReads([]dbgen.Plan{
				pausedFestivity(duelID + 100),
				titlePlanFixture(duelID+100, model.PlanProposeDuel, model.PlanResolving),
				duel,
			}, nil),
			wantStep: model.TitleStepPlan, wantPlan: model.PlanProposeDuel,
		},
		{
			name:     "a festivity that has ended is around nothing",
			rs:       model.RowState{Kind: model.RowStateAwaitDuelBout, PlanID: &duel.ID},
			reads:    titleReads([]dbgen.Plan{finishedFestivity, duel}, nil),
			wantStep: model.TitleStepPlan, wantPlan: model.PlanProposeDuel,
		},
		{
			name:     "a dice roll names its plan",
			rs:       model.RowState{Kind: model.RowStateAwaitDiceRoll},
			reads:    titleReads([]dbgen.Plan{seek, war}, roll(&seek.ID)),
			wantStep: model.TitleStepPlan, wantPlan: model.PlanSeekAnswers,
		},
		{
			name:  "a dice roll with no plan, which nothing makes, names no step",
			rs:    model.RowState{Kind: model.RowStateAwaitDiceRoll},
			reads: titleReads([]dbgen.Plan{seek}, roll(nil)),
		},
		{
			name:     "a delay reveal is the step after the scene, not its plan",
			rs:       model.RowState{Kind: model.RowStateAwaitDelayReveal, PlanID: &war.ID},
			reads:    titleReads([]dbgen.Plan{war}, nil),
			wantStep: model.TitleStepPrepare,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			rs := tc.rs
			setRowTitle(t.Context(), &rs, &tc.reads)
			require.Equal(t, tc.wantStep, rs.TitleStep)
			requirePlanTypeIs(t, tc.wantPlan, rs.TitlePlanType)
			requirePlanTypeIs(t, tc.wantOuter, rs.TitleOuterPlanType)
		})
	}
}

// TestSetRowTitle_APlanStepWithNoPlanIsLogged: the bare row is a fault there, so
// it must not pass in silence.
func TestSetRowTitle_APlanStepWithNoPlanIsLogged(t *testing.T) {
	buf := captureLog(t)
	missing := int64(7)
	rs := model.RowState{Kind: model.RowStatePlanResolving, PlanID: &missing}

	setRowTitle(t.Context(), &rs, &rowStateReads{})

	require.Empty(t, rs.TitleStep)
	require.Contains(t, buf.String(), "level=ERROR")
	require.Contains(t, buf.String(), "no plan for a plan's step")
}

func requirePlanTypeIs(t *testing.T, want model.PlanType, got *model.PlanType) {
	t.Helper()
	if want == "" {
		require.Nil(t, got)
		return
	}
	require.NotNil(t, got)
	require.Equal(t, want, *got)
}
