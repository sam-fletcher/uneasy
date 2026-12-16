// Package game contains domain types and pure game-rule logic for the Uneasy
// TTRPG. It defines the resolution-data model (the typed view over the
// plans.resolution_data JSON column) and pure plan metadata — concepts that
// are independent of storage and HTTP transport.
//
// The storage-coupled plan orchestration contract (the PlanHandler interface,
// PlanDeps, ValidationContext, the handler registry, plus the contract-only
// PlanMetadata and ChoiceLimiter types) lives in the handler package; keeping
// it there is what lets this package stay free of db/hub imports.
package game

import (
	"encoding/json"
	"errors"
	"fmt"
)

// ResolutionData is the unmarshal target for the plans.resolution_data JSON
// column. It's a discriminator-free umbrella: loading and saving don't need
// to know the plan type. Each plan with non-trivial state owns a nested
// optional struct (defined in plan_<name>_data.go); for any given plan row,
// at most one of those pointers is set. MakeMarChoices is the only field
// shared across plans. Writers obtain a non-nil nested struct via
// r.EnsureX(); readers use r.X (nil-check) or LoadXData(plan).
type ResolutionData struct {
	// ── Make/Mar choices ──
	// Set by the generic POST /api/plans/:id/make-choice endpoint and by
	// per-plan handlers (e.g. Chronicle) that record per-player make/mar
	// entries. Holds make/mar state only — pre-roll sub-state belongs on
	// per-plan typed fields, not here.
	//
	// Entries from the generic endpoint have PlayerID == nil. Per-plan
	// handlers that track which player made each choice set PlayerID.
	MakeMarChoices []Choice `json:"make_mar_choices,omitempty"`

	// ChoiceAutoApplied records that the server applied the plan's make/mar
	// outcome itself the moment the dice landed, because exactly one outcome was
	// legal (handler.ForcedChoicer). It is the durable "the choice is committed"
	// signal for those plans: MakeMarChoices cannot carry it, since a forced
	// outcome may have no picks at all (Make Introductions' mar) and the field is
	// omitempty. Read it through ChoicesCommitted, never directly.
	ChoiceAutoApplied bool `json:"choice_auto_applied,omitempty"`

	// ChoiceSubmitted records that a player posted the plan's make-choice, even
	// with no picks. Like ChoiceAutoApplied it is read through ChoicesCommitted;
	// it exists so a plan whose choice can legitimately be empty is still known to
	// have been made (auto-completion must not fire before the choice).
	ChoiceSubmitted bool `json:"choice_submitted,omitempty"`

	// DemandLeverageFinalized records that the Make Demands control_leverage
	// winner against this (target) plan has finalized their leverage decision
	// on the plan's roll. It rides the top level — not the per-plan nested
	// struct — because the target can be any plan type, and the flag is a
	// Make Demands cross-plan concern, not part of the target type's own state.
	//
	// The flag is needed because "leverage none of the target's assets" (a
	// legitimate, failure-guaranteeing choice) is indistinguishable from
	// "hasn't acted yet": both leave zero demand-leveraged dice. Until it flips,
	// the winner blocks the roll (seeded unready, excluded from the auto-ready
	// sweeps); once it flips they ready normally and the roll can resolve.
	DemandLeverageFinalized bool `json:"demand_leverage_finalized,omitempty"`

	// DemandRetargetFinalized is the keep_or_change_target twin of
	// DemandLeverageFinalized: it records that the Make Demands
	// keep_or_change_target winner against this (target) plan has made their
	// call on where the plan is aimed. It rides the top level for the same
	// reason — the target can be any plan type, and this is a Make Demands
	// cross-plan concern, not part of the target type's own state.
	//
	// The flag is needed because the rules give the winner "keep" as a real
	// choice ("I determine whether to keep OR change the plan's original
	// target"), and a kept target is indistinguishable from "hasn't acted yet":
	// both leave target_player_id/target_asset_id untouched. Until it flips, the
	// winner blocks the plan's roll exactly as the leverage winner does — which
	// is what stops a roll that opens at kickoff (Spread Rumors, Spread
	// Propaganda, Propose Decree) from auto-resolving the window shut before the
	// winner ever acts (audit D5).
	DemandRetargetFinalized bool `json:"demand_retarget_finalized,omitempty"`
	// DemandRetargetKept records that the winner's last call was "keep", so that call
	// sent again is known for a repeat (a re-aim is known by the aim itself).
	DemandRetargetKept bool `json:"demand_retarget_kept,omitempty"`

	// ReAim is set when the plan's prepare-time target no longer stands at
	// resolution and its preparer owes a new one (see ReAimState). Top level for
	// the same reason as the two flags above: it is a cross-plan concern.
	ReAim *ReAimState `json:"reaim,omitempty"`

	ExchangeCourtiers  *ExchangeCourtiersResolutionData  `json:"exchange_courtiers,omitempty"`
	MakeIntroductions  *MakeIntroductionsResolutionData  `json:"make_introductions,omitempty"`
	SeekAnswers        *SeekAnswersResolutionData        `json:"seek_answers,omitempty"`
	SpreadPropaganda   *SpreadPropagandaResolutionData   `json:"spread_propaganda,omitempty"`
	SpreadRumors       *SpreadRumorsResolutionData       `json:"spread_rumors,omitempty"`
	ChronicleHistories *ChronicleHistoriesResolutionData `json:"chronicle_histories,omitempty"`
	ProposeDecree      *ProposeDecreeResolutionData      `json:"propose_decree,omitempty"`
	Liaise             *LiaiseResolutionData             `json:"liaise,omitempty"`
	Duel               *DuelResolutionData               `json:"duel,omitempty"`
	Festivity          *FestivityResolutionData          `json:"festivity,omitempty"`
	MakeWar            *MakeWarResolutionData            `json:"make_war,omitempty"`
	MakeDemands        *MakeDemandsResolutionData        `json:"make_demands,omitempty"`

	// loadErr is set when this value was decoded from a malformed
	// resolution_data blob (see ParseResolutionData). Unexported, so it never
	// reaches JSON and no handler can set or clear it by accident; it travels
	// with the value so the one place plan state is saved can refuse to write
	// back a half-decoded copy over the original.
	loadErr error
}

// ChoicesCommitted reports whether the plan's make/mar choice has been made —
// submitted by a player (MakeMarChoices / ChoiceSubmitted) or applied by the server because it was
// forced (ChoiceAutoApplied). The waiting-on helpers ask this to tell "the
// chooser still owes the pick" from "the post-choice steps are under way".
func (r *ResolutionData) ChoicesCommitted() bool {
	return len(r.MakeMarChoices) > 0 || r.ChoiceAutoApplied || r.ChoiceSubmitted
}

// DraftChoice records a player's draft pick in Make Demands.
type DraftChoice struct {
	PlayerID int64  `json:"player_id"`
	Option   string `json:"option"`
}

// KeptSecret records one player's keep-secret submission in Clandestinely
// Liaise's "Secrets We Keep" phase: the player nominates one of their own
// assets to hold the secret of the meeting.
type KeptSecret struct {
	PlayerID int64 `json:"player_id"`
	AssetID  int64 `json:"asset_id"`
}

// Choice is one entry in ResolutionData.MakeMarChoices.
//
// Entries written by the generic POST /api/plans/:id/make-choice endpoint
// leave PlayerID nil. Per-plan handlers that track per-player make/mar
// (e.g. Chronicle) set PlayerID to the submitting player.
type Choice struct {
	PlayerID *int64 `json:"player_id,omitempty"`
	Option   string `json:"option"`
}

// ── Resolution data helpers ──────────────────────────────────────────────────

// ErrResolutionDataMalformed is wrapped by the error ParseResolutionData
// returns for a blob that is not valid JSON. Nothing of it can be read, so a
// route refuses it and a save refuses to write over it.
var ErrResolutionDataMalformed = errors.New("resolution_data is not valid JSON")

// ErrResolutionDataMistyped is wrapped by the error ParseResolutionData returns
// for a blob that is valid JSON but holds a field in a shape the struct no
// longer has. That is expected of a plan saved before the field changed type
// (make_mar_choices was once a list of strings; give_peer_done was a bool); the
// rest of the blob decoded, and reading it is fine.
var ErrResolutionDataMistyped = errors.New("resolution_data has a field in an older shape")

// ParseResolutionData unmarshals the JSON resolution_data column into a
// ResolutionData struct. A nil or empty column is a plan with no state yet:
// the zero value and no error.
//
// Two things can go wrong, and they are not alike:
//
//   - The blob is not valid JSON (ErrResolutionDataMalformed): nothing decoded,
//     and the returned value remembers it (LoadErr), so it can't be saved back
//     over the stored blob.
//   - A field has an older type (ErrResolutionDataMistyped): encoding/json skips
//     just that field and decodes the rest, as it always did for plans saved
//     before a field changed shape. The value is complete as far as it goes and
//     is not marked, so the plan keeps working and a later save rewrites it in
//     the current shape.
//
// Either way the value is returned together with the error.
func ParseResolutionData(raw *string) (ResolutionData, error) {
	if raw == nil || *raw == "" {
		return ResolutionData{}, nil
	}
	var d ResolutionData
	if err := json.Unmarshal([]byte(*raw), &d); err != nil {
		if _, ok := errors.AsType[*json.UnmarshalTypeError](err); ok {
			return d, fmt.Errorf("%w: %w", ErrResolutionDataMistyped, err)
		}
		d.loadErr = fmt.Errorf("%w: %w", ErrResolutionDataMalformed, err)
		return d, d.loadErr
	}
	return d, nil
}

// LoadErr is the error ParseResolutionData met reading this value's blob when
// nothing of it could be read (ErrResolutionDataMalformed), or nil. An older
// field shape is not a LoadErr: that value is usable and saves normally.
func (r *ResolutionData) LoadErr() error { return r.loadErr }

// LoadResolutionData is ParseResolutionData for callers that only read: the
// error is dropped and the value is whatever decoded. An unreadable blob still
// leaves LoadErr set on the value, which is what stops a save from clobbering
// it, but a caller that can answer with an error should use
// ParseResolutionData and do so before changing anything else.
func LoadResolutionData(raw *string) ResolutionData {
	d, _ := ParseResolutionData(raw)
	return d
}
