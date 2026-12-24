package model

// WaitStateKind names the specific sub-state ComputeWaitState found within a
// game's current phase. For main_event it mirrors the underlying
// RowStateKind verbatim (RowState is already authoritative there); the other
// phases get their own small vocabulary since they have no row-state concept
// of their own.
type WaitStateKind string

const (
	// WaitKindNobody — no one is currently blocking play: fewer than two
	// players have joined the lobby, or the game has ended.
	WaitKindNobody WaitStateKind = "nobody"

	// WaitKindLobbyFacilitator — the lobby has its minimum two players; the
	// facilitator is the one who must start the game.
	WaitKindLobbyFacilitator WaitStateKind = "lobby_facilitator"

	// WaitKindPrologueChoosing — the choosing sub-phase (before any ranking
	// step is set): the players who have not yet claimed in the open round
	// (the round is simultaneous, so there may be several).
	WaitKindPrologueChoosing WaitStateKind = "prologue_choosing"

	// WaitKindPrologueClosing — the closing step (all player counts):
	// players who haven't yet marked themselves ready.
	WaitKindPrologueClosing WaitStateKind = "prologue_closing"

	// WaitKindShakeUpRolling — Shake-Up step 1: the current roller.
	WaitKindShakeUpRolling WaitStateKind = "shake_up_rolling"

	// WaitKindShakeUpSpending — Shake-Up step 2: pending reactors, the
	// spender awaiting commit, or whoever's turn it is to announce.
	WaitKindShakeUpSpending WaitStateKind = "shake_up_spending"
)

// WaitState is ComputeWaitState's result: the single server-side answer to
// "who must act right now", across every phase (lobby, prologue, main_event,
// shake_up, ended). Session 3's notification ticker reads ActingPlayerIDs to
// drive per-player reminder timers; main_event delegates entirely to
// ComputeRowState, which stays the authoritative source for that phase's
// richer per-kind fields (PlanID, SceneID, etc.) — those aren't duplicated
// here.
type WaitState struct {
	// SceneMarks is RowState's, when the wait is a turn scene's.
	SceneMarks *SceneMarks `json:"-"`

	Phase           GamePhase     `json:"phase"`
	Kind            WaitStateKind `json:"kind"`
	ActingPlayerIDs []int64       `json:"acting_player_ids,omitempty"`
	// LastOfSeveral: one player owes this step, and it is because the others who
	// owed it have acted (a reminder says "you're the last one"; never sent to a
	// client). Set only for steps where that follows from the game's state: the
	// Prologue's choosing and closing and the end-game vote, which open with
	// every player owing and shrink only as they act, and a Shake-Up reaction
	// round in which another player has already picked. False everywhere else,
	// even where it may be true: most kinds run several steps in a row under one
	// name (a festivity guest choosing after others owed a turn), and a wrong
	// "last one" is worse than none.
	LastOfSeveral bool `json:"-"`
	// TitlePlanType is the RowState's, carried so the profile list can title a
	// table from the one computation it already runs per table. Main event only.
	TitlePlanType *PlanType `json:"title_plan_type,omitempty"`
	// TitleScene is the RowState's, for the same reason: the profile list titles
	// a row "Scene" while it is in a scene (set up or played out). Main event only.
	TitleScene bool `json:"title_scene,omitempty"`
	// TitleArrival is the name of the delayed newcomer the row is held on
	// (RowState.LateArrival), "" for none: the profile list titles a row
	// "Sir Oswin arrives" as the table's own page does. Main event only.
	TitleArrival string `json:"title_arrival,omitempty"`
	// PrologueRound is the open round while the Prologue's choosing is under way (1–3;
	// absent otherwise): the profile list titles a table "Prologue · Round 2". It comes
	// from the claim counts computePrologueWaitees already reads for the waitees.
	PrologueRound int `json:"prologue_round,omitempty"`
}
