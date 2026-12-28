package game

// plan_propose_decree_data.go — typed resolution_data for Propose Decree.

import "slices"

// ProposeDecreeResolutionData holds Propose Decree plan state stored inside
// the plans.resolution_data JSON column, nested under the "propose_decree" key.
type ProposeDecreeResolutionData struct {
	// SignatoryPlayerIDs is the council: the preparer plus every player ranked
	// above them on power (auto-seated at OnResolve, no leverage needed), plus
	// any eligible player who joined by leveraging an asset.
	SignatoryPlayerIDs []int64 `json:"signatory_player_ids,omitempty"`
	// CouncilLeverage records, for each player who JOINED the council, the one
	// asset they leveraged to do it (RULINGS, Propose Decree: exactly one). The
	// council list names it. Auto-seated members never leveraged anything and have
	// no entry; neither does a joiner whose join predates this field, so readers
	// must treat a missing entry as "joined, asset unknown". The asset is public
	// (it is marked leveraged and broadcast), so nothing here is masked.
	CouncilLeverage []CouncilLeverage `json:"council_leverage,omitempty"`
	// SignatoryID is the highest-power council member — they call the roll and
	// attach the addendum.
	SignatoryID *int64 `json:"signatory_id,omitempty"`

	// DeclinedPlayerIDs are the eligible-to-join players (ranked below the
	// preparer on power, not auto-seated) who explicitly declined to join the
	// council. Joining and declining are the two ways an eligible player records
	// a decision; the signatory cannot call the roll until every eligible player
	// has done one or the other.
	DeclinedPlayerIDs []int64 `json:"declined_player_ids,omitempty"`

	// DebateStarted flips true when the preparer finalizes the decree's text and
	// opens the council debate (the start-debate route). Until then the preparer
	// is still drafting; the signatory cannot call the roll before the debate has
	// been opened. The finalized text is stored in LawText.
	DebateStarted bool `json:"debate_started,omitempty"`
	// DebateText is the decree as the debate opened, which is as it stood at the
	// roll: a mar's amendments rewrite LawText, and a later look at the roll
	// shows the words from before it (DECISIONS "The roll's sheet"). Nothing
	// rewrites it. A debate opened before this was kept has none: its words are
	// LawText while AmendedBy is empty, and lost after that (show the plan's
	// preparation line instead). Public, like LawText, and quoted in the log when
	// the debate opens.
	DebateText string `json:"debate_text,omitempty"`

	// Outcome is the roll's result ("make"/"mar"), recorded when the preparer
	// submits make-choice ("pass the decree"). Its presence means the roll is
	// resolved and the law-writing sub-flow (amendments on a mar, then the
	// addendum) has begun — but the law is NOT yet enacted: per the rules the law
	// only goes into effect WITH its addendum, so the law row and (on a make) the
	// resource asset are created later, at set-addendum. See OutcomeApplied.
	Outcome string `json:"outcome,omitempty"`

	// Addendum is the signatory's free-text rider (required; a blank is refused).
	// AddendumConnector
	// ("and"/"but") is prepended to it in the final law. AddendumPlaced flips
	// true once the signatory has written their addendum. Placing
	// the addendum is the step that ENACTS the law (creates the law row and, on a
	// make, the resource asset) — the rules put the law into effect with its
	// addendum, so it cannot precede this step.
	Addendum          string `json:"addendum,omitempty"`
	AddendumConnector string `json:"addendum_connector,omitempty"`
	AddendumPlaced    bool   `json:"addendum_placed,omitempty"`
	// AddendumAuthorID is who typed the addendum: the signatory, or the Make
	// Demands winner signing for a preparer who is signatory. The law row, written
	// later, takes it as who may edit the addendum. Both are named in the log, so it
	// hides nothing to serve it with the plan.
	AddendumAuthorID int64 `json:"addendum_author_id,omitempty"`

	// Mar amendment chain. On a marred decree the non-preparer council members
	// amend the law body in turn, lowest power first. AmendmentOrder is that
	// ordered player list (computed at enact); AmendedBy records who has taken
	// their turn so far. The plan can't complete until every member in
	// AmendmentOrder has amended.
	AmendmentOrder []int64 `json:"amendment_order,omitempty"`
	AmendedBy      []int64 `json:"amended_by,omitempty"`

	// LawID is the law row, created when the addendum is placed (set-addendum) —
	// the enactment step. Nil until then; its presence means the law is in effect.
	LawID *int64 `json:"law_id,omitempty"`
	// LawText holds the decree's working body throughout resolution: the preparer
	// finalizes it when opening the debate (start-debate), the council rewrites it
	// in place on a mar (amend-decree), and it becomes the enacted law row's text
	// at set-addendum. The resolve panel reads it directly, so it is always the
	// latest body without a separate laws fetch.
	LawText string `json:"law_text,omitempty"`

	// ResourceAssetID records the resource asset created by a made decree. The
	// asset is created already named, in a single transaction, at enactment
	// (enact-law) — the preparer authors the name with the final law text in
	// view — so there is no placeholder and no separate naming step.
	ResourceAssetID *int64 `json:"resource_asset_id,omitempty"`
}

// CouncilLeverage is one joiner and the asset they leveraged into the council.
type CouncilLeverage struct {
	PlayerID int64 `json:"player_id"`
	AssetID  int64 `json:"asset_id"`
}

// OutcomeApplied reports whether make-choice has been submitted — i.e. the roll
// resolved and the law-writing sub-flow has begun. The law itself is not yet
// enacted (that happens at set-addendum); use LawID != nil for that.
func (pd *ProposeDecreeResolutionData) OutcomeApplied() bool {
	return pd.Outcome != ""
}

// NextAmender returns the next council member who must amend the law on a mar,
// or 0 if the amendment chain is complete (or empty). Walks AmendmentOrder and
// returns the first player not yet in AmendedBy.
func (pd *ProposeDecreeResolutionData) NextAmender() int64 {
	for _, id := range pd.AmendmentOrder {
		if !slices.Contains(pd.AmendedBy, id) {
			return id
		}
	}
	return 0
}

// EnsureProposeDecree returns r.ProposeDecree, allocating a zero struct if it
// was nil.
func (r *ResolutionData) EnsureProposeDecree() *ProposeDecreeResolutionData {
	if r.ProposeDecree == nil {
		r.ProposeDecree = &ProposeDecreeResolutionData{}
	}
	return r.ProposeDecree
}
