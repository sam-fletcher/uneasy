package game

// festivity.go — Pure rules & state helpers for Host Festivity.
//
// Storage layout: all Host Festivity state lives in the optional `Festivity`
// pointer on the fat ResolutionData (see plan.go). Handlers go through
// r.EnsureFestivity() for writes and r.Festivity (or LoadFestivityData) for
// reads.

import "slices"

// A Host Festivity has no discrete phases or turns. The whole event is one open
// stretch of socializing: guests roll/opt-out and pick make/mar options, the
// host takes their extra makes, and successful guests inflict extra mars on the
// host — all freely interleaved, in any order. The only ordering constraint is
// that a single roll-and-choice must conclude before the next action starts
// (see ActiveRoller). The event is "open" while the plan is resolving and ends
// when the host winds it down (CanComplete gates that — see EventEndable).

// Guest outcome values.
const (
	FestivityOutcomeMake   = "make"
	FestivityOutcomeMar    = "mar"
	FestivityOutcomeOptOut = "opt_out"
	// FestivityOutcomeHost is the host's pre-recorded outcome. The host does not
	// roll or opt out: as the one throwing the event, they've earned an extra
	// make for hosting. It is assigned in OnResolve so the host is never prompted
	// to roll (which is strictly worse than the guaranteed make).
	FestivityOutcomeHost = "host"
)

// Make option keys.
const (
	FestivityMakeSpreadRumor    = "spread_rumor"
	FestivityMakeIntroducePeer  = "introduce_peer"
	FestivityMakeTakeCenterPeer = "take_center_peer"
	FestivityMakeChallengeDuel  = "challenge_duel"
)

// Mar option keys.
const (
	FestivityMarRumorAboutYou = "rumor_about_you"
	FestivityMarDisagreement  = "disagreement"
	FestivityMarAcceptDuels   = "accept_duels"
	FestivityMarBreakSelf     = "break_self"
)

// HostFestivityDifficulty returns the host's esteem status (6 - rank), min 1.
func HostFestivityDifficulty(hostEsteemRank int16) int16 {
	return ClampDifficulty(int16(DiceSides) - hostEsteemRank)
}

// IsValidFestivityMakeOption returns true if key is a recognized make option.
func IsValidFestivityMakeOption(key string) bool {
	switch key {
	case FestivityMakeSpreadRumor, FestivityMakeIntroducePeer,
		FestivityMakeTakeCenterPeer, FestivityMakeChallengeDuel:
		return true
	}
	return false
}

// IsValidFestivityMarOption returns true if key is a recognized mar option.
func IsValidFestivityMarOption(key string) bool {
	switch key {
	case FestivityMarRumorAboutYou, FestivityMarDisagreement,
		FestivityMarAcceptDuels, FestivityMarBreakSelf:
		return true
	}
	return false
}

// PendingChallenge records a duel challenge awaiting the target's response.
// While set, all further festivity game actions are blocked until the target
// accepts (spawning a duel plan) or declines.
type PendingChallenge struct {
	ChallengerID int64 `json:"challenger_id"`
	TargetID     int64 `json:"target_id"`
	// DuelType ("arms" or "wits") and Notes (the place) are the duel's terms, which
	// the challenger names as Propose Duel's preparation does (RULINGS, Host
	// Festivity, 2026-11-26). Notes is the spawned duel's preparation notes.
	DuelType string `json:"duel_type,omitempty"`
	Notes    string `json:"notes,omitempty"`
}

// FestivityResolutionData holds all Host Festivity plan state stored inside
// the plans.resolution_data JSON column, nested under the "festivity" key.
//
// There is no stored guest list: every player at the table attends as a guest
// (the roster is fixed once a game starts), so callers derive the guest set
// from the game's players and pass it to the helpers below.
type FestivityResolutionData struct {
	Outcomes             map[string]string `json:"outcomes,omitempty"`           // player_id (str) → "make"|"mar"|"opt_out"|"host"
	GuestMakes           map[string]string `json:"guest_makes,omitempty"`        // guest → chosen make option
	GuestMars            map[string]string `json:"guest_mars,omitempty"`         // guest → chosen mar option
	HostMakesTaken       []string          `json:"host_makes_taken,omitempty"`   // make options the host has spent (their spoils)
	GuestRollIDs         map[string]int64  `json:"guest_roll_ids,omitempty"`     // guest → their roll id
	GuestIOUs            []int64           `json:"guest_ious,omitempty"`         // players who succeeded and may still inflict a mar on the host
	HostMarInsists       []string          `json:"host_mar_insists,omitempty"`   // mar options inflicted on the host
	UnchosenHostMars     []int64           `json:"unchosen_host_mars,omitempty"` // guests (by id) who insisted the host take a mar, whose option the host hasn't chosen yet — one entry per consumed IOU, in insist order
	AcceptDuels          []int64           `json:"accept_duels,omitempty"`       // player IDs with accept_duels flag
	PendingDuelPlanID    *int64            `json:"pending_duel_plan_id,omitempty"`
	PendingChallenge     *PendingChallenge `json:"pending_challenge,omitempty"`
	CenteredAssetIDs     []int64           `json:"centered_asset_ids,omitempty"`     // real assets shoved to the center by a disagreement — still owned by whoever fell out with them
	DisagreementAssetIDs []int64           `json:"disagreement_asset_ids,omitempty"` // subset of CenteredAssetIDs that landed there via a disagreement; if still uncentered when the event ends they rejoin their owner broken
	// CenteredDrafts holds peers introduced at the party. They belong to nobody
	// until a guest claims one (or the event ends and they leave with their
	// introducer) — so they are drafts with no `assets` row, not owned assets
	// parked in the center (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md, D4/D7).
	// Players see one list: the UI merges these with CenteredAssetIDs.
	CenteredDrafts []DraftPeer `json:"centered_drafts,omitempty"`
	// Availability is the server's answer, per player, to which greyed options
	// and duel targets are closed right now, with the reason to show. The
	// handler writes it on every festivity save (saveResolutionData), so the
	// client only draws it; each route re-checks the same rule and answers 409
	// with the same reason.
	Availability *FestivityAvailability `json:"availability,omitempty"`
}

// FestivityCheck is one answer from the server: Unavailable says the option or
// target is closed, and Reason is the line to show beside it.
type FestivityCheck struct {
	Unavailable bool   `json:"unavailable"`
	Reason      string `json:"reason,omitempty"`
}

// FestivityAvailability holds the per-player answers the festivity draws
// greyed out. Keys are player ids as strings, as in Outcomes; every player at
// the table has an entry in each map.
type FestivityAvailability struct {
	// BreakSelf: may this player take the "break yourself" mar?
	BreakSelf map[string]FestivityCheck `json:"break_self,omitempty"`
	// Challenger: may this player call a duel (a make)? Both duellists stake, so
	// a challenger with nothing to stake cannot start one.
	Challenger map[string]FestivityCheck `json:"challenger,omitempty"`
	// ChallengeTarget: may this player be challenged to a duel?
	ChallengeTarget map[string]FestivityCheck `json:"challenge_target,omitempty"`
}

// ConsumeUnchosenHostMar removes insisterID's unchosen mar once the host has
// chosen its option, and reports whether one was found. A guest holds at most
// one IOU, so an insister appears at most once.
func (s *FestivityResolutionData) ConsumeUnchosenHostMar(insisterID int64) bool {
	i := slices.Index(s.UnchosenHostMars, insisterID)
	if i < 0 {
		return false
	}
	s.UnchosenHostMars = slices.Delete(s.UnchosenHostMars, i, i+1)
	return true
}

// HostMarsOwed counts the insisted mars the host still has to settle: those
// whose option they haven't chosen yet.
func (s *FestivityResolutionData) HostMarsOwed() int {
	return len(s.UnchosenHostMars)
}

// LoadFestivityData is a read-only convenience that parses a plan's
// resolution_data column and returns the inner FestivityResolutionData as a
// value (zero struct when the nested key is absent).
func LoadFestivityData(raw *string) FestivityResolutionData {
	rd := LoadResolutionData(raw)
	if rd.Festivity == nil {
		return FestivityResolutionData{}
	}
	return *rd.Festivity
}

// EnsureFestivity returns r.Festivity, allocating a zero struct if it was nil.
func (r *ResolutionData) EnsureFestivity() *FestivityResolutionData {
	if r.Festivity == nil {
		r.Festivity = &FestivityResolutionData{}
	}
	return r.Festivity
}

// AllGuestsResolved returns true when every guest has an outcome recorded.
// guests is the table roster (every player attends).
func (s *FestivityResolutionData) AllGuestsResolved(guests []int64) bool {
	if len(guests) == 0 {
		return false
	}
	for _, id := range guests {
		if _, ok := s.Outcomes[int64ToKey(id)]; !ok {
			return false
		}
	}
	return true
}

// EarnedHostMakes returns how many extra makes the host has earned: one for
// hosting (the host's own "host" outcome) plus one for every guest who rolled a
// mar or opted out. These are the host's spoils, not debts owed to those guests
// — the trigger guest is irrelevant once counted. guests is the table roster.
func (s *FestivityResolutionData) EarnedHostMakes(guests []int64) int {
	n := 0
	for _, id := range guests {
		switch s.Outcomes[int64ToKey(id)] {
		case FestivityOutcomeMar, FestivityOutcomeOptOut, FestivityOutcomeHost:
			n++
		}
	}
	return n
}

// RemainingHostMakes returns the number of extra makes the host has earned but
// not yet taken.
func (s *FestivityResolutionData) RemainingHostMakes(guests []int64) int {
	return s.EarnedHostMakes(guests) - len(s.HostMakesTaken)
}

// EventEndable reports whether the host may wind the event down: every guest has
// chosen an option, every outstanding mar (a successful guest's IOU) has been
// inflicted, and the host has chosen and settled every mar a guest insisted on
// them (HostMarsOwed). guests is the table roster.
//
// The host's earned makes are deliberately NOT a condition: the owner ruled
// (2026-11-03) that the host may end the event with spoils unclaimed, since
// passing them up can be a political act (DESIGN_PRINCIPLES.md principle 6). The
// asymmetry is the point — a mar is a debt to a guest and still blocks.
func (s *FestivityResolutionData) EventEndable(guests []int64) bool {
	return s.AllGuestsResolved(guests) &&
		len(s.GuestIOUs) == 0 &&
		s.HostMarsOwed() == 0
}

// HasAcceptDuels returns true when playerID has the accept_duels flag.
func (s *FestivityResolutionData) HasAcceptDuels(playerID int64) bool {
	return slices.Contains(s.AcceptDuels, playerID)
}

// ConsumeIOU removes one IOU for playerID and returns true if one was found.
func (s *FestivityResolutionData) ConsumeIOU(playerID int64) bool {
	for i, id := range s.GuestIOUs {
		if id == playerID {
			s.GuestIOUs = append(s.GuestIOUs[:i], s.GuestIOUs[i+1:]...)
			return true
		}
	}
	return false
}

// PendingGuests returns the roster members who have not yet recorded an
// outcome (rolled-and-chosen, or opted out). guests is the table roster (every
// player attends), preserving its order in the result.
func (s *FestivityResolutionData) PendingGuests(guests []int64) []int64 {
	out := make([]int64, 0, len(guests))
	for _, id := range guests {
		if _, ok := s.Outcomes[int64ToKey(id)]; !ok {
			out = append(out, id)
		}
	}
	return out
}

// ActiveRoller returns the guest whose roll-and-choice is in progress — they
// have created a roll but not yet recorded an outcome (still resolving the dice
// or picking make/mar). A roll-and-choice must conclude before the next action
// starts, so at most one such guest normally exists; the roster is scanned in
// order for determinism. Returns 0 if no roll is in progress. guests is the
// table roster.
func (s *FestivityResolutionData) ActiveRoller(guests []int64) int64 {
	for _, id := range guests {
		k := int64ToKey(id)
		if _, rolling := s.GuestRollIDs[k]; !rolling {
			continue
		}
		if _, resolved := s.Outcomes[k]; resolved {
			continue
		}
		return id
	}
	return 0
}

// int64ToKey stringifies an int64 for use as a map key in JSON-ser ResData
// (JSON map keys must be strings).
func int64ToKey(id int64) string {
	// Avoids importing strconv in hot paths; mirrors fmt.Sprintf("%d", id).
	if id == 0 {
		return "0"
	}
	neg := id < 0
	if neg {
		id = -id
	}
	var buf [20]byte
	pos := len(buf)
	for id > 0 {
		pos--
		buf[pos] = byte('0' + id%10)
		id /= 10
	}
	if neg {
		pos--
		buf[pos] = '-'
	}
	return string(buf[pos:])
}
