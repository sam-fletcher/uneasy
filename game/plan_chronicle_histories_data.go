package game

// plan_chronicle_histories_data.go — typed resolution_data for Chronicle Histories.

// ChronicleHistoriesResolutionData holds Chronicle Histories plan state stored
// inside the plans.resolution_data JSON column, nested under the
// "chronicle_histories" key.
type ChronicleHistoriesResolutionData struct {
	// InvokedArtifactIDs records each artifact invoked during the pre-roll
	// phase. Invocation difficulty is max(preparer knowledge rank, count).
	InvokedArtifactIDs []int64 `json:"invoked_artifact_ids,omitempty"`
	// InvokePhaseClosed flips true the moment OnResolve creates the dice
	// roll. After that, no further invocations may change difficulty. The
	// mar-choice "invoke_another" route may still append to
	// InvokedArtifactIDs for narrative tracking even when this flag is set.
	InvokePhaseClosed bool `json:"invoke_phase_closed,omitempty"`

	// MarActive flips true the first time a mar-choice is submitted. It marks
	// the plan as a mar resolution so CanComplete (which has no roll access)
	// can enforce the "all players choose one option" gate.
	MarActive bool `json:"mar_active,omitempty"`

	// MarRequiredChoices is the number of distinct players who must each submit
	// a mar choice before the plan can complete — the count of players in the
	// game at the time the mar scene began. Captured from the mar-choice route
	// (which has DB access) so CanComplete can gate without a query.
	MarRequiredChoices int16 `json:"mar_required_choices,omitempty"`

	// MakeBudget is the number of make options the preparer must choose — the
	// dice result ("choose options equal to your result"). Captured from the
	// first make-step submission (which has roll access) so CanComplete can gate
	// completion without a query, mirroring MarRequiredChoices on the mar path.
	MakeBudget int16 `json:"make_budget,omitempty"`

	// MakeChoicesDone counts make options submitted one at a time via the
	// make-step route. Server-authoritative completion (the panel shows
	// MakeBudget − done remaining); the route rejects any step beyond MakeBudget
	// so a stale client re-prompted after a refresh can't over-pick. Each step
	// applies its mechanical effect (break/invoke) inline, so there is no
	// separate post-apply break sub-flow on the make path.
	MakeChoicesDone int16 `json:"make_choices_done,omitempty"`

	// Steps records the specifics of every committed choice — which artifact a
	// break landed on, which one was invoked, the chronicler's narration — so the
	// panel can render what was actually done instead of collapsing to an option
	// count once the picker commits (Tier-1 committed state, ADR-006). Both paths
	// append here: the make path (PlayerID nil, the preparer) and the mar path
	// (PlayerID set). MakeMarChoices is deliberately left as the completion gate
	// and the <ChoicesApplied> source; this runs alongside it.
	//
	// Everything recorded is a public act — no plan secret passes through here.
	Steps []ChronicleStep `json:"steps,omitempty"`
}

// ChronicleStep is one committed Chronicle Histories choice with its specifics.
type ChronicleStep struct {
	// PlayerID is nil on the make path (the preparer chooses alone) and set on
	// the mar path, where every player submits one choice.
	PlayerID *int64 `json:"player_id,omitempty"`
	// Option is the chosen key: break_artifact, invoke_another, echo_present or
	// total_control.
	Option string `json:"option"`
	// AssetID is the artifact the choice landed on — the one broken, or the one
	// newly invoked. Nil for the narrative-only options.
	AssetID *int64 `json:"asset_id,omitempty"`
	// MarginaliaID is the note a break_artifact pick tore. Make path only: it is how a
	// repeat of a step already taken is told from a different pick (make-step's `step`).
	MarginaliaID *int64 `json:"marginalia_id,omitempty"`
	// Narration is the chronicler's optional summary of the beat. Make path only:
	// the mar-choice route takes no narration.
	Narration string `json:"narration,omitempty"`
}

// EnsureChronicleHistories returns r.ChronicleHistories, allocating a zero
// struct if it was nil.
func (r *ResolutionData) EnsureChronicleHistories() *ChronicleHistoriesResolutionData {
	if r.ChronicleHistories == nil {
		r.ChronicleHistories = &ChronicleHistoriesResolutionData{}
	}
	return r.ChronicleHistories
}
