import type { RecordEditable } from '#lib/record/recordEditable.js';
import { apiFetch, keyedPost } from './client';
import type {
	Game,
	Player,
	GamePhase,
	ToneTopic,
	ToneTopicStatus,
	Ranking,
	ProjectedRankings,
	Law,
	Rumor,
	Treaty,
	Truth,
	PlayerActivity,
	LawsRumorsSeen,
	PlanEligibilityResponse,
	PlanType,
} from './types';
import type { PrologueRoundState } from '#lib/prologue/claimApply.js';

/** `key` is the send key: a repeat of a create that landed answers with the table it made. */
export function createTable(key?: string): Promise<{ game: Game; player: Player }> {
	return apiFetch('/tables', keyedPost(undefined, key));
}

export function joinTable(joinCode: string): Promise<{ game: Game; player: Player }> {
	return apiFetch('/tables/join', {
		method: 'POST',
		body: JSON.stringify({ join_code: joinCode }),
	});
}

// Which step of a main-event row the table's title names. Mirrors model.TitleStep.
export type TitleStep =
	'plan' | 'war' | 'arrival' | 'scene' | 'prepare' | 'main_character' | 'ending_vote' | 'row_over';

// RowStateKind names the rulebook step (or pre-step gate) a main-event row
// is currently in. Authoritative — computed server-side from plans, scenes,
// wars, and reveals. See model/row_state.go for the precedence chain.
export type RowStateKind =
	| 'phase_not_main_event'
	| 'await_dice_roll'
	| 'await_endgame_vote'
	| 'await_surrender_claim'
	| 'await_battle_cost'
	| 'await_main_character_choice'
	| 'await_late_arrival'
	| 'await_delay_reveal'
	| 'plan_resolving'
	| 'plan_pending'
	| 'await_demand_counter'
	| 'await_demand_draft_pick'
	| 'await_demand_leverage'
	| 'await_demand_retarget'
	| 'await_plan_reaim'
	| 'await_festivity_guest_turn'
	| 'await_festivity_challenge_response'
	| 'await_duel_staking'
	| 'await_duel_bout'
	| 'await_take_consent'
	| 'await_question_answer'
	| 'liaise_resolving'
	| 'await_courtier_response'
	| 'await_introductions_marginalia'
	| 'await_chronicle_choices'
	| 'await_counter_propaganda'
	| 'finale_row_complete'
	| 'scene_active'
	| 'post_scene_action'
	| 'scene_setting';

/** Where a turn scene in play stands (DECISIONS, "Who the scene waits on"). The lists are
 *  players other than the scene's owner. Mirrors model.SceneTurn. */
export interface SceneTurn {
	/** Those with a character in the scene. */
	cast: number[];
	/** A character in the scene is still nobody's. */
	character_free: boolean;
	nothing_to_add: number[];
	/** Those without a character who sat this one out, while one is free. */
	sitting_out: number[];
	/** Ending the scene is the owner's next move. */
	everyone_done: boolean;
	/** A character is free and every player without one has sat out. */
	nobody_playing: boolean;
}

/** A delayed newcomer whose row has come. Mirrors model.RowLateArrival. */
export interface RowLateArrival {
	id: number;
	name: string;
	/** Whose newcomer they are: who describes them. */
	player_id: number;
	/** The introduction they were delayed on, whose Make Demands may give them to someone else. */
	origin_plan_id: number;
}

export interface RowState {
	kind: RowStateKind;
	/** The newcomer the row is held on. Set with `await_late_arrival`. */
	late_arrival?: RowLateArrival;
	plan_id?: number | null;
	/** The type of the plan named by `plan_id`. Set with `await_delay_reveal` only. */
	vote_plan_type?: PlanType | null;
	scene_id?: number | null;
	/** Set with `scene_active` on a turn scene: what its buttons are drawn from. */
	scene_turn?: SceneTurn;
	war_id?: number | null;
	claim_id?: number | null;
	roll_id?: number | null;
	/** The full, server-authoritative set of players whose action the row is
	 *  blocked on — for every actor-naming kind, including the generic
	 *  plan_resolving / plan_pending case (the resolving plan's preparer) and the
	 *  single- and multi-actor sub-phase gates. Read directly; there is no
	 *  client-side preparer/focus proxy. Absent only for kinds with no actor. */
	acting_player_ids?: number[] | null;
	/** The part of `acting_player_ids` acting under a Make Demands draw: a stand-in in the
	 *  preparer's seat, or the winner who still owes the demand's target or leverage choice.
	 *  `demanded_from_id` is that plan's preparer. Set by the server where the substitution
	 *  is made; the client only draws it. Absent when nobody acts under a demand. */
	demanded_player_ids?: number[] | null;
	demanded_from_id?: number | null;
	/** Which step of the row the table's title names ("Row 6 · Scene", "Row 6 · Prepare").
	 *  Set on every main-event state. Decided server-side (setRowTitle), so the profile
	 *  list's `title_step` and the title bar cannot disagree. See #lib/table/tableTitle. */
	title_step?: TitleStep;
	/** The plan the title names, with the step `plan` only. */
	title_plan_type?: PlanType | null;
	/** The plan that one is resolving inside (a festivity around its duel). */
	title_outer_plan_type?: PlanType | null;
	/** The server's answer to "may a main character be replaced now?" (the scene states
	 *  and the plan step after them). Absent means closed. */
	main_character_swap_open?: boolean;
	/** What the focus player may prepare, with `post_scene_action`: the whole of what the plan
	 *  rows draw, so the step is drawn at once. Absent when the server could not read it; the
	 *  panel then asks for it (getPlanEligibility). */
	plan_eligibility?: PlanEligibilityResponse;
}

// Full game state including phase-specific data.
export function getGameState(id: string | number): Promise<{
	game: Game;
	players: Player[];
	tone_topics?: ToneTopic[];
	rankings?: Ranking[];
	/** The After board for the Rankings sheet. Absent when that read failed
	 *  (keep what you had); null when no update is ahead. */
	projected_rankings?: ProjectedRankings | null;
	laws?: Law[];
	/** Agreed peace terms, shown under the laws. Best-effort server-side. */
	treaties?: Treaty[];
	truths?: Truth[];
	rumors?: Rumor[];
	/** What this player may edit on the record now (#lib/record/recordEditable). Best-effort
	 *  server-side: absent means keep what you had. */
	record_editable?: RecordEditable;
	/** The viewer's own markers for the "new" dots on Laws and Rumors. Best-effort
	 *  server-side, so absent if that one query failed. */
	laws_rumors_seen?: LawsRumorsSeen;
	/** The first player still to claim in the open Prologue round. Kept for old clients: the
	 *  Prologue's own view reads the round state from its sheets and events instead. */
	current_prologue_player_id?: number | null;
	/** The open Prologue round and who still has to claim in it, in the shape the sheets and the
	 *  turn event carry (`PrologueRoundState`). Present while the Prologue's choosing is open.
	 *  The table page keeps it for the title bar ("Prologue · Round 2") from the first paint. */
	prologue_round_state?: PrologueRoundState;
	/** Authoritative row-state in main_event phase. Absent in other phases. */
	row_state?: RowState;
	/** Presence + reminder summary per seat. Best-effort server-side, so
	 *  absent if that one query failed. */
	player_activity?: PlayerActivity[];
	/** Until when a secret written now can be revised ("Row 3", "the Shake-Up"), for the
	 *  write field to print; null when no limit is stated. */
	secret_revisable_until?: string | null;
}> {
	return apiFetch(`/tables/${id}/state`);
}

/** Records that this player has the table on screen. Fire-and-forget: called
 *  on mount and whenever the tab becomes visible again, throttled client-side
 *  (see the table page) and again server-side to at most one write an hour.
 *  `timeZone` is the browser's IANA zone, which reminders' quiet hours are kept
 *  in; the server writes it only when it has changed. */
export function touchActivity(gameID: string | number, timeZone: string): Promise<void> {
	return apiFetch(`/tables/${gameID}/activity`, {
		method: 'POST',
		body: JSON.stringify({ time_zone: timeZone }),
	});
}

/** What the bell's sheet asks for: a mute of 3, 7 or 21 days from now, or none. */
export type MuteChange = { days: 3 | 7 | 21 } | { unmute: true };

/** Mutes this table's reminders, or ends the mute. Returns when the mute ends,
 *  null if there is none. */
export function setReminderMute(gameID: string | number, change: MuteChange): Promise<{ muted_until: string | null }> {
	return apiFetch(`/tables/${gameID}/reminder-mute`, {
		method: 'POST',
		body: JSON.stringify(change),
	});
}

/** What the profile's row can ask about one table's reminders: a mute or
 *  Unmute from the bell, or "Restart reminders" once the last has gone. */
export type ReminderChange = MuteChange | { restart: true };

/** Sends a change to this table's reminders. Returns when its mute ends, null
 *  if there is none. A restart that finds nothing to restart succeeds too. */
export function changeReminders(
	gameID: string | number,
	change: ReminderChange,
): Promise<{ muted_until: string | null }> {
	if ('restart' in change) return apiFetch(`/tables/${gameID}/reminder-restart`, { method: 'POST' });
	return setReminderMute(gameID, change);
}

// ── Phase Transitions ────────────────────────────────────────────────────────

export function startPrologue(gameID: string | number): Promise<{ phase: GamePhase }> {
	return apiFetch(`/tables/${gameID}/start-prologue`, { method: 'POST' });
}

// ── Tone Setting ─────────────────────────────────────────────────────────────

export function listToneTopics(gameID: string | number): Promise<{ topics: ToneTopic[] }> {
	return apiFetch(`/tables/${gameID}/tone`);
}

/** A tone write's answer: the writer's own view of the topic afterwards, so
 *  their client takes it from there and never fetches for its own write. */
export interface ToneWriteResult {
	topic_id: number;
	/** The tile. */
	status: ToneTopicStatus;
	own_status: ToneTopicStatus;
	floor_status: ToneTopicStatus;
	rev?: number;
}

/** Stores the caller's OWN setting for a topic (the server never refuses a level
 *  for being low: the tile is the strictest of everyone's). */
export function updateToneTopic(
	gameID: string | number,
	topicID: number,
	status: ToneTopicStatus,
): Promise<ToneWriteResult> {
	return apiFetch(`/tables/${gameID}/tone/${topicID}`, {
		method: 'PUT',
		body: JSON.stringify({ status }),
	});
}

export function addToneTopic(gameID: string | number, topic: string): Promise<{ topic: ToneTopic }> {
	return apiFetch(`/tables/${gameID}/tone`, {
		method: 'POST',
		body: JSON.stringify({ topic }),
	});
}

// ── Rankings ─────────────────────────────────────────────────────────────────

/** The current board and, while a ranking update is ahead, the board it leaves.
 *  `projected_rankings` is absent from a server that predates it: read that as
 *  no update ahead. */
export function getRankings(gameID: string | number): Promise<{
	rankings: Ranking[];
	projected_rankings?: ProjectedRankings | null;
}> {
	return apiFetch(`/tables/${gameID}/rankings`);
}
