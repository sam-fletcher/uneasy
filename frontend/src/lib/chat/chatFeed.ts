// chatFeed.ts — the client half of the Chat Overhaul (adr/CHAT_OVERHAUL_PLAN.md
// Phase 2). Owns the contiguous post window, live/history mode, pagination
// cursors, and the read marker; exposes pure helpers for rendering (day
// dividers, the "New messages" divider, unread counting) and orchestration
// functions that fetch/merge/report against the Phase 1 server endpoints.
//
// Follows the same shape as the table page's live handlers: `ChatFeedContext` is an interface
// the caller (lib/chat/chatFeedState.svelte.ts) implements with get/set
// accessors backed by its own $state runes, so these plain functions stay
// unit-testable (construct a fake ctx, call, assert on its fields) while
// still driving real component reactivity in the app.

import { listGamePosts, getPostAnchor, updateReadMarker, rewindReadMarker, deletePlayerPost } from '#lib/api/index.js';
import type { Asset, ChatPost, AnchorRequest, PostWindow, StageAnchorRequest } from '#lib/api/index.js';
import { ApiError } from '#lib/api/client.js';
import { SEVERITY } from './severity.js';
import { continuesClaim, startsClaim } from './prologueClaim.js';

export type FeedMode = 'live' | 'history';

/** Mutable feed state. `initialReadMarker` is a snapshot of the server's
 *  last_read_post_id taken when the window was (re)loaded from scratch —
 *  it anchors the "New messages" divider, which must stay put even as
 *  `lastReadPostID` advances while the player keeps reading. */
export interface ChatFeedContext {
	readonly gameID: string | number;
	posts: ChatPost[];
	mode: FeedMode;
	hasMoreBefore: boolean;
	hasMoreAfter: boolean;
	lastReadPostID: number;
	initialReadMarker: number;
	loadingOlder: boolean;
	/** The server's clock as of the last time the window was fetched from "now"
	 *  (a list response's `server_time`): what the next reconnect asks edits
	 *  since. The server's own time, never the client's, so a skewed phone clock
	 *  can't hide an edit. null = unknown (a server that predates it, or a window
	 *  never loaded), which asks for every edit among the posts held. */
	syncedAt: string | null;
	/** The newest post a list answer has held: up to it, the window has every post. null = no list has
	 *  answered this window (never loaded, or only live posts on it); 0 = answered with nothing. Every
	 *  catch-up asks for what follows it, and a live post never moves it: one can arrive past posts the
	 *  page never got (a catch-up that failed, a window read before them, a lower id still waiting in the
	 *  server's outbox when the socket drops). */
	syncedTo: number | null;
	/** The poster's own posts, kept BESIDE `posts` and never in it (ADR-010, "The poster's own
	 *  words"): the post the server answered a Send with, drawn last in the feed until the list has
	 *  held its id (`settleOwnPosts`). The message that carries a post usually reaches the page before
	 *  the answer, and then no copy is made; it is the poster's own request they wait for, not other
	 *  moves still in the server's outbox. Not in `posts`, which holds only what the server's messages
	 *  and lists brought: the read marker goes up to its newest, so a copy there could count log lines
	 *  still waiting behind it as read. */
	ownPosts: ChatPost[];
}

// "Edited since the beginning": what a window with no known sync time asks for.
const EDITED_SINCE_EVER = '1970-01-01T00:00:00Z';

// A page fetched for scroll-up pagination. Smaller than the initial window
// since it's topping up a feed the player is already reading, not catching
// them up from cold — mirrors handler/posts.go's defaultPageLimit.
const PAGE_LIMIT = 50;
// The most one `around` read returns (handler/posts.go's maxPageLimit).
const SLICE_LIMIT = 200;

// ── Pure: unread rule ──────────────────────────────────────────────────────
// Shared by the badge and the divider (adr/CHAT_OVERHAUL_PLAN.md Phase 2a):
// a post counts as unread if it's newer than the marker, wasn't authored by
// the viewer, not deleted, and is either a player message or a system post that
// cleared the "Hide edits" bar. CountUnreadPostsByAccount mirrors it server-side
// for the profile-page badges.

export function isUnreadPost(post: ChatPost, lastReadPostID: number, currentPlayerID: number | null): boolean {
	if (post.id <= lastReadPostID) return false;
	if (post.author_id === currentPlayerID) return false;
	if (post.deleted_at) return false;
	return post.author_id != null || post.severity >= SEVERITY.DEFAULT;
}

export function countUnread(posts: ChatPost[], lastReadPostID: number, currentPlayerID: number | null): number {
	let n = 0;
	for (const post of posts) {
		if (isUnreadPost(post, lastReadPostID, currentPlayerID)) n++;
	}
	return n;
}

/**
 * Whether any UNREAD post pings this player (the post's own `mentioned_player_ids`,
 * the server's answer). It turns the Chat tab's blue "new" dot red: red as a
 * badge says "something needs you" (owner, 2026-12-05, "Pings"). It goes out with
 * the unread state itself, so reading the post clears it; the mark on the post
 * stays. Nothing else follows from being pinged (the header's waiting marks are
 * the game's, and a ping isn't the game waiting).
 */
export function hasUnreadMention(posts: ChatPost[], lastReadPostID: number, currentPlayerID: number | null): boolean {
	if (currentPlayerID == null) return false;
	return posts.some(
		(post) =>
			isUnreadPost(post, lastReadPostID, currentPlayerID) && !!post.mentioned_player_ids?.includes(currentPlayerID),
	);
}

// ── Pure: system_code family (drives Phase 3's per-family log glyph and the
// ranking-burst grouping below). "plan.prepared" → "plan", "demand.resolved"
// → "demand" (Make Demands' sub-events are plan chatter), etc. Null for
// player messages (system_code is null) or a code with no dot.

export function systemCodeFamily(code: string | null): string | null {
	if (!code) return null;
	const dot = code.indexOf('.');
	return dot === -1 ? code : code.slice(0, dot);
}

// ── Pure: system_code → LogMark family (adr/LOG_MARKS_PLAN.md) ────────────
// One mark per family, and the mark is the noun: what the line is about. An asset's lines wear
// its type icon (assetTypeForLogPost says which). A verb that costs a player something is told by
// the mark's colour (toneForCode), and a torn note draws its sheet torn.

// A handful of codes read better under another family's mark than their own.
// `prologue.track_ranked` announces a track's opening standing — the same
// statement `ranking.updated` makes later — so it takes the podium. The sun
// stays for `prologue.closing_entered`, which is a genuine phase boundary.
//
// `plan.make_war` is every line a war posts once it has begun: the cost of
// battle each row, a seizure, a peace term. The family would give them the flag,
// which is every plan's mark; war has its own, the barbute, so a reader scanning
// the feed can pick its lines out. (`plan.prepared` and `plan.resolving` are
// shared by every plan, so a war's own header takes the barbute from its plan
// type instead: see `planMarkFamily` in chatView.ts.)
// `asset.refreshed` takes the die: a refresh is the leveraged die coming back
// (the same die the card and the Refresh heading wear). Only the refresh does:
// a forced leverage is `asset.leveraged`, which wears its asset's type icon in orange.
// `marginalia.torn` takes the torn sheet, the note's sheet torn: a different object, not a damaged
// one, because a crack or a nick is invisible at 16px.
const CODE_MARK_OVERRIDES: Record<string, string> = {
	'marginalia.torn': 'tear',
	'prologue.track_ranked': 'ranking',
	// The line that ends a Prologue round and says where each peer gained in it serves: a standing
	// being announced, so it takes the podium too (owner, 2026-12-10, "Points replace ANY: the screens").
	'prologue.round_ended': 'ranking',
	// A claim that gains ANY leads with the no-asset dash, "a slot that brings no asset"
	// (NoAssetGlyph), as an asset line leads with its asset's type icon. Not a LogMark: the
	// panel draws it itself, like the barbute.
	'prologue.slot_any': 'no_asset',
	'plan.make_war': 'war',
	// A demand's own lines wear its hand, as war's wear the barbute, its leverage and re-aim
	// lines on the target plan included. A stand-in's step on another plan keeps that plan's code and mark (screen anatomy, "A demand on someone else's plan").
	'plan.make_demands': 'demand',
	'asset.refreshed': 'roll',
	// A join is a line about a player, so it wears that player's own shape in their colour
	// (owner, 2026-12-24, "Log marks"). Not a LogMark: the panel draws PlayerShape itself,
	// for the player `joinedPlayerID` names.
	'lobby.joined': 'player',
	// A newcomer Make Introductions delayed: a line about a peer, on the road or arrived.
	'arrival.scheduled': 'asset',
	'arrival.arrived': 'asset',
};

export function markForCode(code: string | null): string | null {
	if (!code) return null;
	return CODE_MARK_OVERRIDES[code] ?? systemCodeFamily(code);
}

// ── Pure: the colour a log line's mark takes (owner, 2026-12-31, "Icons and torn sheet") ───────
// Blue for an asset taken, red for one destroyed or a note torn, orange for one leveraged. Only
// the mark is coloured; the words say what happened, so colour is never the only signal. The colour
// holds on an important line too: the coordinator's proposal, which the owner read and didn't
// object to. Any other line, null: the mark takes the slot's own ink. A plan's or phase's own line
// keeps its mark, uncoloured, even when it tells of a take; see "Chat and the action log".
export type MarkTone = 'taken' | 'broken' | 'leveraged';

const MARK_TONES: Record<string, MarkTone> = {
	'asset.taken': 'taken',
	'asset.destroyed': 'broken',
	'marginalia.torn': 'broken',
	'asset.leveraged': 'leveraged',
};

export function toneForCode(code: string | null): MarkTone | null {
	return code ? (MARK_TONES[code] ?? null) : null;
}

// ── Pure: which type an asset log line wears (the `asset` family's mark) ──────
// An asset line's mark is the asset's own type icon, the mark the app shows for
// that asset everywhere else (owner ruling 2026-12-08, which retired the crest
// that nothing else drew). `markForCode` says only that a line is about an asset;
// this says which type. A main character and a delayed newcomer are always peers, so no lookup. A
// created, renamed, taken, destroyed or leveraged line names its asset in `system_data.asset_id`,
// found in the client's asset list (which keeps destroyed assets). Any other line, or an asset
// the list does not hold, gets null: the slot stays empty, never a crest. A take inside a Prologue
// claim asks here too.
const TYPED_ASSET_CODES = ['asset.created', 'asset.renamed', 'asset.taken', 'asset.destroyed', 'asset.leveraged'];

export function assetTypeForLogPost(
	post: { system_code: string | null; system_data: unknown },
	assets: readonly Pick<Asset, 'id' | 'asset_type'>[],
): Asset['asset_type'] | null {
	if (post.system_code === 'asset.main_character' || systemCodeFamily(post.system_code) === 'arrival') return 'peer';
	if (!TYPED_ASSET_CODES.includes(post.system_code ?? '')) return null;
	const data = post.system_data;
	const id = data && typeof data === 'object' ? (data as Record<string, unknown>).asset_id : undefined;
	if (typeof id !== 'number') return null;
	return assets.find((a) => a.id === id)?.asset_type ?? null;
}

// ── Pure: whose shape a join line wears (the `player` family's mark) ──────────
// The join's post says who joined in `system_data.player_id` (handler/tables.go has written
// it since join lines began). Null for any other line, or a post that doesn't say: the slot
// then stays empty, as an asset line's does when the client doesn't hold its asset.
export function joinedPlayerID(post: { system_code: string | null; system_data: unknown }): number | null {
	if (post.system_code !== 'lobby.joined') return null;
	const data = post.system_data;
	const id = data && typeof data === 'object' ? (data as Record<string, unknown>).player_id : undefined;
	return typeof id === 'number' ? id : null;
}

// ── Pure: scene.started system_data (Phase 4a) ────────────────────────────
// The scene.started post's `system_data` carries everything the container
// header needs (banner, prompt, participants) without an extra fetch.
// Parsed defensively since ChatPost.system_data is typed `unknown`.

export interface SceneStartedData {
	scene_id: number;
	kind: 'turn' | 'plan';
	focus_player_id: number;
	location: string;
	/** The place is a holding (an asset, drawn in italics), not a place the setter typed. Absent on
	 *  scenes that began before it was sent, which draw it plain as they always did. */
	location_is_asset: boolean;
	time_label: string;
	/** What is happening as the scene opens, the focus player's words. Empty on every
	 *  scene that began before it was asked for. */
	situation: string;
	/** Old scenes only: the stored follow-on prompt they began with. New ones have none. */
	prompt: string;
	participants: string[];
	/** The asset behind each of those names, in step; null where the post doesn't say (every
	 *  scene that began before it was sent). */
	participantIDs: (number | null)[];
}

/** The time as a scene's sentence opens with it: "Simultaneous" reads "Meanwhile" everywhere a scene
 *  is drawn (Play does the same); the post's own body keeps the chip's name. */
export function sceneTimeWords(label: string): string {
	return label === 'Simultaneous' ? 'Meanwhile' : label;
}

function parseParticipants(d: Record<string, unknown>): Pick<SceneStartedData, 'participants' | 'participantIDs'> {
	const names: unknown[] = Array.isArray(d.participants) ? d.participants : [];
	const ids: unknown[] = Array.isArray(d.participant_ids) ? d.participant_ids : [];
	const both = names.flatMap((name, i) => {
		const id = ids[i];
		return typeof name === 'string' ? [{ name, id: typeof id === 'number' && id > 0 ? id : null }] : [];
	});
	return { participants: both.map((p) => p.name), participantIDs: both.map((p) => p.id) };
}

export function parseSceneStartedData(data: unknown): SceneStartedData | null {
	if (!data || typeof data !== 'object') return null;
	const d = data as Record<string, unknown>;
	if (typeof d.scene_id !== 'number') return null;
	return {
		scene_id: d.scene_id,
		kind: d.kind === 'plan' ? 'plan' : 'turn',
		focus_player_id: typeof d.focus_player_id === 'number' ? d.focus_player_id : 0,
		location: typeof d.location === 'string' ? d.location : '',
		location_is_asset: typeof d.location_holding_id === 'number',
		time_label: sceneTimeWords(typeof d.time_label === 'string' ? d.time_label : ''),
		situation: typeof d.situation === 'string' ? d.situation.trim() : '',
		prompt: typeof d.prompt === 'string' ? d.prompt : '',
		...parseParticipants(d),
	};
}

/**
 * The line a finished scene was ended with, from its `scene.ended` post's `system_data`: what
 * the chat folds the scene to (DECISIONS, "Setting a scene"). '' for a scene that ended before
 * the line existed, and for a plan's own scene, which keeps the automatic entry.
 */
export function sceneRecordLine(endPost: { system_data?: unknown } | null | undefined): string {
	const d = endPost?.system_data;
	if (!d || typeof d !== 'object') return '';
	const line = (d as Record<string, unknown>).record_line;
	return typeof line === 'string' ? line.trim() : '';
}

/**
 * A turn-scene's contiguous span of the feed (Phase 4b), built purely
 * positionally: opens at a `scene.started` post, closes at the matching
 * `scene.ended` post. Scenes cannot overlap, so the positional walk is safe
 * even for posts that lack a `scene_id` stamp.
 */
export interface SceneGroupItem {
	kind: 'scene-group';
	key: string;
	sceneID: number;
	/** The `scene.started` post, when loaded — null if the window was
	 *  truncated before it (the group is then inferred from an inner post's
	 *  `scene_id` stamp, and the header falls back to minimal display). */
	startPost: ChatPost | null;
	/** The `scene.ended` post, once the scene has closed within this window. */
	endPost: ChatPost | null;
	/** Set only on a *plan-scene* that a plan-resolution span folded into
	 *  (hierarchy-plan S3): the plan whose resolution opened this scene. Null
	 *  for an ordinary turn-scene. */
	planID: number | null;
	/** The folded span's `plan.resolving` post — rendered as a pre-header line
	 *  above the scene header, so the resolution and its scene read as one
	 *  object rather than two stacked containers. */
	resolvingPost: ChatPost | null;
	/** The folded span's terminal post, rendered as the container's outcome
	 *  footer. Always lands inside the scene (EmitPlanResolved writes it and
	 *  only then calls closePlanSceneIfAny). */
	outcomePost: ChatPost | null;
	/** Outcome of `outcomePost`, for the footer's make/mar colouring. */
	outcome: PlanOutcome | null;
	/** No confirmed close in this window — either the scene is genuinely
	 *  still active, or the window was truncated before its end. Both render
	 *  as "open" (adr/CHAT_OVERHAUL_PLAN.md Phase 4b/4c). */
	open: boolean;
	/** Everything that happened during the scene, built with the same day/
	 *  unread/ranking-group treatment as the top-level feed. */
	items: FeedItem[];
	/** Posts inside the scene, excluding the boundary markers themselves —
	 *  the header's "N messages" figure. */
	messageCount: number;
	/** Unread posts inside the scene (shared unread rule), for the collapsed
	 *  header's unread chip. */
	unreadCount: number;
	/** True if the "New messages" divider fell inside this scene — the
	 *  renderer should default it to expanded even if otherwise collapsible. */
	unreadDividerInside: boolean;
}

// ── Pure: plan-resolution spans (hierarchy-plan S3) ───────────────────────
// A plan's *resolution* — `plan.resolving` through its terminal post — is one
// positional span of the feed, opened and closed by exactly the mechanism
// `scene-group` uses above. `plan.prepared` is deliberately NOT part of it:
// preparation can precede resolution by many rows (real days, in an async
// game), so a container anchored there would sit far up the scrollback and
// silently absorb content arriving now — the chronology invariant the S3
// redesign exists to protect (adr/CHAT_VISUAL_HIERARCHY_PLAN.md).
//
// Absorbing everything inside the span unconditionally is safe because plan
// resolution is exclusive table-wide: model/row_state.go serializes the table
// on one rulebook step at a time, and PreparePlan (step 5) is unreachable
// until the resolving plan (step 2) has finished — so a second plan can never
// even be prepared, let alone resolve, inside an open span. What can land
// there is bystander asset/marginalia edits (never row-state gated), exactly
// the category `scene-group` already renders inline.

/** Outcome of a plan-resolution span's terminal post. `other` is the generic
 *  `plan.resolved` fallback EmitPlanResolved emits for an unrecognized
 *  result — no make/mar colouring, but still a real close. */
export type PlanOutcome = 'make' | 'mar' | 'cancelled' | 'other';

/** The four terminal codes EmitPlanResolved can write (handler/system_posts.go).
 *  Returns null for anything else, which is also the "does this post close a
 *  span?" test. */
export function planOutcomeOf(code: string | null): PlanOutcome | null {
	switch (code) {
		case 'plan.resolved.make':
			return 'make';
		case 'plan.resolved.mar':
			return 'mar';
		case 'plan.cancelled':
			return 'cancelled';
		case 'plan.resolved':
			return 'other';
		default:
			return null;
	}
}

/**
 * A plan resolution that ran *without* staging a scene (the eight plan types
 * with no PlanSceneStager): header = the `plan.resolving` post, body =
 * everything absorbed, footer = the terminal post. The four staging types
 * fold into `SceneGroupItem` instead — see its `resolvingPost`.
 */
export interface PlanGroupItem {
	kind: 'plan-group';
	key: string;
	planID: number;
	/** The `plan.resolving` post that opened the span — the card header. A
	 *  span only ever opens on one, so this is never null. */
	resolvingPost: ChatPost;
	/** The terminal post, once walked; null while the resolution is still
	 *  running (or the window truncated before it). */
	outcomePost: ChatPost | null;
	outcome: PlanOutcome | null;
	/** No terminal post in this window — still resolving, or truncated. Both
	 *  render expanded by default, same as an open scene. */
	open: boolean;
	/** Everything absorbed between the boundaries, with the same day/unread/
	 *  ranking treatment as the top level. */
	items: FeedItem[];
	/** Posts inside the span, excluding the boundary markers — the collapsed
	 *  header's "N entries" figure. */
	messageCount: number;
	unreadCount: number;
	unreadDividerInside: boolean;
}

/**
 * A Prologue claim: the posts one claim made, drawn as one shut row with its lines inside
 * (decisions/the-prologues-chat.md; lib/chat/prologueClaim.ts reads them). It folds only by hand:
 * the feed never opens it, so it is not one of the containers a jump or the unread divider opens.
 */
export interface ClaimGroupItem {
	kind: 'claim-group';
	key: string;
	/** The claim's posts, the first line first. Never empty, and never an unsent message. */
	posts: ChatPost[];
	/** The row above is a claim too: they touch, with only the hairline between. */
	afterClaim: boolean;
}

// ── Pure: feed items (day dividers + "New messages" divider) ─────────────
// Phase 3 adds:
//   - `continuesRun` on 'post'/'ranking-group' items: true when the
//     immediately preceding item is also a system post with nothing (day/
//     unread divider) between them, so the renderer can tighten the gap and
//     read bookkeeping as a compact ledger vs. player-message prose.
//   - `continuesSpeaker` on 'post' items: a player message that continues
//     its speaker's run (same speaker, within SPEAKER_RUN_WINDOW_MS, nothing
//     between). The renderer drops its byline; the time, "mentions you" and
//     the speaker's name for screen readers move onto the message itself.
//   - the 'ranking-group' kind: a maximal run of consecutive `ranking.*`
//     posts (one EmitRankingUpdated burst) collapses into a single unit so
//     it renders as one bordered card instead of a centered/left zigzag.
// Phase 4 adds the 'scene-group' kind (see SceneGroupItem above).
// Hierarchy-plan S3 adds the 'plan-group' kind (see PlanGroupItem above).
// The 'claim-group' kind (see ClaimGroupItem) groups a Prologue claim's posts, as a ranking burst
// does, so the day and unread dividers go above the claim and never inside it.

export type FeedItem =
	| { kind: 'day-divider'; key: string; label: string }
	| { kind: 'unread-divider'; key: string }
	| { kind: 'post'; key: string; post: ChatPost; continuesRun: boolean; continuesSpeaker: boolean }
	| { kind: 'ranking-group'; key: string; posts: ChatPost[]; continuesRun: boolean }
	| SceneGroupItem
	| PlanGroupItem
	| ClaimGroupItem;

/** A player message continues its speaker's run (and loses its byline) only
 *  when the previous message from that speaker is within this long. Times are
 *  hidden until tapped, so without a break two posts hours apart would read as
 *  one burst. DECISIONS "Chat and the action log", owner ruling 2026-12-07:
 *  15 minutes was Claude's suggestion, and the owner had no preference. */
const SPEAKER_RUN_WINDOW_MS = 15 * 60 * 1000;

/** Same speaker: the same account, speaking as the same asset (both null =
 *  as themselves). The same peer spoken for by two players is two speakers. */
function sameSpeaker(a: ChatPost, b: ChatPost): boolean {
	return a.author_id === b.author_id && (a.speaking_as_asset_id ?? null) === (b.speaking_as_asset_id ?? null);
}

/** Whether `post` continues the run `prev` leads. `prev` must be the previous
 *  message in the same container, with nothing between them: the caller passes
 *  null whenever anything else (a log line, a divider, a container boundary)
 *  came first. Voice plays no part: a Does is a run member like any other. */
function continuesSpeakerRun(prev: ChatPost | null, post: ChatPost): boolean {
	if (prev == null || post.author_id == null) return false;
	return sameSpeaker(prev, post) && Date.parse(post.created_at) - Date.parse(prev.created_at) <= SPEAKER_RUN_WINDOW_MS;
}

function dayKey(iso: string): string {
	const d = new Date(iso);
	return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDayLabel(iso: string, now: Date): string {
	const d = new Date(iso);
	const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
	if (dayKey(iso) === dayKey(now.toISOString())) return 'Today';
	if (dayKey(iso) === dayKey(yesterday.toISOString())) return 'Yesterday';
	const opts: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' };
	if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
	return d.toLocaleDateString(undefined, opts);
}

/**
 * Builds the render list: a day divider whenever the calendar day changes,
 * one "New messages" divider right before the first unread post (per
 * `opts.unreadAfterID` — pass a frozen snapshot, not the live marker, so the
 * divider doesn't slide out from under a player who's still reading), and
 * scene groups (Phase 4b) wrapping everything between a `scene.started` and
 * its matching `scene.ended`. `posts` must already be chronological (oldest
 * → newest), which every listGamePosts mode guarantees.
 *
 * Scene grouping is purely positional: a single `sink` pointer is retargeted
 * to the active group's `items` array whenever we're inside one, so day
 * dividers, the unread divider, and the ranking-burst collapsing below all
 * apply uniformly whether the walk is currently inside a scene or not — the
 * whole thing is one chronology, and containers are just a rendering wrapper
 * around a contiguous span of it. Plan-resolution spans (S3) use the identical
 * mechanism, opening on `plan.resolving` and closing on the plan's terminal
 * post.
 *
 * Chronology is the invariant every container here must respect: an item's
 * position is fixed the moment it renders, and a container may only absorb
 * what arrives *while it is open* — never content that would have to splice
 * retroactively into a position already scrolled past.
 */
export function buildFeedItems(
	posts: ChatPost[],
	opts: {
		unreadAfterID: number;
		currentPlayerID: number | null;
		now?: Date;
		/** The window stops short of the newest post (a jump's slice of history). */
		moreAfter?: boolean;
	},
): FeedItem[] {
	const now = opts.now ?? new Date();
	const top: FeedItem[] = [];
	const hasUnread = posts.some((p) => isUnreadPost(p, opts.unreadAfterID, opts.currentPlayerID));

	// Collapse consecutive ranking.* posts (one EmitRankingUpdated burst) into
	// a single unit so the ranking-group case below renders them as one card
	// instead of a run of separate log lines. Independent of scene grouping —
	// a ranking burst never straddles a scene boundary in practice.
	const units: ChatPost[][] = [];
	// A Prologue claim's lines are one unit too (lib/chat/prologueClaim.ts).
	const claims = new Set<ChatPost[]>();
	for (const post of posts) {
		const prevUnit = units[units.length - 1];
		if (prevUnit != null && claims.has(prevUnit) && continuesClaim(prevUnit[0], post)) {
			prevUnit.push(post);
		} else if (
			systemCodeFamily(post.system_code) === 'ranking' &&
			prevUnit != null &&
			systemCodeFamily(prevUnit[0].system_code) === 'ranking'
		) {
			prevUnit.push(post);
		} else {
			units.push([post]);
			if (startsClaim(post)) claims.add(units[units.length - 1]);
		}
	}
	// A claim at the end of a window that stops short may go on past it, and nothing loads the rest
	// but "Return to now": its row would count short, so it is drawn as the lines it holds. Any post
	// after a claim shows it is whole.
	const last = units[units.length - 1];
	if (opts.moreAfter && last != null && claims.has(last)) {
		units.pop();
		units.push(...last.map((p) => [p]));
	}

	function openSceneGroup(target: FeedItem[], sceneID: number, startPost: ChatPost | null): SceneGroupItem {
		const group: SceneGroupItem = {
			kind: 'scene-group',
			key: `scene-${sceneID}`,
			sceneID,
			startPost,
			endPost: null,
			planID: null,
			resolvingPost: null,
			outcomePost: null,
			outcome: null,
			open: true,
			items: [],
			messageCount: 0,
			unreadCount: 0,
			unreadDividerInside: false,
		};
		target.push(group);
		return group;
	}

	function openPlanGroup(target: FeedItem[], planID: number, resolvingPost: ChatPost): PlanGroupItem {
		const group: PlanGroupItem = {
			kind: 'plan-group',
			key: `plan-${planID}`,
			planID,
			resolvingPost,
			outcomePost: null,
			outcome: null,
			open: true,
			items: [],
			messageCount: 0,
			unreadCount: 0,
			unreadDividerInside: false,
		};
		target.push(group);
		return group;
	}

	let sink: FeedItem[] = top;
	let activeScene: SceneGroupItem | null = null;
	let sceneParent: FeedItem[] = top;
	let activePlan: PlanGroupItem | null = null;
	let planParent: FeedItem[] = top;

	// A window can open mid-scene (a history/around fetch, or the initial
	// window's back-context truncated before the scene's start) — there's no
	// scene.started post loaded to key off, so fall back to the first post's
	// scene_id stamp and start the group headerless and open. No equivalent
	// fallback for plan spans: `plan_id` is stamped on plenty of posts outside
	// a resolution (plan.prepared above all), so inferring one from a lead
	// post would open spans that never existed. A window truncated past
	// `plan.resolving` just renders its posts as ordinary lines.
	if (units.length > 0) {
		const leadPost = units[0][0];
		if (leadPost.scene_id != null && leadPost.system_code !== 'scene.started') {
			activeScene = openSceneGroup(top, leadPost.scene_id, null);
			sink = activeScene.items;
		}
	}

	let lastDayKey: string | null = null;
	let placedDivider = false;
	let prevWasSystemPost = false;
	// The previous item in the sink, when it is a player message; null after
	// anything else (every site that resets prevWasSystemPost resets this too).
	let prevPlayerPost: ChatPost | null = null;

	for (const unit of units) {
		const first = unit[0];
		const key = dayKey(first.created_at);
		if (key !== lastDayKey) {
			sink.push({ kind: 'day-divider', key: `day-${key}`, label: formatDayLabel(first.created_at, now) });
			lastDayKey = key;
			prevWasSystemPost = false;
			prevPlayerPost = null;
		}
		if (hasUnread && !placedDivider && unit.some((p) => isUnreadPost(p, opts.unreadAfterID, opts.currentPlayerID))) {
			sink.push({ kind: 'unread-divider', key: 'unread-divider' });
			placedDivider = true;
			prevWasSystemPost = false;
			prevPlayerPost = null;
			if (activeScene) activeScene.unreadDividerInside = true;
			if (activePlan) activePlan.unreadDividerInside = true;
		}

		// Plan-resolution span opens (S3). Same treatment as scene.started
		// below: retarget `sink`, swallow the post — it becomes the container
		// header, not a rendered log line.
		if (unit.length === 1 && first.system_code === 'plan.resolving' && first.plan_id != null && !activePlan) {
			planParent = sink;
			activePlan = openPlanGroup(sink, first.plan_id, first);
			sink = activePlan.items;
			prevWasSystemPost = false;
			prevPlayerPost = null;
			continue;
		}

		// Scene boundaries are always lone units (a ranking burst never
		// carries scene.started/scene.ended). Opening one retargets `sink` to
		// the new group's `items` and swallows the post itself — it becomes
		// the container header, not a rendered log line.
		if (unit.length === 1 && first.system_code === 'scene.started' && !activeScene) {
			if (activePlan != null && first.plan_id === activePlan.planID) {
				// A plan-scene opening inside its own plan's span: the span
				// folds into the scene container rather than wrapping it in a
				// second card (S3). kickoffPlanResolution emits plan.resolving
				// and opens the scene back to back, so this is the expected
				// path for the four PlanSceneStager types, not a race.
				const folded = activePlan;
				// Hoist the container out of its parent, putting anything it
				// absorbed first (a bystander edit landing between the two
				// posts — rare, but it keeps its real position) back in its
				// place.
				planParent.splice(planParent.indexOf(folded), 1, ...folded.items);
				sink = planParent;
				activePlan = null;
				activeScene = openSceneGroup(sink, first.scene_id ?? first.id, first);
				activeScene.planID = folded.planID;
				activeScene.resolvingPost = folded.resolvingPost;
				sceneParent = planParent;
			} else {
				sceneParent = sink;
				activeScene = openSceneGroup(sink, first.scene_id ?? first.id, first);
			}
			sink = activeScene.items;
			prevWasSystemPost = false;
			prevPlayerPost = null;
			continue;
		}

		// Plan-resolution span closes (S3) — swallowed as the container's
		// outcome footer, in either rendering.
		if (unit.length === 1 && first.plan_id != null && planOutcomeOf(first.system_code) != null) {
			if (activePlan != null && activePlan.planID === first.plan_id) {
				activePlan.outcomePost = first;
				activePlan.outcome = planOutcomeOf(first.system_code);
				activePlan.open = false;
				sink = planParent;
				activePlan = null;
				prevWasSystemPost = false;
				prevPlayerPost = null;
				continue;
			}
			if (activeScene != null && activeScene.planID === first.plan_id && activeScene.outcomePost == null) {
				// The folded case: the terminal post always lands *inside* the
				// plan-scene, just before scene.ended (EmitPlanResolved writes
				// it, then calls closePlanSceneIfAny last), so it becomes the
				// container's footer while the scene itself stays open until
				// its own close marker.
				activeScene.outcomePost = first;
				activeScene.outcome = planOutcomeOf(first.system_code);
				prevWasSystemPost = false;
				prevPlayerPost = null;
				continue;
			}
			// No span open for this plan — a pending plan cancelled without
			// ever resolving, or a window truncated past its plan.resolving.
			// Falls through to render as an ordinary log line.
		}

		const isSystemUnit = first.author_id == null;
		const continuesRun = isSystemUnit && prevWasSystemPost;
		// A deleted message's line has no byline to run on from, and ends the run before it.
		const continuesSpeaker = !first.deleted_at && continuesSpeakerRun(prevPlayerPost, first);

		const isClaim = claims.has(unit);
		if (isClaim) {
			const afterClaim = sink[sink.length - 1]?.kind === 'claim-group';
			sink.push({ kind: 'claim-group', key: `claim-${first.id}`, posts: unit, afterClaim });
		} else if (unit.length > 1 || systemCodeFamily(first.system_code) === 'ranking') {
			sink.push({ kind: 'ranking-group', key: `ranking-${first.id}`, posts: unit, continuesRun });
		} else {
			sink.push({ kind: 'post', key: `post-${first.id}`, post: first, continuesRun, continuesSpeaker });
		}
		// A log line under a claim's row keeps the full gap: it isn't part of a run with it.
		prevWasSystemPost = isSystemUnit && !isClaim;
		prevPlayerPost = isSystemUnit || first.deleted_at ? null : first;

		for (const group of [activeScene, activePlan]) {
			if (!group) continue;
			// The closing scene.ended marker itself doesn't count toward
			// "N messages" — it isn't part of what happened in the scene.
			if (first.system_code !== 'scene.ended' && !first.deleted_at) {
				group.messageCount += unit.length;
			}
			for (const p of unit) {
				if (isUnreadPost(p, opts.unreadAfterID, opts.currentPlayerID)) group.unreadCount++;
			}
		}

		if (unit.length === 1 && first.system_code === 'scene.ended' && activeScene) {
			activeScene.endPost = first;
			activeScene.open = false;
			activeScene = null;
			sink = sceneParent;
			prevWasSystemPost = false;
			prevPlayerPost = null;
		}
	}
	return top;
}

/**
 * The post whose element stands for `postID` in the drawn feed: the claim's first for a post inside
 * a Prologue claim, whose lines aren't on screen while it is shut, and `postID` itself for every
 * other. A jump, and holding the reader's place, look the element up by it.
 */
export function rowPostID(items: FeedItem[], postID: number): number {
	for (const item of items) {
		if (item.kind === 'claim-group' && item.posts.some((p) => p.id === postID)) return item.posts[0].id;
		if (item.kind === 'scene-group' || item.kind === 'plan-group') {
			const inner = rowPostID(item.items, postID);
			if (inner !== postID) return inner;
		}
	}
	return postID;
}

// ── Pure: window merge (dedup by id; WS delivery + resync overlap) ────────

export function mergeAppend(existing: ChatPost[], incoming: ChatPost[]): ChatPost[] {
	if (incoming.length === 0) return existing;
	const seen = new Set(existing.map((p) => p.id));
	const fresh = incoming.filter((p) => !seen.has(p.id));
	if (fresh.length === 0) return existing;
	const merged = [...existing, ...fresh];
	// A window is in id order. Posts that are newer than the last one held arrive in order; one that is
	// older (a live post that landed while a catch-up read was out, then the read's own earlier ones)
	// goes to its place, so the feed never shows a later message before an earlier one.
	const last = existing[existing.length - 1];
	if (last && fresh.some((p) => p.id < last.id)) merged.sort((a, b) => a.id - b.id);
	return merged;
}

export function mergePrepend(existing: ChatPost[], older: ChatPost[]): ChatPost[] {
	if (older.length === 0) return existing;
	const seen = new Set(existing.map((p) => p.id));
	const fresh = older.filter((p) => !seen.has(p.id));
	if (fresh.length === 0) return existing;
	return [...fresh, ...existing];
}

/** Whether `after` is `before` with posts filled in among it: every post still there, and a new one
 *  between its first and last. Posts added at either end, or another window, are not. A reader who has
 *  scrolled up is held in place for it (ChatPanel). */
export function filledIn(before: ChatPost[], after: ChatPost[]): boolean {
	if (before.length < 2 || after.length <= before.length) return false;
	const had = new Set(before.map((p) => p.id));
	const first = before[0].id;
	const last = before[before.length - 1].id;
	let kept = 0;
	let filled = false;
	for (const p of after) {
		if (had.has(p.id)) kept++;
		else if (p.id > first && p.id < last) filled = true;
	}
	return filled && kept === had.size;
}

// ── The poster's own post, beside the list ─────────────────────────────────

/** The post the server answered a Send with, held beside the list until the list has it. Nothing
 *  is held if the list already does (the usual order: the message came before the answer), or if
 *  the copy is already held. In history mode the feed doesn't draw it (`postsToDraw`; ChatPanel
 *  shows it above the message box): the window there takes no live posts, so the list may never
 *  hold it, and "Return to now" settles it. */
export function holdOwnPost(ctx: ChatFeedContext, answered: ChatPost): void {
	noteDeleted(ctx, [answered]);
	const [post] = withDeleted(ctx, [answered]);
	if (ctx.posts.some((p) => p.id === post.id) || ctx.ownPosts.some((p) => p.id === post.id)) return;
	// A repeated Send is answered with the post it first made, which can be older than the loaded window:
	// the copy would sit under newer posts, out of order, until a reload. Its place is among the older
	// posts, which load on demand.
	if (ctx.posts.length > 0 && post.id < ctx.posts[0].id) return;
	ctx.ownPosts = [...ctx.ownPosts, post].sort((a, b) => a.id - b.id);
}

/** Forgets each held copy the list has caught up with: the list holds its id, or a window has just been
 *  loaded from "now" whose answer ends at or after it, `loadedTo` (a "Return to now" reads only the
 *  newest 100, which can start past an old copy: it would sit at the bottom for good). The answer's last
 *  post, not the list's: a live post kept beside the answer says nothing about the copy.
 *  A plain live post newer than the copy settles nothing: posts reach the page in the order the server
 *  sent them, not in id order, so the copy's own message may still be on its way. Ends at or after, not
 *  after: a window ending exactly on the post is the post. */
export function settleOwnPosts(ctx: ChatFeedContext, loadedTo = 0): void {
	if (ctx.ownPosts.length === 0) return;
	const held = new Set(ctx.posts.map((p) => p.id));
	const keep = ctx.ownPosts.filter((p) => !held.has(p.id) && p.id > loadedTo);
	if (keep.length !== ctx.ownPosts.length) ctx.ownPosts = keep;
}

/**
 * What the chat shows while a roll's dice fall on this page: nothing after the roll's own line (`after`,
 * its post's id) but the viewer's own messages (DECISIONS "The roll's sheet"). The same list when nothing
 * waits, so that what watches it sees no change.
 */
export function withoutHeld(posts: ChatPost[], after: number | null, viewerID: number | null): ChatPost[] {
	if (after == null) return posts;
	return posts.filter((p) => p.id <= after || (viewerID != null && p.author_id === viewerID));
}

/** What the feed draws: the list, and in live mode the poster's own copies the list lacks, last. */
export function postsToDraw(ctx: ChatFeedContext): ChatPost[] {
	if (ctx.mode !== 'live' || ctx.ownPosts.length === 0) return ctx.posts;
	const held = new Set(ctx.posts.map((p) => p.id));
	const copies = ctx.ownPosts.filter((p) => !held.has(p.id));
	return copies.length === 0 ? ctx.posts : [...ctx.posts, ...copies];
}

// ── Pure: scroll geometry ──────────────────────────────────────────────────

export function isNearBottom(scrollTop: number, scrollHeight: number, clientHeight: number, threshold = 150): boolean {
	return scrollHeight - scrollTop - clientHeight <= threshold;
}

// ── Pure: which copy of a post is newer ────────────────────────────────────

/** Whether `candidate` is a later state of the post than `held`. An edit and a
 *  delete are the only things that change a post. A deleted copy beats any other,
 *  whatever their stamps: the words must never come back. Otherwise `edited_at` is
 *  the server's stamp, so the two copies compare without trusting any clock here.
 *  A copy that was never edited is never newer. Equal stamps are the same edit:
 *  not newer. This is what stops a catch-up response that was read before a live
 *  event arrived from overwriting it when the response lands afterwards. */
export function isNewerCopy(candidate: ChatPost, held: ChatPost): boolean {
	if (!!candidate.deleted_at !== !!held.deleted_at) return !!candidate.deleted_at;
	if (!candidate.edited_at) return false;
	if (!held.edited_at) return true;
	return Date.parse(candidate.edited_at) > Date.parse(held.edited_at);
}

/** Swaps in each of `copies` that is a later edit of a post the window holds.
 *  A post the window doesn't hold is ignored (an edit can't add a post). */
function adoptNewerCopies(ctx: ChatFeedContext, copies: ChatPost[]): void {
	if (copies.length === 0) return;
	const byID = new Map(copies.map((p) => [p.id, p]));
	let changed = false;
	const next = ctx.posts.map((held) => {
		const copy = byID.get(held.id);
		if (!copy || !isNewerCopy(copy, held)) return held;
		changed = true;
		return copy;
	});
	if (changed) ctx.posts = next;
}

// ── Which window is on screen ──────────────────────────────────────────────
// A jump from the Public Record, "Return to now" and a long catch-up each
// replace the window, and a request sent for the old one can answer afterwards.
// So every write after an `await` first asks one of two questions. A request
// that REPLACES the window asks "is my tap still the latest?" (`chooseWindow`):
// the player meant to go where they last tapped, whichever answers first. A
// request that ADDS to the window asks "is it still on screen?" (`watchWindow`):
// a tap that has not landed, or that fails, leaves the old window in use.

interface WindowState {
	/** How many windows have been put on screen. */
	shown: number;
	/** The player's latest choice of window; aborted by their next one. */
	choice: AbortController;
}

// Kept beside the context rather than in it: nothing renders from either, and a
// table that is left must not overtake the requests of the next one.
const windowStates = new WeakMap<ChatFeedContext, WindowState>();

function windowState(ctx: ChatFeedContext): WindowState {
	let state = windowStates.get(ctx);
	if (!state) {
		state = { shown: 0, choice: new AbortController() };
		windowStates.set(ctx, state);
	}
	return state;
}

/** Call when the player taps for a window. The signal stays unaborted until
 *  their next such tap; every earlier one's is aborted now. */
export function chooseWindow(ctx: ChatFeedContext): AbortSignal {
	const state = windowState(ctx);
	state.choice.abort();
	state.choice = new AbortController();
	return state.choice.signal;
}

/** Call before a request that adds to the window; the answer is only for it
 *  while this still says true. */
function watchWindow(ctx: ChatFeedContext): () => boolean {
	const state = windowState(ctx);
	const shown = state.shown;
	return () => state.shown === shown;
}

/** Call as a new window is put on screen. */
function noteNewWindow(ctx: ChatFeedContext): void {
	windowState(ctx).shown++;
	// An older page still out belongs to the window that has just gone.
	ctx.loadingOlder = false;
}

// ── Deleted messages ───────────────────────────────────────────────────────
// A message the page has seen deleted stays deleted here, whatever an older read
// or a late event says (owner, 2026-12-23): a page of older posts, a window
// around a jump, or the answer to a Send can all have been read before the
// delete, for a post the list didn't hold when the delete arrived. So every post
// that comes in is learned from and then drawn through this memory. Kept per
// context, like `windowStates`.
const deletedPosts = new WeakMap<ChatFeedContext, Map<number, ChatPost>>();

/** `posts` with each one known to be deleted in its deleted form; the same array
 *  when none changes. */
function withDeleted(ctx: ChatFeedContext, posts: ChatPost[]): ChatPost[] {
	const known = deletedPosts.get(ctx);
	if (!known) return posts;
	let changed = false;
	const next = posts.map((p) => {
		const deleted = p.deleted_at ? undefined : known.get(p.id);
		if (!deleted) return p;
		changed = true;
		return deleted;
	});
	return changed ? next : posts;
}

/** Learns the deleted posts among `posts`, and puts each over a live copy held. */
function noteDeleted(ctx: ChatFeedContext, posts: ChatPost[]): void {
	const found = posts.filter((p) => p.deleted_at);
	if (found.length === 0) return;
	let known = deletedPosts.get(ctx);
	if (!known) deletedPosts.set(ctx, (known = new Map()));
	for (const p of found) known.set(p.id, p);
	const list = withDeleted(ctx, ctx.posts);
	if (list !== ctx.posts) ctx.posts = list;
	const own = withDeleted(ctx, ctx.ownPosts);
	if (own !== ctx.ownPosts) ctx.ownPosts = own;
}

// Deletes of one's own messages that are out, so a second tap sends nothing.
const deleting = new WeakMap<ChatFeedContext, Set<number>>();

/** Deletes one of your own messages and draws what the server answered (the
 *  socket carries the same to everyone, this tab included). False when a delete
 *  of it is already out. Throws with the server's words when refused. */
export async function deleteOwnPost(ctx: ChatFeedContext, postID: number): Promise<boolean> {
	let out = deleting.get(ctx);
	if (!out) deleting.set(ctx, (out = new Set()));
	if (out.has(postID)) return false;
	out.add(postID);
	try {
		const { post } = await deletePlayerPost(ctx.gameID, postID);
		replacePost(ctx, post);
		return true;
	} finally {
		out.delete(postID);
	}
}

// ── Orchestration ──────────────────────────────────────────────────────────

/** `fetched` posts for a window about to replace `held`. A live edit that arrived
 *  while the request was out is newer than the copy the server read before it;
 *  keep it. */
function keepLiveEdits(held: ChatPost[], fetched: ChatPost[]): ChatPost[] {
	const mine = new Map(held.map((p) => [p.id, p]));
	return fetched.map((p) => {
		const live = mine.get(p.id);
		return live && isNewerCopy(live, p) ? live : p;
	});
}

/** The server's initial catch-up window. Enters (or re-enters) live mode.
 *  `wanted` is asked once it has arrived; false drops it, and returns false. */
export async function loadInitialWindow(ctx: ChatFeedContext, wanted: () => boolean = () => true): Promise<boolean> {
	const result = await listGamePosts(ctx.gameID);
	if (!wanted()) return false;
	noteNewWindow(ctx);
	noteDeleted(ctx, result.posts);
	const answeredTo = result.posts.at(-1)?.id ?? 0;
	// A live window being replaced may hold posts that arrived while this was out, which the answer
	// was read too early to have. A history window takes no live posts, so has none to keep.
	const arrived = ctx.mode === 'live' ? ctx.posts.filter((p) => p.id > answeredTo) : [];
	ctx.posts = mergeAppend(withDeleted(ctx, keepLiveEdits(ctx.posts, result.posts)), arrived);
	ctx.syncedAt = result.server_time ?? null;
	ctx.syncedTo = answeredTo;
	ctx.hasMoreBefore = result.has_more_before;
	ctx.hasMoreAfter = false;
	ctx.lastReadPostID = result.last_read_post_id;
	ctx.initialReadMarker = result.last_read_post_id;
	ctx.mode = 'live';
	// A copy the answer ends at or after is in it, or older than all of it: either way it is done.
	settleOwnPosts(ctx, answeredTo);
	return true;
}

/** Scroll-up pagination: fetches one older page and prepends it. True when it
 *  did, which is when the caller has a place in the feed to hold. A page whose
 *  window has been replaced is dropped, its failure included. */
export async function fetchOlderPage(ctx: ChatFeedContext): Promise<boolean> {
	if (ctx.loadingOlder || !ctx.hasMoreBefore || ctx.posts.length === 0) return false;
	ctx.loadingOlder = true;
	const sameWindow = watchWindow(ctx);
	try {
		const oldestID = ctx.posts[0].id;
		const result = await listGamePosts(ctx.gameID, { beforeID: oldestID, limit: PAGE_LIMIT });
		if (!sameWindow()) return false;
		noteDeleted(ctx, result.posts);
		ctx.posts = mergePrepend(ctx.posts, withDeleted(ctx, result.posts));
		ctx.hasMoreBefore = result.has_more_before;
		return true;
	} catch (e) {
		if (!sameWindow()) return false;
		throw e;
	} finally {
		// The flag is the new window's once there is one.
		if (sameWindow()) ctx.loadingOlder = false;
	}
}

/**
 * Appends a live WS post. No-op in history mode: the window there is a
 * fixed historical slice, and a freshly-arrived post would be discontiguous
 * with it (adr/CHAT_OVERHAUL_PLAN.md Phase 2b). The player picks it up via
 * "Return to now".
 */
export function appendLivePost(ctx: ChatFeedContext, post: ChatPost): void {
	noteDeleted(ctx, [post]);
	if (ctx.mode !== 'live') return;
	// The post may already be known deleted: its "created" can arrive after its delete.
	ctx.posts = mergeAppend(ctx.posts, withDeleted(ctx, [post]));
	settleOwnPosts(ctx);
}

/**
 * An edited post replaces the one with its id, wherever it is loaded: the live
 * window or a history slice (an edit is not a new post, so it can't make a
 * window discontiguous, and a window that doesn't hold it ignores it). The post
 * keeps its place in the feed, since its id and time are the same. Everything the
 * feed derives from a post (its words, its voice, who it pings, "(edited)")
 * follows the new copy.
 */
export function replacePost(ctx: ChatFeedContext, post: ChatPost): void {
	noteDeleted(ctx, [post]);
	// An edit's event that arrives after the delete's is stale.
	if (!post.deleted_at && deletedPosts.get(ctx)?.has(post.id)) return;
	const at = ctx.posts.findIndex((p) => p.id === post.id);
	if (at === -1) return;
	ctx.posts = ctx.posts.map((p, i) => (i === at ? post : p));
}

// How many rewinds have been asked for. A read report that was already in flight
// when one began would land after it and carry the marker forward again, so a
// report only applies its answer if no rewind has begun since it was sent.
let rewinds = 0;

/**
 * "Unread from here": moves the read marker back to just before `postID`
 * (owner, 2026-12-05). The route's answer is ASSIGNED, never merged with
 * `Math.max` as the normal read does, because the point is that it goes
 * backwards. The divider's own marker moves with it, so "N new" starts at that
 * message and the Chat tab's dot follows `lastReadPostID`.
 */
export async function rewindMarkerTo(ctx: ChatFeedContext, postID: number): Promise<void> {
	rewinds++;
	const { last_read_post_id } = await rewindReadMarker(ctx.gameID, postID);
	// A message that was already unread leaves the marker where it is, and the
	// divider with it: it only follows a marker that really moved back.
	const movedBack = last_read_post_id < ctx.lastReadPostID;
	ctx.lastReadPostID = last_read_post_id;
	if (movedBack) ctx.initialReadMarker = last_read_post_id;
}

// ── Catching up after a gap ────────────────────────────────────────────────

/** How long after a catch-up that failed it is tried again, one try per entry. Then it is left to the
 *  next reconnect. Quiet: nothing on screen says it failed. */
const RETRY_AFTER_MS = [2_000, 8_000, 30_000];

interface CatchUps {
	/** The number of the latest attempt started. An earlier one's failure schedules nothing. */
	latest: number;
	retry?: ReturnType<typeof setTimeout>;
	/** The table has been left: nothing is tried again. */
	left: boolean;
}

const catchUps = new WeakMap<ChatFeedContext, CatchUps>();

function catchUpState(ctx: ChatFeedContext): CatchUps {
	let state = catchUps.get(ctx);
	if (!state) catchUps.set(ctx, (state = { latest: 0, left: false }));
	return state;
}

/**
 * Reconnect resync (Phase 2b). Replaces the old "refetch the whole feed on
 * every reconnect" — in live mode, fetches only what follows `syncedTo`; in
 * history mode the window is intentionally not "now" (Return to now handles
 * catching up), so only what changed in it is asked for. Safe on every
 * (re)connect, including the first one — a window no list has answered falls
 * back to the initial load.
 *
 * Each call starts its own read, never joining one already out, which may have
 * been made before the socket reopened. One that fails throws, and is also
 * tried again after a while (`RETRY_AFTER_MS`): the rest of the table's resync
 * can succeed without it, so nothing else would ask.
 *
 * It also asks which posts were edited or deleted since `syncedAt`. Each is
 * announced only by a `scene_post.edited` event, which a client that was offline
 * never received, and a post up to `syncedTo` is not in the `after` fetch, so it
 * would leave the old words up until a reload. The whole feed up to there is
 * asked about (`editedFrom` 0), not just the posts held: a page of older posts
 * can have been read before a delete whose event was lost. The answer is applied
 * post by post only where it is a later state than the copy held
 * (`isNewerCopy`), so an event that arrives live while this request is out is
 * never overwritten by the older copy the server read first. Too many edits to
 * send re-windows, as too many new posts do.
 *
 * If the window is replaced while a request is out, the answer is dropped and a
 * new live window is caught up instead: it may have been read before the posts
 * this one was after. A history window put up meanwhile needs none, unless it is
 * itself replaced.
 */
export function reconnectResync(ctx: ChatFeedContext): Promise<void> {
	return attemptCatchUp(ctx, 0);
}

async function attemptCatchUp(ctx: ChatFeedContext, retried: number): Promise<void> {
	const state = catchUpState(ctx);
	const mine = ++state.latest;
	clearTimeout(state.retry);
	try {
		await catchUp(ctx);
	} catch (e) {
		if (mine === state.latest && !state.left && retried < RETRY_AFTER_MS.length) {
			state.retry = setTimeout(() => {
				// The last try's failure has nobody to tell.
				attemptCatchUp(ctx, retried + 1).catch(() => {});
			}, RETRY_AFTER_MS[retried]);
		}
		throw e;
	}
}

/** Call when the table is left: no catch-up is tried again, one still out included. */
export function stopCatchUp(ctx: ChatFeedContext): void {
	const state = catchUpState(ctx);
	state.left = true;
	clearTimeout(state.retry);
}

async function catchUp(ctx: ChatFeedContext): Promise<void> {
	const sameWindow = watchWindow(ctx);
	const history = ctx.mode === 'history';
	if (history && ctx.posts.length === 0) return;
	// Nothing to ask after: no list has answered this window.
	if (!history && (ctx.posts.length === 0 || ctx.syncedTo === null)) {
		if (!(await loadInitialWindow(ctx, sameWindow))) await catchUpNewWindow(ctx);
		return;
	}
	for (;;) {
		// A history slice asks after its newest post, which bounds the edits asked about.
		const after = history ? ctx.posts[ctx.posts.length - 1].id : (ctx.syncedTo ?? 0);
		const result = await listGamePosts(ctx.gameID, {
			afterID: after,
			editedSince: ctx.syncedAt ?? EDITED_SINCE_EVER,
			editedFrom: 0,
		});
		// A delete is true whatever has happened to the window since this was asked.
		noteDeleted(ctx, [...(result.edited_posts ?? []), ...result.posts]);
		if (!sameWindow()) return catchUpNewWindow(ctx);
		if (history) {
			// Nothing is appended and `syncedAt` stays: the live window still has to ask from it.
			if (result.edited_has_more) await rereadSlice(ctx, sameWindow);
			else adoptNewerCopies(ctx, result.edited_posts ?? []);
			return;
		}
		const last = result.posts.at(-1)?.id ?? after;
		const cutShort = result.has_more_after || result.edited_has_more;
		// Cut short, but ending on a post already held: the answer joins up with posts already held, so
		// any gap inside it is filled. It is taken and the rest asked for. `after` rises each time, so
		// this ends.
		const stillHeld = !result.edited_has_more && last > after && ctx.posts.some((p) => p.id === last);
		if (cutShort && !stillHeld) {
			// The gap exceeded the server's catch-up cap: merging the answer would leave a hole between
			// the window and "now". Re-window from scratch instead, exactly like a first load.
			if (!(await loadInitialWindow(ctx, sameWindow))) await catchUpNewWindow(ctx);
			return;
		}
		// The window may have changed while the request was out (live posts and
		// edits), so merge into what is held now. A post already held that comes
		// back newer is adopted; an unchanged or older copy is not.
		adoptNewerCopies(ctx, [...(result.edited_posts ?? []), ...result.posts]);
		ctx.posts = mergeAppend(ctx.posts, withDeleted(ctx, result.posts));
		ctx.lastReadPostID = Math.max(ctx.lastReadPostID, result.last_read_post_id);
		ctx.syncedAt = result.server_time ?? ctx.syncedAt;
		ctx.syncedTo = Math.max(ctx.syncedTo ?? 0, last);
		settleOwnPosts(ctx);
		if (!cutShort) return;
	}
}

/** The window was replaced while the catch-up was out. A live one is caught up in
 *  its turn; a history one was asked for after the connection came back. */
async function catchUpNewWindow(ctx: ChatFeedContext): Promise<void> {
	if (ctx.mode === 'live') await catchUp(ctx);
}

/** A history slice with more changes than one answer lists is read again, around
 *  its middle, and stays a history slice. */
async function rereadSlice(ctx: ChatFeedContext, sameWindow: () => boolean): Promise<void> {
	const middle = ctx.posts[Math.floor(ctx.posts.length / 2)].id;
	const fresh = await listGamePosts(ctx.gameID, { aroundID: middle, limit: SLICE_LIMIT });
	if (!sameWindow()) return;
	noteNewWindow(ctx);
	noteDeleted(ctx, fresh.posts);
	ctx.posts = withDeleted(ctx, keepLiveEdits(ctx.posts, fresh.posts));
	ctx.hasMoreBefore = fresh.has_more_before;
	ctx.hasMoreAfter = fresh.has_more_after;
}

/** Enters history mode with a window centred on `anchorPostID`, unless the
 *  player has since tapped for another: `choice` is this tap's `chooseWindow`.
 *  `around` is that window where the jump's own request brought it, and it is
 *  read here where it didn't; aborting `choice` cancels that read. */
export async function enterHistoryMode(
	ctx: ChatFeedContext,
	anchorPostID: number,
	choice: AbortSignal = chooseWindow(ctx),
	around?: PostWindow,
): Promise<void> {
	const result = around ?? (await listGamePosts(ctx.gameID, { aroundID: anchorPostID, signal: choice }));
	if (choice.aborted) return;
	noteNewWindow(ctx);
	noteDeleted(ctx, result.posts);
	ctx.posts = withDeleted(ctx, keepLiveEdits(ctx.posts, result.posts));
	ctx.hasMoreBefore = result.has_more_before;
	ctx.hasMoreAfter = result.has_more_after;
	ctx.mode = 'history';
}

/**
 * "Return to now": refetches the initial window and re-enters live mode. True
 * when it landed. If the player taps for somewhere else first, it resolves false
 * at once, so nothing goes on saying "Loading…" for a window nobody wants, and
 * whatever the request answers later, a failure included, is ignored.
 *
 * A window that landed is then caught up once: the history window it replaced
 * took no live posts, and the answer may have been read before the last of them,
 * or before the connection came back. Not waited for (the window is up), and a
 * failure there is tried again as any catch-up is.
 */
export function returnToNow(ctx: ChatFeedContext): Promise<boolean> {
	const choice = chooseWindow(ctx);
	const overtaken = new Promise<boolean>((done) => choice.addEventListener('abort', () => done(false)));
	const landed = loadInitialWindow(ctx, () => !choice.aborted).then((shown) => {
		if (shown) reconnectResync(ctx).catch(() => {});
		return shown;
	});
	return Promise.race([landed, overtaken]);
}

function matchesAnchor(post: ChatPost, req: AnchorRequest): boolean {
	if (post.system_code !== req.code) return false;
	if ('row' in req) return post.row_number === req.row;
	if ('planID' in req) return post.plan_id === req.planID;
	return post.scene_id === req.sceneID;
}

/** The loaded post a plan or scene line goes to, or null where only the server
 *  can say: it isn't loaded, or (a round or act pip) the line names no post. */
export function loadedAnchor(ctx: ChatFeedContext, req: AnchorRequest | StageAnchorRequest): number | null {
	if (!('code' in req)) return null;
	return ctx.posts.find((p) => matchesAnchor(p, req))?.id ?? null;
}

/**
 * Resolves a Public Record jump gesture to a post id (Phase 2e): checks the
 * loaded window first (cheap fast path), then asks the anchor endpoint, which
 * answers with the window around the post too (`around`, for a chat that doesn't
 * hold the post). Returns null if nothing anchors the request at all, which that
 * endpoint says with a 404; a lookup that failed for any other reason throws, so
 * the tap that made it can say so. `signal` cancels the request.
 */
export async function resolveAnchor(
	ctx: ChatFeedContext,
	req: AnchorRequest | StageAnchorRequest,
	signal?: AbortSignal,
): Promise<{ postID: number; inWindow: boolean; around?: PostWindow } | null> {
	const loaded = loadedAnchor(ctx, req);
	if (loaded != null) return { postID: loaded, inWindow: true };
	try {
		const answer = await getPostAnchor(ctx.gameID, req, signal);
		// Asked only now: a round or act names no post to look for, and the post may
		// have arrived while the request was out.
		const inWindow = ctx.posts.some((p) => p.id === answer.post_id);
		return { postID: answer.post_id, inWindow, around: answer.posts ? (answer as PostWindow) : undefined };
	} catch (e) {
		if (e instanceof ApiError && e.status === 404) return null;
		throw e;
	}
}

/**
 * Reports the read marker to the server (Phase 2d). Only meaningful in live
 * mode — a history window can be discontiguous with the true unread span,
 * so reporting its newest id there could mark posts the player never saw as
 * read (the plan's "conservative by design" principle). Callers debounce
 * and gate this on panel-visible + document-visible + scrolled-near-bottom.
 *
 * `upTo` caps the report at the newest post that was actually on screen when
 * the caller decided to report. Without it the marker moves to the newest post
 * in the window, which is wrong whenever the report is made later than the
 * decision: a reader parked on the "6 new" divider who taps another tab has not
 * seen those six, and must not have them marked read on the way out.
 */
export async function reportReadMarker(ctx: ChatFeedContext, upTo?: number): Promise<void> {
	if (ctx.mode !== 'live' || ctx.posts.length === 0) return;
	const newest = ctx.posts[ctx.posts.length - 1].id;
	const target = upTo == null ? newest : Math.min(newest, upTo);
	if (target <= ctx.lastReadPostID) return;
	const rewindsAtSend = rewinds;
	let result: Awaited<ReturnType<typeof updateReadMarker>>;
	try {
		result = await updateReadMarker(ctx.gameID, target);
	} catch {
		// Background bookkeeping the panel fires without waiting, so nothing else
		// would catch this (a dropped connection, a redeploy). The player asked for
		// nothing, so there is nothing to tell them: the marker stays where it was,
		// which makes the next report send it again.
		return;
	}
	if (rewinds !== rewindsAtSend) return;
	ctx.lastReadPostID = result.last_read_post_id;
}
