package model

import "time"

// WebSocket message types shared between the hub and the handler.
//
// Payload structs that carry database records use `any` for the embedded
// fields. This avoids a circular import (model → dbgen → model) while still
// giving us typed envelopes for JSON serialization. The actual concrete
// types (dbgen.Game, dbgen.ScenePost, etc.) are passed in by the handler.

// ── Event types (server → client) ────────────────────────────────────────────

const (
	// Phase 1 events (kept)
	EventPresenceSnapshot = "presence.snapshot"
	EventTypingUpdate     = "typing.update"

	// EventHeartbeat is the app-level "still here" message the hub sends every
	// connected client on a timer. It has no payload and touches nothing: the
	// page uses it only to tell a quiet table from a dead connection (see
	// hub.heartbeatInterval and frontend/src/lib/sync/ws.ts).
	EventHeartbeat = "heartbeat"

	// EventTableBatch carries every message one move made as one frame:
	// payload {"events": [ {type, payload}, ... ]}, in the order they were made.
	// Sent only to a page that asked for it (WSBatchParam); any other page is
	// sent the same messages one by one, back to back (hub/outbox.go).
	EventTableBatch = "table.batch"

	// Lobby
	EventPlayerJoined = "player.joined"

	// Phase 2: Game state
	EventPhaseChanged     = "phase.changed"
	EventFocusChanged     = "focus.changed"
	EventRowAdvanced      = "row.advanced"
	EventSceneEnded       = "scene.ended"
	EventSceneStarted     = "scene.started"
	EventScenePeerClaimed = "scene.peer_claimed"
	// EventRowStateChanged is broadcast whenever the row's authoritative
	// state (RowState — the rulebook's step or a pre-step gate) transitions.
	// Carries the new RowState so clients render off the server's verdict
	// instead of inferring it from other events. See model/row_state.go.
	EventRowStateChanged = "row_state.changed"

	// Phase 2: Tone-setting
	EventToneUpdated = "tone.updated"

	// Phase 2: Scene posts (replaces Phase 1 post.created)
	EventScenePostCreated = "scene_post.created"
	// EventScenePostEdited carries the whole post after its author edits or
	// deletes it (a deleted one has deleted_at set and no words; owner ruling
	// 2026-12-23). Same payload shape as EventScenePostCreated.
	EventScenePostEdited   = "scene_post.edited"
	EventSceneEntryCreated = "scene_entry.created"

	// Phase 2: Assets
	EventAssetCreated      = "asset.created"
	EventAssetUpdated      = "asset.updated"
	EventAssetTaken        = "asset.taken"
	EventAssetLeveraged    = "asset.leveraged"
	EventAssetRefreshed    = "asset.refreshed"
	EventAssetDestroyed    = "asset.destroyed"
	EventMarginaliaAdded   = "marginalia.added"
	EventMarginaliaUpdated = "marginalia.updated"
	EventMarginaliaTorn    = "marginalia.torn"

	// Phase 2: Rankings
	EventRankingsUpdated = "rankings.updated"

	// Phase 2: Plans
	EventPlanPrepared      = "plan.prepared"
	EventPlanResolving     = "plan.resolving"
	EventPlanResolved      = "plan.resolved"
	EventPlanChoiceApplied = "plan.choice_applied" // make-choice mutated shared resolution state; non-actors must refetch
	EventPlanUpdated       = "plan.updated"        // a plan's stored state changed; carries its row (PlanUpdatedPayload)

	// Phase 3b: Plan mechanics
	EventArrivalScheduled = "arrival.scheduled" // MI: a delayed newcomer is due on a later row
	EventArrivalArrived   = "arrival.arrived"   // MI: they have arrived
	EventRumorCreated     = "rumor.created"     // SR: rumor written to record
	EventRumorUpdated     = "rumor.updated"     // rumor text edited

	EventRumorTakeConsentRequested = "rumor.take_consent_requested" // SR: take-asset awaiting victim's consent
	EventRumorTakeConsentResolved  = "rumor.take_consent_resolved"  // SR: victim agreed/disagreed
	EventSecretVisibilityGrant     = "secret.visibility_grant"      // SA/CL: visibility granted
	EventSecretCreated             = "secret.created"               // any player wrote a secret
	EventSecretRevised             = "secret.revised"               // a writer revised a secret; names the asset only

	// Phase 3c: Propose Decree
	EventLawEnacted            = "law.enacted"             // PD: law created
	EventLawUpdated            = "law.updated"             // law text/addendum edited
	EventTreatyAgreed          = "treaty.agreed"           // Make War: peace terms accepted by all, kept as a treaty
	EventTruthDeclared         = "truth.declared"          // SA: learned before the roll, declared, or answered; SP: society changes
	EventTruthUpdated          = "truth.updated"           // truth text edited
	EventDecreeCouncilJoined   = "decree.council_joined"   // PD: player joined council
	EventDecreeCouncilDeclined = "decree.council_declined" // PD: player declined to join
	EventDecreeDebateStarted   = "decree.debate_started"   // PD: preparer opened the debate

	// Phase 3c: Clandestinely Liaise
	EventLiaisePhaseChanged        = "liaise.phase_changed"         // CL: phase advanced
	EventLiaiseChoicesRevealed     = "liaise.choices_revealed"      // CL: both players submitted Things We Share
	EventLiaiseKeepSecretSubmitted = "liaise.keep_secret_submitted" // CL: a player nominated their kept-secret asset

	// Phase 3c: Simultaneous Reveals (shared by CL and MW)
	EventRevealSubmitted = "reveal.submitted" // player submitted a reveal entry (face hidden)
	EventRevealComplete  = "reveal.complete"  // all participants submitted; faces revealed

	// Phase 3d: Propose Duel
	EventDuelChampionElected = "duel.champion_elected" // peer elected to fight in stead
	EventDuelStakesRevealed  = "duel.stakes_revealed"  // stake counts revealed (both submitted)
	EventDuelStakesSelected  = "duel.stakes_selected"  // both staked; advanced to bouts
	EventDuelBoutDeclared    = "duel.bout_declared"    // declarer opened a bout; responder's turn
	EventDuelBoutResolved    = "duel.bout_resolved"    // bout comparison complete
	EventDuelBoutsComplete   = "duel.bouts_complete"   // all bouts done; dice tallied

	// Phase 3d: Make War
	EventWarDeclared        = "war.declared"
	EventWarPlayerJoined    = "war.player_joined"
	EventWarBattleCostDue   = "war.battle_cost_due"
	EventWarBattleCostPaid  = "war.battle_cost_paid"
	EventWarPlayerSurrender = "war.player_surrendered"
	EventWarAssetSeized     = "war.asset_seized"
	EventWarPeaceProposed   = "war.peace_proposed"
	EventWarPeaceVote       = "war.peace_vote"
	EventWarEnded           = "war.ended"

	// Phase 3d: Host Festivity
	EventFestivityGuestRolled       = "festivity.guest_rolled"
	EventFestivityGuestChose        = "festivity.guest_chose"
	EventFestivityHostChose         = "festivity.host_chose"
	EventFestivityInsistHostMar     = "festivity.insist_host_mar"
	EventFestivityDuelTriggered     = "festivity.duel_triggered"
	EventFestivityUpdated           = "festivity.updated"
	EventFestivityChallengeIssued   = "festivity.challenge_issued"
	EventFestivityChallengeDeclined = "festivity.challenge_declined"

	// Phase 4c: Shake-Up
	EventShakeUpStepChanged = "shake_up.step_changed"
	EventShakeUpRolled      = "shake_up.rolled"
	EventShakeUpSpendOpened = "shake_up.spend_opened"
	// A reactor has picked in the open round: the event carries no contents, which stay
	// sealed until the round resolves. A pick taken back sends EventShakeUpPickWithdrawn.
	EventShakeUpPicked         = "shake_up.picked"
	EventShakeUpPickWithdrawn  = "shake_up.pick_withdrawn"
	EventShakeUpRoundResolved  = "shake_up.round_resolved"
	EventShakeUpSpendCommitted = "shake_up.spend_committed"
	EventShakeUpSpendAbandoned = "shake_up.spend_abandoned"
	EventShakeUpEnded          = "shake_up.ended"

	// Phase 4d: Endgame mode selection
	EventEndgameModeSet = "endgame.mode_set" // the table's vote settled on smooth_landing / explosive_finale

	// EventEndgameVoteCast fires on every cast or changed ending-mode vote while
	// the row 7 → 8 vote window is open. Votes are public — who voted and for
	// what — so the payload names both. The vote *opening* has no event of its
	// own: the row_state.changed broadcast (kind await_endgame_vote) that every
	// row-advance block already sends is the signal, and the boundary log post
	// carries the narration.
	EventEndgameVoteCast = "endgame.vote_cast"

	// Ephemeral scene-setup draft: focus player's in-flight selections,
	// fanned out so non-focus players see what's being filled in. Not
	// persisted; late joiners simply wait for the next keystroke.
	EventSceneSetupDraft = "scene_setup.draft"

	// Ephemeral prepare-plan draft: focus player's currently-highlighted
	// plan card during the post-scene "prepare a plan" step. Like the
	// scene-setup draft, it's a UI hint with no persistence.
	EventPreparePlanDraft = "prepare_plan.draft"

	// Phase 4b: Structured prologue
	EventPrologueChoiceClaimed      = "prologue.choice_claimed"        // a box was claimed
	EventPrologueTurnAdvanced       = "prologue.turn_advanced"         // the open round / who still has to claim in it changed
	EventPrologueRankingStepChanged = "prologue.ranking_step_changed"  // entered/advanced ranking sub-flow
	EventPrologueTrackRanked        = "prologue.track_ranked"          // a track's ranks finalized
	EventPrologueExtraPeerCreated   = "prologue.extra_peer_created"    // a player claimed their extra peer (≤3-player games)
	EventPrologueClosingReadyChg    = "prologue.closing_ready_changed" // a player toggled their closing-stage ready flag

	// Phase 2: Dice rolls
	EventRollCreated       = "roll.created"
	EventRollLeverageAdded = "roll.leverage_added"
	EventRollVoteCast      = "roll.vote_cast"
	EventRollVoteResolved  = "roll.vote_resolved"
	EventRollResolved      = "roll.resolved"
	EventRollStageChanged  = "roll.stage_changed"
	EventRollIntentSet     = "roll.intent_set"
	EventRollReadyChanged  = "roll.ready_changed"
)

// ── Command types (client → server) ──────────────────────────────────────────

const (
	CmdTypingStart      = "typing.start"
	CmdTypingStop       = "typing.stop"
	CmdSceneSetupDraft  = "scene_setup.draft"
	CmdPreparePlanDraft = "prepare_plan.draft"
	// CmdTableUsed says the player has been using the table, so that a turn
	// reminder for it is skipped. Nothing is relayed or answered.
	CmdTableUsed = "table.used"
)

// TableUsedPayload is CmdTableUsed's body: how long before sending the use was,
// 0 for just now. A pointer so that a missing age is not read as 0.
type TableUsedPayload struct {
	SecondsAgo *int64 `json:"seconds_ago"`
}

// ── Message envelope ─────────────────────────────────────────────────────────

// WSBatchParam is the query parameter of the table WebSocket's URL that asks for a move's messages
// as one EventTableBatch frame ("?batch=1"). A page that doesn't send it, an old tab, is sent them
// one by one.
const WSBatchParam = "batch"

// WSMessage is the JSON envelope for every WebSocket message in both
// directions: {"type": "...", "payload": {...}}.
type WSMessage struct {
	Type    string `json:"type"`
	Payload any    `json:"payload"`
}

// ── Payload types ────────────────────────────────────────────────────────────

// PresenceMember is one entry in a presence snapshot.
type PresenceMember struct {
	ID          int64  `json:"id"`
	DisplayName string `json:"display_name"`
	Online      bool   `json:"online"`
}

// PresenceSnapshotPayload is the payload for EventPresenceSnapshot.
type PresenceSnapshotPayload struct {
	Members []PresenceMember `json:"members"`
}

// PlayerJoinedPayload is the payload for EventPlayerJoined.
type PlayerJoinedPayload struct {
	Player any `json:"player"` // dbgen.Player
}

// TypingUpdatePayload is the payload for EventTypingUpdate.
type TypingUpdatePayload struct {
	PlayerID    int64  `json:"player_id"`
	DisplayName string `json:"display_name"`
	Typing      bool   `json:"typing"`
	// SpeakingAsAssetID is the peer the player is writing as, relayed from
	// typing.start so the typing line can name the peer ("Lord Bram is
	// writing…", owner 2026-12-05). Display-only: the hub does not check it, and
	// the client names the peer only if that asset is a peer in the active scene.
	SpeakingAsAssetID int64 `json:"speaking_as_asset_id,omitempty"`
}

// PhaseChangedPayload is the payload for EventPhaseChanged.
type PhaseChangedPayload struct {
	Phase GamePhase `json:"phase"`
}

// FocusChangedPayload is the payload for EventFocusChanged.
type FocusChangedPayload struct {
	PlayerID    int64  `json:"player_id"`
	DisplayName string `json:"display_name"`
}

// RowAdvancedPayload is the payload for EventRowAdvanced.
type RowAdvancedPayload struct {
	RowNumber        int16 `json:"row_number"`
	CrossedEngrailed bool  `json:"crossed_engrailed"`
	// SecretRevisableUntil is GET /state's secret_revisable_until for the new
	// row: clients move the row from this event without reloading the state.
	SecretRevisableUntil *string `json:"secret_revisable_until"`
}

// SceneEndedPayload is the payload for EventSceneEnded.
type SceneEndedPayload struct {
	RowNumber int16 `json:"row_number"`
	PlayerID  int64 `json:"player_id"`
	SceneID   int64 `json:"scene_id,omitempty"`
}

// SceneStartedPayload is the payload for EventSceneStarted.
type SceneStartedPayload struct {
	Scene any `json:"scene"` // dbgen.Scene
	Peers any `json:"peers"` // []scenePeerView from handler
}

// ScenePeerClaimedPayload is the payload for EventScenePeerClaimed.
type ScenePeerClaimedPayload struct {
	SceneID      int64 `json:"scene_id"`
	PeerAssetID  int64 `json:"peer_asset_id"`
	ControllerID int64 `json:"controller_id"`
}

// ToneUpdatedPayload is the payload for EventToneUpdated.
//
// Rev is the topic's revision after the write (migration 068): a bare counter
// that lets a client tell a change it has not seen from one it has. Tones are
// anonymous by design, so the payload carries no player and never will.
type ToneUpdatedPayload struct {
	TopicID int64           `json:"topic_id"`
	Topic   string          `json:"topic"`
	Status  ToneTopicStatus `json:"status"`
	Rev     int64           `json:"rev"`
}

// ScenePostCreatedPayload is the payload for EventScenePostCreated.
type ScenePostCreatedPayload struct {
	Post any `json:"post"` // dbgen.ScenePost; a player's own chat post also has request_id
}

// ScenePostEditedPayload is the payload for EventScenePostEdited.
type ScenePostEditedPayload struct {
	Post any `json:"post"` // dbgen.ScenePost, with edited_at set
}

// SceneEntryCreatedPayload is the payload for EventSceneEntryCreated.
type SceneEntryCreatedPayload struct {
	Entry any `json:"entry"` // dbgen.SceneEntry
}

// AssetPayload wraps an asset for various asset events.
type AssetPayload struct {
	Asset any `json:"asset"` // dbgen.Asset
}

// AssetTakenPayload includes old and new owner for context.
type AssetTakenPayload struct {
	Asset      any   `json:"asset"` // dbgen.Asset
	OldOwnerID int64 `json:"old_owner_id"`
	NewOwnerID int64 `json:"new_owner_id"`
}

// AssetDestroyedPayload carries the server's destroyed_at so a live client
// orders tombstones the way a reload does, not by its own clock. Nothing
// hidden: the id and timestamp are what the asset list already shows.
type AssetDestroyedPayload struct {
	AssetID     int64      `json:"asset_id"`
	DestroyedAt *time.Time `json:"destroyed_at,omitempty"`
}

// AssetIDPayload is used for simple asset-by-ID events (leveraged, refreshed, destroyed).
type AssetIDPayload struct {
	AssetID  int64 `json:"asset_id"`
	PlayerID int64 `json:"player_id,omitempty"`
}

// MarginaliaPayload wraps a marginalia for add/update events.
type MarginaliaPayload struct {
	AssetID    int64 `json:"asset_id"`
	Marginalia any   `json:"marginalia"` // dbgen.Marginalium
}

// MarginaliaTornPayload is for the torn event.
type MarginaliaTornPayload struct {
	AssetID  int64 `json:"asset_id"`
	Position int16 `json:"position"`
	TornByID int64 `json:"torn_by_id"`
}

// RankingsUpdatedPayload carries the full ranking state.
type RankingsUpdatedPayload struct {
	Rankings any `json:"rankings"` // []dbgen.Ranking
}

// PlanPayload wraps a plan for plan events.
type PlanPayload struct {
	Plan any `json:"plan"` // dbgen.Plan
}

// PlanResolvedPayload includes the plan ID and result.
type PlanResolvedPayload struct {
	PlanID int64  `json:"plan_id"`
	Result string `json:"result"`
}

// PlanChoiceAppliedPayload carries the plan whose resolution state changed via
// make-choice, so non-acting clients can refetch it (the acting client already
// has the HTTP response).
type PlanChoiceAppliedPayload struct {
	PlanID int64 `json:"plan_id"`
}

// PlanUpdatedPayload names the plan whose stored state changed, and carries its row as read when the
// request ended, so a page draws the new step with the row state in the same frame.
//
// THE ROW GOES TO THE WHOLE TABLE, so nothing hidden may be stored in a plan row, resolution_data
// included. Nothing masks it here, and nothing does in GET /api/plans/:id or the plan list either. A
// secret's text goes in a Secret (handler/secrets.go), whose reads are per viewer.
//
// Plan is absent when a later read of this plan has been started (hub/plan_order.go): the page then
// reads the plan itself.
type PlanUpdatedPayload struct {
	PlanID int64 `json:"plan_id"`
	Plan   any   `json:"plan,omitempty"` // dbgen.Plan
}

// RollCreatedPayload wraps a dice roll for the created event.
//
// A plan's cast (createPlanRoll) also sends the roll's dice and participants, so a page draws the roll in
// the frame that takes the plan's form away. The other senders leave them out and the page reads them.
// They go to the whole table: never add votes here, which each viewer is shown differently
// (handler/rolls.go, redactVotesForViewer). None exist when a roll opens.
type RollCreatedPayload struct {
	Roll         any `json:"roll"`                   // dbgen.DiceRoll
	Dice         any `json:"dice,omitempty"`         // []dbgen.DiceRollDie
	Participants any `json:"participants,omitempty"` // []dbgen.DiceRollParticipant
}

// RollLeverageAddedPayload is for leverage commitment events. Die carries the
// freshly-created die row (dbgen.DiceRollDice) so clients can append it
// directly instead of refetching the whole roll — refetching per event races:
// two commits in quick succession issue overlapping fetches, and an older
// response landing last clobbers the newer dice list. The die's face is nil
// during the leverage stage, so this leaks nothing not already public via the
// asset.leveraged event.
type RollLeverageAddedPayload struct {
	RollID         int64 `json:"roll_id"`
	PlayerID       int64 `json:"player_id"`
	AssetID        int64 `json:"asset_id"`
	IsInterference bool  `json:"is_interference"`
	Die            any   `json:"die"` // dbgen.DiceRollDice
}

// RollVoteCastPayload is for individual vote events. The vote value is
// intentionally omitted to preserve the hidden ballot — clients only learn
// that the player has voted, not which way.
type RollVoteCastPayload struct {
	RollID   int64 `json:"roll_id"`
	PlayerID int64 `json:"player_id"`
}

// RollVoteResolvedPayload is for when all votes are in. Ballot is the full
// per-player ±1 reveal that lands simultaneously.
type RollVoteResolvedPayload struct {
	RollID             int64 `json:"roll_id"`
	AdjustedDifficulty int16 `json:"adjusted_difficulty"`
	Ballot             any   `json:"ballot"` // []voteView from handler
}

// RollStageChangedPayload announces a server-driven stage transition.
type RollStageChangedPayload struct {
	RollID int64  `json:"roll_id"`
	Stage  string `json:"stage"`
}

// RollIntentSetPayload announces a participant's intent pick.
type RollIntentSetPayload struct {
	RollID   int64  `json:"roll_id"`
	PlayerID int64  `json:"player_id"`
	Intent   string `json:"intent"`
}

// RollReadyChangedPayload announces a participant's ready-flag flip. Forced
// is true when the server flipped the flag (auto-ready sweep, auto-unready
// sweep) rather than the player choosing.
type RollReadyChangedPayload struct {
	RollID   int64  `json:"roll_id"`
	PlayerID int64  `json:"player_id"`
	IsReady  bool   `json:"is_ready"`
	Forced   bool   `json:"forced,omitempty"`
	Reason   string `json:"reason,omitempty"`
}

// RollResolvedPayload carries the completed roll with all dice.
type RollResolvedPayload struct {
	Roll          any `json:"roll"`           // dbgen.DiceRoll
	Dice          any `json:"dice"`           // []dbgen.DiceRollDice
	CancelledDice any `json:"cancelled_dice"` // []dbgen.DiceRollDice
}

// ── Phase 3b payload types ────────────────────────────────────────────────────

// LateArrivalPayload is for EventArrivalScheduled and EventArrivalArrived: a
// newcomer Make Introductions' mar delayed, as the Public Record lists them.
type LateArrivalPayload struct {
	Arrival any `json:"arrival"` // dbgen.LateArrival
}

// RumorCreatedPayload is for EventRumorCreated (Spread Rumors).
type RumorCreatedPayload struct {
	Rumor any `json:"rumor"` // dbgen.Rumor
}

// RumorTakeConsentPayload is for EventRumorTakeConsentRequested and
// EventRumorTakeConsentResolved. Clients refetch the plan to pick up the
// pending/cleared take-consent state from its resolution_data.
type RumorTakeConsentPayload struct {
	PlanID int64 `json:"plan_id"`
}

// SecretVisibilityGrantPayload is for EventSecretVisibilityGrant.
type SecretVisibilityGrantPayload struct {
	AssetID  int64 `json:"asset_id"`
	PlayerID int64 `json:"player_id"`
}

// SecretCreatedPayload is for EventSecretCreated. Intentionally omits the
// secret text so listeners without visibility don't leak. Clients with
// visibility can re-fetch.
type SecretCreatedPayload struct {
	AssetID  int64 `json:"asset_id"`
	AuthorID int64 `json:"author_id"`
}

// SecretRevisedPayload is for EventSecretRevised. The asset only, never the text:
// whoever can read the secret refetches. No secret id either, which would tell
// every player which of an asset's hidden secrets changed, and, ids being one
// series, how it sits among the ones they can read. Not secret.created, on which
// clients add one to the asset's secret_count.
type SecretRevisedPayload struct {
	AssetID int64 `json:"asset_id"`
}

// ── Phase 3c payload types ────────────────────────────────────────────────────

// LawEnactedPayload is for EventLawEnacted (Propose Decree).
type LawEnactedPayload struct {
	PlanID int64 `json:"plan_id"`
	Law    any   `json:"law"` // dbgen.Law
}

// LawUpdatedPayload is for EventLawUpdated (author edits).
type LawUpdatedPayload struct {
	Law any `json:"law"` // dbgen.Law
}

// TreatyAgreedPayload is for EventTreatyAgreed. Public to the whole table.
type TreatyAgreedPayload struct {
	Treaty any `json:"treaty"` // dbgen.ListTreatiesRow
}

// TruthDeclaredPayload is for EventTruthDeclared. Public to the whole table.
type TruthDeclaredPayload struct {
	Truth any `json:"truth"` // dbgen.Truth
}

// TruthUpdatedPayload is for EventTruthUpdated (author edits).
type TruthUpdatedPayload struct {
	Truth any `json:"truth"` // dbgen.Truth
}

// RumorUpdatedPayload is for EventRumorUpdated (author edits).
type RumorUpdatedPayload struct {
	Rumor any `json:"rumor"` // dbgen.Rumor
}

// DecreeCouncilJoinedPayload is for EventDecreeCouncilJoined.
type DecreeCouncilJoinedPayload struct {
	PlanID      int64 `json:"plan_id"`
	PlayerID    int64 `json:"player_id"`
	SignatoryID int64 `json:"signatory_id"`
}

// LiaisePhaseChangedPayload is for EventLiaisePhaseChanged.
type LiaisePhaseChangedPayload struct {
	PlanID int64  `json:"plan_id"`
	Phase  string `json:"phase"`
}

// LiaiseKeepSecretSubmittedPayload is for EventLiaiseKeepSecretSubmitted.
type LiaiseKeepSecretSubmittedPayload struct {
	PlanID int64 `json:"plan_id"`
}

// LiaiseChoicesRevealedPayload is for EventLiaiseChoicesRevealed.
type LiaiseChoicesRevealedPayload struct {
	PlanID  int64 `json:"plan_id"`
	Choices any   `json:"choices"` // []dbgen.LiaiseChoice
}

// RevealSubmittedPayload is for EventRevealSubmitted.
// The face is NOT included until all participants have submitted.
type RevealSubmittedPayload struct {
	RevealID int64 `json:"reveal_id"`
	PlayerID int64 `json:"player_id"`
}

// RevealCompletePayload is for EventRevealComplete.
// Faces are revealed once the reveal is complete.
type RevealCompletePayload struct {
	RevealID    int64               `json:"reveal_id"`
	Entries     []RevealEntryResult `json:"entries"`
	ResultDelay int16               `json:"result_delay"`
}

// RevealEntryResult holds one participant's revealed face.
type RevealEntryResult struct {
	PlayerID int64 `json:"player_id"`
	Face     int16 `json:"face"`
}

// ── Phase 3d payload types — Propose Duel ────────────────────────────────────

// DuelChampionElectedPayload is for EventDuelChampionElected.
type DuelChampionElectedPayload struct {
	PlanID   int64 `json:"plan_id"`
	PlayerID int64 `json:"player_id"`
	AssetID  int64 `json:"asset_id"`
}

// DuelStakesRevealedPayload is for EventDuelStakesRevealed.
type DuelStakesRevealedPayload struct {
	PlanID             int64 `json:"plan_id"`
	PreparerStakeCount int16 `json:"preparer_stake_count"`
	TargetStakeCount   int16 `json:"target_stake_count"`
}

// DuelStakesSelectedPayload is for EventDuelStakesSelected.
//
// View, here and on the two bout events, is the duel as GET /api/plans/:id/duel-state shows it to a viewer
// who is nobody (handler duelStateFor with viewer 0), so a page draws the move in the frame that brings its
// row state. IT GOES TO THE WHOLE TABLE: build it only through that filter, which leaves out every
// unresolved die. Absent when it couldn't be read.
type DuelStakesSelectedPayload struct {
	PlanID int64 `json:"plan_id"`
	View   any   `json:"view,omitempty"`
}

// DuelBoutDeclaredPayload is for EventDuelBoutDeclared.
//
// The declaration is public — it is the call the responder has to answer — so
// the payload names the stake it was made with and whether the declarer called
// high or low. The declarer's hidden die is NOT here, and must not be: it stays
// masked until the bout resolves (see duelBoutView), in View too.
type DuelBoutDeclaredPayload struct {
	PlanID          int64  `json:"plan_id"`
	BoutNumber      int16  `json:"bout_number"`
	DeclarerID      int64  `json:"declarer_id"`
	DeclarerStakeID int64  `json:"declarer_stake_id"`
	Declaration     string `json:"declaration"`
	ResponderID     int64  `json:"responder_id"`
	View            any    `json:"view,omitempty"` // as DuelStakesSelectedPayload.View
}

// DuelBoutResolvedPayload is for EventDuelBoutResolved.
type DuelBoutResolvedPayload struct {
	PlanID       int64 `json:"plan_id"`
	BoutNumber   int16 `json:"bout_number"`
	DeclarerID   int64 `json:"declarer_id"`
	ResponderID  int64 `json:"responder_id"`
	DeclarerDie  int16 `json:"declarer_die"`
	ResponderDie int16 `json:"responder_die"`
	WinnerID     int64 `json:"winner_id,omitempty"` // 0 if match
	IsMatch      bool  `json:"is_match"`
	View         any   `json:"view,omitempty"` // as DuelStakesSelectedPayload.View
}

// DuelBoutsCompletePayload is for EventDuelBoutsComplete.
type DuelBoutsCompletePayload struct {
	PlanID       int64   `json:"plan_id"`
	PreparerDice []int16 `json:"preparer_dice"`
	OpponentDice []int16 `json:"opponent_dice"`
	RollID       int64   `json:"roll_id"`
}

// ── Phase 3d payload types — Host Festivity ──────────────────────────────────

// FestivityGuestRolledPayload is for EventFestivityGuestRolled.
// Action is "roll" or "opt_out". RollID is 0 when opting out.
type FestivityGuestRolledPayload struct {
	PlanID   int64  `json:"plan_id"`
	PlayerID int64  `json:"player_id"`
	Action   string `json:"action"`
	RollID   int64  `json:"roll_id,omitempty"`
}

// FestivityGuestChosePayload is for EventFestivityGuestChose.
type FestivityGuestChosePayload struct {
	PlanID   int64  `json:"plan_id"`
	PlayerID int64  `json:"player_id"`
	Outcome  string `json:"outcome"`
	Choice   string `json:"choice"`
}

// FestivityHostChosePayload is for EventFestivityHostChose.
// FestivityHostChosePayload announces the host spending one of their earned
// extra makes (their spoils — not tied to any particular guest).
type FestivityHostChosePayload struct {
	PlanID int64  `json:"plan_id"`
	Choice string `json:"choice"`
}

// FestivityInsistHostMarPayload is for EventFestivityInsistHostMar. It carries
// no mar option: the host chooses it afterwards, on their pending-mar card.
type FestivityInsistHostMarPayload struct {
	PlanID     int64 `json:"plan_id"`
	InsisterID int64 `json:"insister_id"`
}

// FestivityDuelTriggeredPayload is for EventFestivityDuelTriggered.
type FestivityDuelTriggeredPayload struct {
	PlanID     int64 `json:"plan_id"`
	DuelPlanID int64 `json:"duel_plan_id"`
}

// FestivityUpdatedPayload is for EventFestivityUpdated — a generic nudge to
// refetch the festivity plan when no more specific event fits (e.g. OnResolve).
type FestivityUpdatedPayload struct {
	PlanID int64 `json:"plan_id"`
}

// FestivityChallengeIssuedPayload is for EventFestivityChallengeIssued.
type FestivityChallengeIssuedPayload struct {
	PlanID       int64 `json:"plan_id"`
	ChallengerID int64 `json:"challenger_id"`
	TargetID     int64 `json:"target_id"`
	// MustAccept is true if the target has the accept_duels mar, meaning the
	// decline option should be disabled in the UI.
	MustAccept bool `json:"must_accept"`
}

// FestivityChallengeDeclinedPayload is for EventFestivityChallengeDeclined.
type FestivityChallengeDeclinedPayload struct {
	PlanID       int64 `json:"plan_id"`
	ChallengerID int64 `json:"challenger_id"`
	TargetID     int64 `json:"target_id"`
}

// ── Phase 3d payload types — Make War ────────────────────────────────────────

// WarParticipantInfo is one (player, side) pair for war events.
type WarParticipantInfo struct {
	PlayerID int64 `json:"player_id"`
	Side     int16 `json:"side"`
}

// WarDeclaredPayload is broadcast when the delay reveal completes and the
// war's plan row is placed on the public record.
type WarDeclaredPayload struct {
	PlanID       int64                `json:"plan_id"`
	WarID        int64                `json:"war_id"`
	Participants []WarParticipantInfo `json:"participants"`
	TargetRow    int16                `json:"target_row"`
}

// WarPlayerJoinedPayload is for EventWarPlayerJoined.
type WarPlayerJoinedPayload struct {
	WarID    int64 `json:"war_id"`
	PlayerID int64 `json:"player_id"`
	Side     int16 `json:"side"`
}

// WarBattleCostDuePayload is for EventWarBattleCostDue (broadcast when a new
// row begins while a war is active, listing who still owes cost payments).
type WarBattleCostDuePayload struct {
	WarID     int64              `json:"war_id"`
	RowNumber int16              `json:"row_number"`
	Payers    []CostOwedByPlayer `json:"payers"`
}

// CostOwedByPlayer lists one player's outstanding costs for the current row.
type CostOwedByPlayer struct {
	PlayerID    int64   `json:"player_id"`
	OpponentIDs []int64 `json:"opponent_ids"`
}

// WarBattleCostPaidPayload is for EventWarBattleCostPaid.
type WarBattleCostPaidPayload struct {
	WarID       int64  `json:"war_id"`
	RowNumber   int16  `json:"row_number"`
	PayerID     int64  `json:"payer_id"`
	OpponentID  int64  `json:"opponent_id"`
	Choice      string `json:"choice"`
	Surrendered bool   `json:"surrendered"`
}

// WarPlayerSurrenderPayload is for EventWarPlayerSurrender.
type WarPlayerSurrenderPayload struct {
	WarID     int64 `json:"war_id"`
	PlayerID  int64 `json:"player_id"`
	RowNumber int16 `json:"row_number"`
}

// WarAssetSeizedPayload is for EventWarAssetSeized.
type WarAssetSeizedPayload struct {
	WarID         int64 `json:"war_id"`
	SurrenderedID int64 `json:"surrendered_id"`
	ClaimantID    int64 `json:"claimant_id"`
	AssetID       int64 `json:"asset_id"`
}

// WarPeaceProposedPayload is for EventWarPeaceProposed.
type WarPeaceProposedPayload struct {
	WarID      int64  `json:"war_id"`
	ProposalID int64  `json:"proposal_id"`
	ProposerID int64  `json:"proposer_id"`
	Terms      string `json:"terms"`
}

// WarPeaceVotePayload is for EventWarPeaceVote.
type WarPeaceVotePayload struct {
	WarID      int64 `json:"war_id"`
	ProposalID int64 `json:"proposal_id"`
	PlayerID   int64 `json:"player_id"`
	Accepted   bool  `json:"accepted"`
}

// WarEndedPayload is for EventWarEnded.
type WarEndedPayload struct {
	WarID     int64  `json:"war_id"`
	Reason    string `json:"reason"`
	RowNumber int16  `json:"row_number"`
}

// ── Phase 4b payload types — Structured prologue ─────────────────────────────

// PrologueChoiceClaimedPayload is for EventPrologueChoiceClaimed. It is also
// the body of the POST /prologue/choose response, so the claimer applies the
// same facts whether the socket frame or the HTTP reply lands first.
//
// Cards is the player_cards rows for the claimed choice's cards *after* the
// claim (made cards inserted, taken cards transferred), keyed by suit+value
// on the client. It is complete for exactly those cards — a client that
// holds the table's hand list can upsert them and needs no refetch. The
// assets the claim created or took travel separately as asset.created /
// asset.taken events.
type PrologueChoiceClaimedPayload struct {
	PlayerID   int64  `json:"player_id"`
	SheetType  string `json:"sheet_type"`
	TileID     string `json:"tile_id"` // the tile's fixed id; what a claim is matched on
	TurnNumber int16  `json:"turn_number"`
	Cards      any    `json:"cards"` // []dbgen.PlayerCard
	// ClaimID is the claim's own row id: where the claim sits in the order claims were made.
	ClaimID int64 `json:"claim_id"`
	// Standing is every player's points after the claim, as the server computed them, and the order
	// they rank in (PrologueStanding). The client draws it and computes nothing.
	Standing PrologueStanding `json:"standing"`
}

// PrologueStanding is the Prologue's board: every player's points on every track and the order they
// rank in, computed by the server alone (game.TrackPoints, game.RankTracks) and the same for every
// viewer. It carries no peer's track: a peer gained in the open round adds nothing until the round
// ends, so a total reveals nothing sealed. The claim broadcast, the claim reply and GET .../prologue/cards
// all carry it.
//
// ClaimsMade is the number of claims it counts. It only grows, so a client holding a standing with a
// higher count ignores one with a lower (two claims' events can reach a client in either order); an
// equal count is the same moment.
type PrologueStanding struct {
	ClaimsMade int `json:"claims_made"`
	// Totals is one entry per player, in table order.
	Totals []PrologueStandingTotals `json:"totals"`
	// Ranked is each track's players, highest points first, level players parted by whose last claim
	// came first (game.RankTracks): power, knowledge and esteem.
	Ranked map[string][]int64 `json:"ranked"`
}

// PrologueStandingTotals is one player's points on each track, before the display base.
type PrologueStandingTotals struct {
	PlayerID  int64 `json:"player_id"`
	Power     int   `json:"power"`
	Knowledge int   `json:"knowledge"`
	Esteem    int   `json:"esteem"`
}

// PrologueTurnAdvancedPayload is for EventPrologueTurnAdvanced, and the claim
// reply and the sheets read carry the same fields. The Prologue is played in
// rounds with everyone claiming at once, so the state is a set: ClaimantIDs are
// the players with no claim yet in the open round (Round, 1-3), in join order.
// Both are empty (Round 0) once every player has claimed in every round, when
// the game moves on into ranking.
//
// CurrentPlayerID is the first of ClaimantIDs (null when there are none). It is
// the old one-at-a-time shape, kept so a tab still running the previous client
// has someone to treat as on turn; the current client reads ClaimantIDs.
//
// ClaimsMade is the claims committed so far across the table. It only grows, so
// a client ignores a payload older than the one it holds: two claims' events can
// reach it in either order. TurnNumber is ClaimsMade + 1, as before.
type PrologueTurnAdvancedPayload struct {
	CurrentPlayerID *int64  `json:"current_player_id"`
	TurnNumber      int     `json:"turn_number"`
	ClaimsMade      int     `json:"claims_made"`
	Round           int     `json:"round"`
	ClaimantIDs     []int64 `json:"claimant_ids"`
}

// PrologueRankingStepChangedPayload is for EventPrologueRankingStepChanged.
// Step is game.PrologueStepClosing, or "" when leaving the Prologue
// (i.e. transitioning to main_event).
type PrologueRankingStepChangedPayload struct {
	Step string `json:"step"`
}

// PrologueTrackRankedPayload is for EventPrologueTrackRanked. Ranked is the
// rank-1-first ordered player IDs: every player, ranked by points.
type PrologueTrackRankedPayload struct {
	Track  string  `json:"track"`
	Ranked []int64 `json:"ranked"`
}

// PrologueExtraPeerCreatedPayload is for EventPrologueExtraPeerCreated.
type PrologueExtraPeerCreatedPayload struct {
	PlayerID int64  `json:"player_id"`
	TileID   string `json:"tile_id"` // the title's fixed tile id
	AssetID  int64  `json:"asset_id"`
}

// PrologueClosingReadyChangedPayload is for EventPrologueClosingReadyChg.
// Broadcast on every toggle and on gate-forced clears (advance-time
// re-validation catching a player who un-named their main character after
// readying).
type PrologueClosingReadyChangedPayload struct {
	PlayerID int64 `json:"player_id"`
	Ready    bool  `json:"ready"`
}

// EndgameModeSetPayload is for EventEndgameModeSet.
type EndgameModeSetPayload struct {
	Mode string `json:"mode"`
}

// EndgameVoteCastPayload is for EventEndgameVoteCast.
type EndgameVoteCastPayload struct {
	PlayerID int64  `json:"player_id"`
	Mode     string `json:"mode"`
}

// ── Phase 4c payload types — Shake-Up ────────────────────────────────────────

// ShakeUpStepChangedPayload is for EventShakeUpStepChanged.
type ShakeUpStepChangedPayload struct {
	Category string `json:"category"`
	Step     int16  `json:"step"`
}

// ShakeUpRolledPayload is for EventShakeUpRolled.
type ShakeUpRolledPayload struct {
	PlayerID int64 `json:"player_id"`
	Result   int16 `json:"result"`
	Total    int16 `json:"total"`
}

// ShakeUpSpendOpenedPayload is for EventShakeUpSpendOpened.
type ShakeUpSpendOpenedPayload struct {
	Spend any `json:"spend"` // dbgen.ShakeUpSpend
}

// ShakeUpPickedPayload is for EventShakeUpPicked and EventShakeUpPickWithdrawn. It names who
// has (or no longer has) a pick in the open round and nothing else: a pick is sealed until
// its round resolves (hidden-information rule).
type ShakeUpPickedPayload struct {
	SpendID  int64 `json:"spend_id"`
	Round    int16 `json:"round"`
	PlayerID int64 `json:"player_id"`
}

// ShakeUpPickView is one pick of a resolved round, as everyone sees it. move is the stepper
// the player set; raise and lower are what it commits to, counter what it only answers (up to
// that many raises or lowers, counter_against says which, "" when counter is 0), and spent
// what took effect and was burned. kept is what was offered and never spent.
type ShakeUpPickView struct {
	PlayerID       int64  `json:"player_id"`
	Move           int16  `json:"move"`
	Raise          int16  `json:"raise"`
	Lower          int16  `json:"lower"`
	Counter        int16  `json:"counter"`
	CounterAgainst string `json:"counter_against"`
	Spent          *int16 `json:"spent"`
	Kept           int16  `json:"kept"`
}

// ShakeUpRoundView is a resolved round: where the extra cost stood when it opened and where it
// ended, with every pick revealed. EventShakeUpRoundResolved carries one (plus next_round).
type ShakeUpRoundView struct {
	Round      int16             `json:"round"`
	StartExtra int16             `json:"start_extra"`
	EndExtra   int16             `json:"end_extra"`
	Picks      []ShakeUpPickView `json:"picks"`
}

// ShakeUpRoundResolvedPayload is for EventShakeUpRoundResolved: the revealed round, and whether
// another round opened (otherwise the cost is fixed and the spender pays or abandons).
type ShakeUpRoundResolvedPayload struct {
	SpendID   int64            `json:"spend_id"`
	Round     ShakeUpRoundView `json:"round"`
	NextRound bool             `json:"next_round"`
}

// ShakeUpSpendCommittedPayload is for EventShakeUpSpendCommitted.
type ShakeUpSpendCommittedPayload struct {
	SpendID   int64 `json:"spend_id"`
	FinalCost int16 `json:"final_cost"`
}

// ShakeUpSpendAbandonedPayload is for EventShakeUpSpendAbandoned (ADR-008 —
// the chooser declined, or could not afford, the raised cost; the base and
// every adjuster token stay burned but the mechanical effect never applies).
type ShakeUpSpendAbandonedPayload struct {
	SpendID   int64 `json:"spend_id"`
	FinalCost int16 `json:"final_cost"`
	Forced    bool  `json:"forced"`
}

// ShakeUpEndedPayload is for EventShakeUpEnded.
type ShakeUpEndedPayload struct{}

// SceneSetupDraftPayload is for EventSceneSetupDraft (also reused as the
// CmdSceneSetupDraft body). The server stamps PlayerID from the sending
// client; any value provided by the sender is overwritten. Pointer fields
// distinguish "cleared" (null) from "absent" — though in practice the
// focus client sends the full snapshot every change.
type SceneSetupDraftPayload struct {
	PlayerID       int64   `json:"player_id"`
	HoldingID      *int64  `json:"holding_id"`
	CustomLocation string  `json:"custom_location"`
	TimeElapsed    string  `json:"time_elapsed"`
	TimeNote       string  `json:"time_note"`
	PresentPeerIDs []int64 `json:"present_peer_ids"`
	// Idea is the scene idea the focus player is looking at, one entry per paragraph
	// (Row 1 shows two; an idea whose own words hold a newline stays one entry).
	// IdeaAsset is the asset name inside it that is drawn in italics (IdeaAssetID which
	// asset that is, so the name opens its card) and IdeaPlayerID the
	// player (0 for none) whose name is drawn in their colour. IdeaReroll is whether the
	// focus player has a reroll button, so a copy draws it. Situation is what they have
	// typed so far. A watcher's grey copy draws all of them. All are plain public text:
	// the idea is built from public table data (handler/scene_ideas.go) and the situation
	// is said to the whole table the moment the scene begins, so none may ever carry text
	// that could become a secret. Add a field here AND to the TypeScript SceneSetupDraft,
	// or watchers silently never see it.
	Idea         []string `json:"idea"`
	IdeaAsset    string   `json:"idea_asset"`
	IdeaAssetID  int64    `json:"idea_asset_id"`
	IdeaPlayerID int64    `json:"idea_player_id"`
	IdeaReroll   bool     `json:"idea_reroll"`
	Situation    string   `json:"situation"`
}

// PreparePlanDraftPayload is for EventPreparePlanDraft (also reused as the
// CmdPreparePlanDraft body). The server stamps PlayerID from the sending
// client. PlanType is the plan_type slug the focus player has selected,
// or empty string when nothing is selected (the card was deselected).
// Prep is an opaque per-plan-type snapshot of the prep form's current
// inputs (notes, target IDs, etc.) — its shape is owned by the frontend;
// the server relays it to every client at the table, so it is public: it must never
// carry text that could become a secret. The one thing the server removes is a
// Spread Rumors rumor's text (hub.redactPreparePlanDraft). May be nil when the focus player has only
// highlighted a card but not started filling out the form.
type PreparePlanDraftPayload struct {
	PlayerID int64          `json:"player_id"`
	PlanType string         `json:"plan_type"`
	Prep     map[string]any `json:"prep,omitempty"`
}
