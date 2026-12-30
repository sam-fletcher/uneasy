// api/types.ts — shared type definitions for the typed API client.
// Split out of the former monolithic api.ts. Domain modules import these;
// the barrel (index.ts) re-exports everything for `#lib/api` consumers.

export type GamePhase = 'lobby' | 'prologue' | 'main_event' | 'shake_up' | 'ended';
export type ToneTopicStatus = 'default' | 'include' | 'avoid_detail' | 'never';
export type RankingCategory = 'power' | 'knowledge' | 'esteem';
export type AssetType = 'peer' | 'holding' | 'artifact' | 'resource';

export interface Account {
	id: number;
	username: string;
	email: string | null;
	/** False only for an account that switched its reminders and pings off, when
	 *  there was one switch for the whole account, and has not turned a device on
	 *  since: saving a device sets it true, and nothing sets it false. */
	notifications_on: boolean;
	/** False for an account made with a passkey and no password. */
	has_password: boolean;
	/** Base64url VAPID public key for pushManager.subscribe; empty string if
	 *  the server has no VAPID keys configured (unset in dev by default). */
	vapid_public_key: string;
	/** The SHA-256, in lowercase hex, of each push endpoint saved for this account
	 *  (GET /api/accounts/me). Missing from an older server, which is unknown, not none. */
	push_devices?: string[];
}

/** One of the account's passkeys, as Profile lists it. A site can't learn
 *  the device's name, so a passkey is known by its dates. */
export interface Passkey {
	id: number;
	created_at: string;
	/** Null until the passkey first logs in after being made. */
	last_used_at: string | null;
}

/** One roster entry on a profile-page table card. */
export interface MyTablePlayer {
	id: number;
	display_name: string;
	token_color: string | null;
	seat_order: number | null;
	/** Account-level WebSocket presence: they have *some* table open now. */
	online: boolean;
}

export interface MyTable {
	game_id: number;
	join_code: string;
	is_facilitator: boolean;
	joined_at: string;
	phase: GamePhase;
	/** The viewer's own player id in this game. */
	player_id: number;
	/** The fields below, with `phase`, are what the table's title is built from
	 *  (#lib/table/tableTitle). The server sends them so a profile row can say the same
	 *  words the table's own title bar does. `current_row`, `prologue_ranking_step`
	 *  and `shake_up_category` are plain reads of the games row; the server works
	 *  the rest out. */
	current_row: number;
	/** Which step of the row the table's title names, "" outside the Main Event. Decided
	 *  server-side (setRowTitle), as are the two fields below. Absent on a list cached by
	 *  an older build. */
	title_step?: TitleStep | '';
	/** The plan the title names, with the step `plan` only. */
	plan_type: PlanType | null;
	/** The plan that one is resolving inside (a festivity around its duel). */
	outer_plan_type?: PlanType | null;
	/** The open Prologue round (1–3) while the choosing is under way, so the title reads
	 *  "Prologue · Round 2"; 0 or absent otherwise. Decided server-side, from the claim counts. */
	prologue_round?: number;
	prologue_ranking_step: PrologueRankingStep | null;
	shake_up_category: string | null;
	/** Full roster in join order — the facilitator is always first. */
	players: MyTablePlayer[];
	/** Players whose action the game is blocked on (empty when ended). */
	waiting_on_player_ids: number[];
	/** Chat posts the viewer hasn't read, by the same rule as the in-game
	 *  badge (isUnreadPost in #lib/chat/chatFeed) — the server mirrors it in
	 *  CountUnreadPostsByAccount. Independent of waiting_on_player_ids: "the
	 *  table has been talking", not "you owe a move". */
	unread_count: number;
	/** When this player's mute of this table ends, null if it isn't muted. Set
	 *  from the row's bell; it also ends when they make a move there. The others
	 *  learn it only as the next reminder's time (PlayerActivity). */
	reminder_muted_until: string | null;
	/** The wait has had its last reminder (the fifth has counted), so this
	 *  table sends nothing more about it until the player restarts them from the
	 *  row. False while a mute runs, which the bell shows instead. */
	reminder_exhausted: boolean;
	/** Nobody has moved or posted in chat for a long while and the game hasn't
	 *  ended. The server decides (ListGamesWithActivity); the client never
	 *  compares dates. Absent on a list cached by an older build. */
	archived: boolean;
}

export interface Game {
	id: number;
	join_code: string;
	created_at: string;
	facilitator_id: number | null;
	phase: GamePhase;
	current_row: number;
	focus_player_id: number | null;
	ending_mode: string | null;
	dummy_token_mode: string;
	prologue_ranking_step: PrologueRankingStep | null;
	shake_up_category: string | null;
	shake_up_step: number | null;
	/**
	 * Set true the first time a `monarch` title is claimed (Prologue or Shake
	 * Up) and never flips back (ADR-007). The load-bearing gate for the monarch
	 * role and the crown UI: while false, no monarch exists and no crown renders.
	 */
	throne_established: boolean;
}

/** NULL while the three rounds are claimed; 'closing' once the last claim has ranked everyone by points. */
export type PrologueRankingStep = 'closing';

export type PrologueSheetType = 'titles' | 'hailing_from' | 'laws_rumors';

export interface PrologueCard {
	suit: 'C' | 'D' | 'S' | 'H';
	value: string;
}

export interface PrologueChoice {
	name: string;
	/**
	 * The tile's fixed id: never shown, never renamed, unique within its sheet.
	 * Claims are matched on it, so a tile's name and cards may change freely. On
	 * the titles sheet it is also the stable title id (ADR-007).
	 */
	id: string;
	/** On the Laws & Rumors sheet: what the tile writes into the public record. Absent elsewhere. */
	kind?: 'law' | 'rumor';
	description: string;
	cards: [PrologueCard, PrologueCard];
}

export interface PrologueSheet {
	type: PrologueSheetType;
	display_name: string;
	choice_asset_type: 'Artifact' | 'Holding' | 'Resource';
	choices: PrologueChoice[];
}

export interface PrologueClaim {
	/** The claim's own row id. It grows with time, so it orders claims within a round. */
	id: number;
	sheet_type: PrologueSheetType;
	/** The claimed tile's fixed id (PrologueChoice.id): what a claim is matched to its tile on. */
	tile_id: string;
	player_id: number;
	turn_number: number;
}

export interface PlayerCardRow {
	id: number;
	game_id: number;
	player_id: number;
	card_suit: 'C' | 'D' | 'S' | 'H';
	card_value: string;
	/** The round the card last changed hands in, made or taken. Null for a card from before
	 *  rounds were recorded, which reads as an earlier round. */
	moved_round?: number | null;
	/** True when the holder took the card's asset; false when they made it. */
	moved_by_take?: boolean;
	/** The claim that brought the card to its holder (PrologueClaim.id). Null for a card from
	 *  before claims were recorded: it reads as the earliest. */
	moved_choice_id?: number | null;
	/** The track a peer (a heart) serves on, picked by whoever gained it. Sealed until the end of
	 *  the round it was picked in: another player's row has none (null) until then, and a broadcast
	 *  never carries it, so a client keeps the one it already holds for its own (applyCards). Null
	 *  for any card that is not a peer, and for a peer gained before tracks were kept. */
	peer_track?: 'power' | 'knowledge' | 'esteem' | null;
}

export interface Player {
	id: number;
	game_id: number;
	account_id: number;
	display_name: string;
	joined_at: string;
	is_facilitator: boolean;
	token_color: string | null;
	seat_order: number | null;
}

export interface ToneTopic {
	id: number;
	game_id: number;
	topic: string;
	status: ToneTopicStatus;
	/** The topic's revision (migration 068): drawn when it is added and again
	 *  whenever its status really changes. A bare counter that carries nothing
	 *  about who changed it: tones are anonymous. Above the viewer's
	 *  `LawsRumorsSeen.tones` marker means "changed since you looked". Absent
	 *  from a server that predates it: read that as 0. */
	rev?: number;
	/** The viewer's own setting. `status` above is the TILE, the strictest setting
	 *  anyone at the table holds (migration 072); this and `floor_status` are this
	 *  viewer's view of it, and the server sends nothing else about anyone's
	 *  setting. Absent (an older server, a topic just added): read as `default`. */
	own_status?: ToneTopicStatus;
	/** The strictest setting among everyone else: the lowest the viewer can take
	 *  the tile to. At a two-player table that is the other player's setting. */
	floor_status?: ToneTopicStatus;
}

export interface Ranking {
	id: number;
	game_id: number;
	player_id: number | null;
	category: RankingCategory;
	rank: number;
}

/** One player's move on one track at the next ranking update, against the board
 *  as it stands. Places count among real players only, so a climb over a dummy
 *  is one. A player who holds is not listed. */
export interface RankMove {
	player_id: number;
	category: RankingCategory;
	mark: 'up' | 'down';
	/** Places; 2 or more draws the double arrow. */
	shift: number;
}

/** The board the next ranking update leaves, from the plans already prepared.
 *  Game-wide: every seat is sent the same one, beside the current rankings.
 *  Null (or absent, from a server that predates it) once no update is ahead. */
export interface ProjectedRankings {
	after_row: number;
	rankings: Ranking[];
	moves: RankMove[];
}

export interface Marginalium {
	id: number;
	asset_id: number;
	position: number;
	text: string;
	is_torn: boolean;
	torn_at: string | null;
	torn_by_id: number | null;
	/**
	 * Stable title id stamped at claim time when this marginalia embodies a
	 * claimed title (ADR-007), e.g. "monarch", "true_heir". Null for ordinary
	 * marginalia. Immutable after claim. Drives the line-of-succession crown UI.
	 */
	title: string | null;
}

export interface Asset {
	id: number;
	game_id: number;
	owner_id: number;
	creator_id: number;
	asset_type: AssetType;
	name: string;
	is_main_character: boolean;
	is_leveraged: boolean;
	is_destroyed: boolean;
	created_at: string;
	destroyed_at: string | null;
	// Set only for prologue-created assets — the card that makes/takes this
	// asset (Session 2 of the choosing redesign; drives the steal preview).
	linked_card_suit: string | null;
	linked_card_value: string | null;
	// Enriched by the API — always present in list/create/update responses.
	marginalia: Marginalium[];
	// Total secrets on the asset (existence), public to every player. The
	// content stays gated; the viewer derives how many they can read from the
	// visible-secrets list and treats the remainder as hidden.
	secret_count: number;
}

/** Peace terms every active participant agreed to, kept on the Laws tab (migration
 *  061). Not a law: no one may edit it and a decree can't amend it. Worked out on
 *  the server from an accepted peace proposal and the votes that accepted it. */
export interface Treaty {
	/** The accepted peace proposal's id. */
	id: number;
	war_id: number;
	/** The war's origin plan, which names the war (warName in #lib/war/warText). */
	origin_plan_id: number;
	/** The proposer's words. */
	terms: string;
	/** The row the war ended on (not the origin plan's, which is when it began). A
	 *  tab left open across a deploy, or an older broadcast, has none. */
	ended_at_row?: number | null;
	/** Drawn when the proposal was accepted, from the same sequence as a law's,
	 *  so a treaty is "new" against the viewer's laws marker exactly as a law is. */
	rev: number;
	resolved_at: string | null;
	/** Player ids of everyone who agreed, the proposer included. */
	agreed_by: number[];
}

export interface Law {
	id: number;
	game_id: number;
	text: string;
	addendum: string | null;
	origin_plan_id: number | null;
	signatory_id: number | null;
	created_at: string;
	is_active: boolean;
	display_order: number;
	/** Revision: drawn when the law is created and again on every edit, so "newer
	 *  than your marker" means created or edited since you looked. Compared with
	 *  the viewer's marker by #lib/record/lawsRumorsSeen; never shown. */
	rev: number;
}

export interface Rumor {
	id: number;
	game_id: number;
	text: string;
	target_asset_id: number | null;
	origin_plan_id: number | null;
	source_player_id: number | null;
	is_active: boolean;
	created_at: string;
	display_order: number;
	/** See Law.rev. It carries nothing about who wrote or last edited the rumor:
	 *  a hidden source stays null in `source_player_id`, and the typer the server
	 *  stores is never sent (#lib/record/recordEditable says what you may edit). */
	rev: number;
}

/** A truth known to the table: what a Seek Answers preparer learned before the roll,
 *  a declared truth, or a truthful answer with its question (owner's ruling,
 *  2026-12-13), or Spread Propaganda's "The changes society undergoes" (owner,
 *  2026-12-25). The Rumors tab lists them after the rumors, in a group of their own.
 *  Public, and edited only by whoever typed it, until the next row. */
export interface Truth {
	id: number;
	game_id: number;
	origin_plan_id: number;
	/** The question answered; null unless this is a truthful answer. */
	question: string | null;
	/** The declared truth, or the answer. */
	text: string;
	created_at: string;
	/** See Law.rev. Compared with the rumors marker. */
	rev: number;
}

/** The viewer's own "new" markers: the highest `rev` of each list they have
 *  seen. Private to them — mirrors `last_read_post_id` for chat. */
export interface LawsRumorsSeen {
	laws: number;
	rumors: number;
	/** The last rank update the viewer has seen, named by the row it falls after
	 *  (0 for the Prologue's, then 4, 8, 12); null when they have seen none. Absent
	 *  from a server that predates the podium's dot: read that as "no dot", never
	 *  as null (see #lib/record/rankingsSheet). */
	rankings?: number | null;
	/** The highest tone revision the viewer has seen (migration 068), the Tones
	 *  row's dot. Absent from a server that predates it: read that as "no dot". */
	tones?: number;
}

export interface Secret {
	id: number;
	asset_id: number;
	author_id: number;
	text: string;
	is_revealed: boolean;
	revealed_at: string | null;
	created_at: string;
	/** True on your own secret while you may still revise it, as the server rules it: you
	 *  can't tell from here whether anyone else has learned it. Sent with the visible secrets. */
	revisable?: boolean;
}

/**
 * One entry in the unified chat feed. Two shapes:
 *
 * - **Player message**: `author_id != null`, `system_code == null`,
 *   `severity == 0`. Always shown regardless of severity threshold.
 * - **System post**: `author_id == null`, `system_code != null`, `severity > 0`.
 *   Severity is an integer scale (see SEVERITY in lib/chat/severity.ts);
 *   `system_code` identifies the event class (`row.advanced`,
 *   `scene.started`, `plan.prepared`, etc.) and indexes the schema of
 *   `system_data`.
 */
export interface ChatPost {
	id: number;
	game_id: number;
	row_number: number | null;
	plan_id: number | null;
	scene_id: number | null;
	author_id: number | null;
	body: string;
	created_at: string;
	severity: number;
	system_code: string | null;
	system_data: unknown;
	/** Asset the author is speaking as for this message; null = OOC / system. */
	speaking_as_asset_id: number | null;
	/**
	 * How a peer's post reads (owner, 2026-12-05): "says" is quoted, "does" is an
	 * action that begins with the peer's name. Null for table-talk, every post
	 * from before, and a peer post sent without one (rendered as a plain
	 * in-character post). Optional here because a fixture or an old cache need not
	 * carry it.
	 */
	voice?: 'says' | 'does' | null;
	/** Set by an edit, and by a delete (catch-up finds both by it). */
	edited_at?: string | null;
	/** The window the message was written in; it can be edited or deleted while the game is still in it
	 *  (#lib/chat/chatEdit `chatWindowOf`). Null or absent: no window, so no delete. */
	chat_window?: number | null;
	/** Set when its author deleted it: the words, voice, persona and mentions are gone, and the feed
	 *  draws a faint "alice deleted a message" in its place. */
	deleted_at?: string | null;
	/** The players this post pings, as the server resolved its tokens: always an
	 *  array on a live post. A body carries `<@p:ID>` (a player) and `<@a:ID>` (a
	 *  peer) tokens; see #lib/chat/chatMentions. */
	mentioned_player_ids?: number[];
	/** The request id a player's post was sent with: on the live message and the POST's answer, and
	 *  in a list on the reader's own posts only (#lib/chat/chatOutbox). */
	request_id?: string;
}

/**
 * The envelope every GET /tables/{id}/posts mode returns (Chat Overhaul
 * Phase 1b). `posts` is chronological (oldest → newest). `has_more_after`
 * is only meaningful for `around` windows — the other modes' caller already
 * knows whether they're at the live edge.
 */
export interface PostWindow {
	posts: ChatPost[];
	has_more_before: boolean;
	has_more_after: boolean;
	last_read_post_id: number;
	/**
	 * The server's clock, read before the posts were: the default and `after`
	 * modes only, and absent from a server that predates it. A client keeps it
	 * and sends it back as `edited_since` on its next catch-up. It is the
	 * server's own time, never compared with the client's clock.
	 */
	server_time?: string;
	/** `after` with `edited_since`: the posts from `edited_from` up to `after`
	 *  that were edited since then (see chatFeed `reconnectResync`). */
	edited_posts?: ChatPost[];
	/** True when `edited_posts` was cut short: re-window instead of merging. */
	edited_has_more?: boolean;
}

export interface SceneEntry {
	id: number;
	game_id: number;
	row_number: number;
	author_id: number;
	body: string;
	created_at: string;
}

export type RollStage = 'decide_vote' | 'voting' | 'leverage' | 'resolved';

/** What followed a resolved Shake-Up roll: the next player's roll, or the spending and who starts it. */
export interface ShakeUpNext {
	player_id: number;
	spending: boolean;
}

export interface DiceRoll {
	id: number;
	game_id: number;
	plan_id: number | null;
	row_number: number | null;
	is_shake_up: boolean;
	actor_id: number;
	difficulty: number;
	adjusted_difficulty: number | null;
	result: number | null;
	outcome: 'make' | 'mar' | null;
	stage: RollStage;
	created_at: string;
	resolved_at: string | null;
	// Set only on shake-up rolls (esteem/knowledge/power); null otherwise.
	shake_up_category: 'esteem' | 'knowledge' | 'power' | null;
	/** Set by the page, never sent: this roll is on screen as it was announced or cast, and its dice,
	 *  votes and players have not been read yet. Any read of the roll replaces it, and clears this. */
	unread?: boolean;
}

export interface DiceRollDie {
	id: number;
	roll_id: number;
	player_id: number;
	is_interference: boolean;
	leveraged_asset_id: number | null;
	face: number | null;
	is_cancelled: boolean;
	cancelled_by_die_id: number | null;
}

/**
 * A vote view as returned by GET /rolls and /rolls/active. During the
 * voting stage, other players' vote values are server-redacted and the
 * `vote` field is omitted (`voted` is true regardless).
 */
export interface VoteView {
	roll_id: number;
	player_id: number;
	voted: true;
	vote?: 1 | -1;
}

export type RollIntent = 'aid' | 'interfere';

export interface RollParticipant {
	roll_id: number;
	player_id: number;
	intent: RollIntent | null;
	is_ready: boolean;
}

export type PlanType =
	| 'exchange_courtiers'
	| 'make_introductions'
	| 'spread_propaganda'
	| 'make_demands'
	| 'propose_decree'
	| 'make_war'
	| 'seek_answers'
	| 'chronicle_histories'
	| 'clandestinely_liaise'
	| 'spread_rumors'
	| 'propose_duel'
	| 'host_festivity';

export interface Plan {
	id: number;
	game_id: number;
	plan_type: PlanType;
	category: RankingCategory;
	preparer_id: number;
	target_player_id: number | null;
	target_asset_id: number | null;
	/** Null while a variable-delay plan (Make War / Clandestinely Liaise) is
	 *  awaiting its simultaneous delay reveal. The reveal closing assigns the
	 *  real row and broadcasts plan.prepared again. */
	row_number: number | null;
	row_order: number;
	prepared_at_row: number;
	/** 'cancelled' means the plan NEVER CAME TOGETHER — a delay reveal landed
	 *  past row 13 with no Explosive Finale slot to collapse onto. Nobody
	 *  cancels plans: there is no unprepare route and no UI for one. Player-
	 *  facing copy says "fell through" (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §6);
	 *  the value keeps the DB's word. Such a plan has row_number null, so it
	 *  never renders on the Public Record. */
	status: 'pending' | 'resolving' | 'resolved' | 'cancelled';
	result: 'make' | 'mar' | null;
	resolved_at: string | null;
	preparation_notes: string | null;
	resolution_data: string | null;
	/** Set on a Make Demands plan to point at the plan being demanded against. */
	targeted_plan_id: number | null;
	/** True for the one plan an Explosive Finale let this preparer clamp onto
	 *  row 13 — set either at preparation or by an overflowing delay reveal
	 *  collapsing onto 13. It IS the slot accounting: a player's Finale plan is
	 *  spent iff they hold one of these that hasn't fallen through. */
	is_finale_bonus: boolean;
}

/** A token placed on a plan's shield, slimmed to what the prep grid needs.
 *  One per (plan_type, player); cleared per-category at ranking updates. */
export interface PlanToken {
	plan_type: PlanType;
	player_id: number;
}

/** One entry in ResolutionData.make_mar_choices. Mirrors game.Choice
 * (uneasy/game/plan.go). Entries from the generic POST /make-choice
 * endpoint leave player_id null; per-plan handlers (Chronicle) set it. */
export interface Choice {
	player_id?: number | null;
	option: string;
}

/** One player's keep-secret submission in Clandestinely Liaise's
 * "Secrets We Keep" phase. Mirrors game.KeptSecret. */
export interface KeptSecret {
	player_id: number;
	asset_id: number;
}

// Per-plan typed resolution_data views. Each plan's view lives in
// #lib/plans/resolutionData/<name>.ts and is re-exported here so the
// shared ResolutionData interface can reference it.
export type { LiaiseResolutionData } from '#lib/plans/resolutionData/liaise.js';
import type { TitleStep } from './tables';
import type { LiaiseResolutionData } from '#lib/plans/resolutionData/liaise.js';
export type { SpreadPropagandaResolutionData } from '#lib/plans/resolutionData/spread_propaganda.js';
import type { SpreadPropagandaResolutionData } from '#lib/plans/resolutionData/spread_propaganda.js';
export type { SpreadRumorsResolutionData } from '#lib/plans/resolutionData/spread_rumors.js';
import type { SpreadRumorsResolutionData } from '#lib/plans/resolutionData/spread_rumors.js';
export type { MakeDemandsResolutionData } from '#lib/plans/resolutionData/make_demands.js';
import type { MakeDemandsResolutionData } from '#lib/plans/resolutionData/make_demands.js';
export type { ProposeDecreeResolutionData } from '#lib/plans/resolutionData/propose_decree.js';
import type { ProposeDecreeResolutionData } from '#lib/plans/resolutionData/propose_decree.js';
export type { MakeIntroductionsResolutionData, DraftPeer } from '#lib/plans/resolutionData/make_introductions.js';
import type { MakeIntroductionsResolutionData } from '#lib/plans/resolutionData/make_introductions.js';
export type { ExchangeCourtiersResolutionData } from '#lib/plans/resolutionData/exchange_courtiers.js';
import type { ExchangeCourtiersResolutionData } from '#lib/plans/resolutionData/exchange_courtiers.js';
export type { ChronicleHistoriesResolutionData } from '#lib/plans/resolutionData/chronicle_histories.js';
import type { ChronicleHistoriesResolutionData } from '#lib/plans/resolutionData/chronicle_histories.js';
export type { DuelResolutionData } from '#lib/plans/resolutionData/propose_duel.js';
import type { DuelResolutionData } from '#lib/plans/resolutionData/propose_duel.js';
export type { MakeWarResolutionData } from '#lib/plans/resolutionData/make_war.js';
import type { MakeWarResolutionData } from '#lib/plans/resolutionData/make_war.js';
export type { FestivityResolutionData } from '#lib/plans/resolutionData/host_festivity.js';
import type { FestivityResolutionData } from '#lib/plans/resolutionData/host_festivity.js';
export type { SeekAnswersResolutionData } from '#lib/plans/resolutionData/seek_answers.js';
import type { SeekAnswersResolutionData } from '#lib/plans/resolutionData/seek_answers.js';

/** Mirrors game.ResolutionData (uneasy/game/plan.go). All fields optional —
 * only the ones relevant to a given plan type are populated. */
export interface ResolutionData {
	// ── Exchange Courtiers ──
	// All EC-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/exchange_courtiers.ts.
	exchange_courtiers?: ExchangeCourtiersResolutionData;

	// ── Make Introductions ──
	// All MI-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/make_introductions.ts.
	make_introductions?: MakeIntroductionsResolutionData;

	// ── Seek Answers ──
	// Tracks flawed resources (once-per-asset) and the mar self-flaw penalty;
	// see #lib/plans/resolutionData/seek_answers.ts.
	seek_answers?: SeekAnswersResolutionData;

	// ── Spread Propaganda ──
	// All SP-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/spread_propaganda.ts. Read via
	// parseSpreadPropagandaData(plan) for an ergonomic always-non-nil view.
	spread_propaganda?: SpreadPropagandaResolutionData;

	// ── Make/Mar choices ──
	// Written by POST /api/plans/:id/make-choice and by per-plan handlers
	// (e.g. Chronicle) for per-player make/mar entries. Plan-specific
	// pre-roll state belongs on per-plan typed fields, not here.
	//
	// Entries from the generic endpoint have player_id == null. Per-plan
	// handlers (Chronicle) set player_id to the submitting player.
	make_mar_choices?: Choice[];
	/** A player posted the make-choice, even with no picks. make_mar_choices is
	 *  omitted when empty, so read the commit through choicesCommitted(). */
	choice_submitted?: boolean;
	/** The server applied a forced outcome itself when the dice landed. */
	choice_auto_applied?: boolean;

	// ── Spread Rumors ──
	// All SR-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/spread_rumors.ts.
	spread_rumors?: SpreadRumorsResolutionData;

	// ── Chronicle Histories ──
	// All CH-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/chronicle_histories.ts.
	chronicle_histories?: ChronicleHistoriesResolutionData;

	// ── Propose Decree ──
	// All PD-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/propose_decree.ts.
	propose_decree?: ProposeDecreeResolutionData;

	// ── Clandestinely Liaise ──
	// All Liaise-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/liaise.ts. Read via parseLiaiseData(plan)
	// for an ergonomic always-non-nil view.
	liaise?: LiaiseResolutionData;

	// ── Propose Duel ──
	// All duel-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/propose_duel.ts.
	duel?: DuelResolutionData;

	// ── Host Festivity ──
	// All HF-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/host_festivity.ts.
	festivity?: FestivityResolutionData;

	// ── Make War ──
	// All MW-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/make_war.ts.
	make_war?: MakeWarResolutionData;

	// ── Make Demands ──
	// All MD-specific state lives on the nested struct; see
	// #lib/plans/resolutionData/make_demands.ts.
	make_demands?: MakeDemandsResolutionData;

	// ── Make Demands, on the TARGET plan ──
	// These two ride the top level rather than the nested struct because they
	// live on the plan being demanded against, which can be any type. Each
	// records that the winner of a pre-roll demand option has made their call,
	// which is what stops blocking the target plan's roll. Both are needed
	// because the "do nothing" outcome of each option — leverage none of the
	// preparer's assets, keep the target where it is — is indistinguishable from
	// not having acted yet. Mirrors game.ResolutionData (uneasy/game/plan.go).
	demand_leverage_finalized?: boolean;
	demand_retarget_finalized?: boolean;

	/** Set when the plan's prepare-time target no longer stands at resolution and
	 *  its preparer owes a new one (handler/plan_reaim.go). While `owed`, every
	 *  other plan route is refused server-side. `reason` is plain text. */
	reaim?: { owed: boolean; reason?: string };
}

/** Response shape from GET /api/plans/:id. */
export interface PlanDetail {
	plan: Plan;
	difficulty: number;
	resolution_data: ResolutionData;
}

/** One plan the focus player may prepare (PlanEligibilityResponse). */
export interface EligiblePlan {
	plan_type: PlanType;
	category: RankingCategory;
	delay: number;
	target_row: number;
	/** True when preparing this plan would spend the player's one Explosive
	 *  Finale plan — `target_row` already reads 13, clamped from its natural
	 *  row. Drives the orange tile + the prep-form banner
	 *  (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §7). Never set for Make War /
	 *  Clandestinely Liaise: they report target_row -1, and whether they
	 *  overflow is decided by their delay reveal, not at prep time. */
	finale_bonus: boolean;
	/** What preparing this plan does to the player's rank on its track at the
	 *  NEXT ranking update: climbs, falls even so, or holds where they would
	 *  otherwise have fallen. '' for nothing worth marking, and always '' once no
	 *  update is ahead (row 13). Worked out by the server. */
	rank_mark: RankMark;
	/** How many places `rank_mark` climbs or falls (the double arrow, the name). */
	rank_shift: number;
}

export type RankMark = '' | 'up' | 'down' | 'hold';

/** Why a plan can't be picked. The client words each one (planRows.ts). */
export type IneligibleCode =
	'cant_fit' | 'blocked' | 'prepared' | 'no_target' | 'censured' | 'attempted' | 'no_peers' | 'unranked';

export interface IneligiblePlan {
	plan_type: PlanType;
	category: RankingCategory;
	/** What the client words; `reason` is the developer sentence for logs. */
	code: IneligibleCode;
	reason: string;
}

/** GET /api/tables/:id/plan-eligibility, and the same answers on the row state (`plan_eligibility`). */
export interface PlanEligibilityResponse {
	/** Whose answers these are: the FOCUS player's, whoever asked, so a watcher
	 *  sees a 1:1 copy of the focus player's step. */
	player_id: number;
	eligible: EligiblePlan[];
	ineligible: IneligiblePlan[];
}

/** One row of the public record as returned by GET /api/tables/:id/record. */
export interface RecordRow {
	row_number: number;
	entries: SceneEntry[];
	plans: Plan[];
	/** Newcomers Make Introductions delayed to this row, arrived or not. */
	arrivals?: LateArrival[];
}

/** A newcomer Make Introductions' mar delayed to a later row. Not a plan. Mirrors dbgen.LateArrival. */
export interface LateArrival {
	id: number;
	/** The introduction they were delayed on. */
	origin_plan_id: number;
	/** Whose newcomer they are, who describes them. */
	player_id: number;
	row_number: number;
	name: string;
	/** The asset they became; null until they arrive. */
	asset_id: number | null;
}

export interface PresenceMember {
	id: number;
	display_name: string;
	online: boolean;
}

/** Whether turn reminders can actually reach a player. A verdict over three
 *  server-side facts (the account's switch, subscribed devices, where the
 *  wait's reminders stand), never a claim about delivery — see
 *  model.ReminderState for what the server can and cannot know. */
export type ReminderState =
	| 'scheduled'
	| 'reminded'
	| 'muted'
	| 'ready'
	| 'no_device'
	| 'off'
	| 'exhausted'
	/** Never served: the page's own, for a mute mark it has dropped (lib/notifications/muteMarks.ts). Draws no line. */
	| 'unknown';

/** One seat's presence and reminder summary, served alongside the roster.
 *
 *  Deliberately separate from PresenceMember: `last_active_at` is a durable
 *  record of when this player last had the table on screen, while
 *  PresenceMember.online is live socket state that evaporates on redeploy.
 *  Different lifetimes, different sources. */
export interface PlayerActivity {
	player_id: number;
	last_active_at: string | null;
	reminder: ReminderState;
	/** True whenever this player has muted the table, or every table, whatever the
	 *  state. A muted wait with nothing sent is also state 'muted'. */
	reminder_muted: boolean;
	/** When the next push about this wait goes: set for 'scheduled', for
	 *  'reminded' while a reminder is still queued, and for a muted wait (when
	 *  its mute ends and reminders start again). */
	reminder_due_at: string | null;
	/** When the last push about this wait (a reminder or a chat ping) was
	 *  sent. Set for 'reminded', and for
	 *  'exhausted' when the server knows it. */
	last_sent_at: string | null;
}
