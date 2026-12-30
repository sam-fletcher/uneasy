// tableData.svelte.ts — what the table page holds about its table, and the saved copy of it.
//
// TableData is exactly the fields of the saved copy (TableSnapshot) that are the table's own: one
// reactive object, so a field is added in two places (the type in #lib/sync/pageCache and the
// starting value below), and the type check fails if the second is forgotten. The rest of the
// snapshot belongs to the stores that hold it, which capture and restore it below.

import type { SceneSetupDraft, PreparePlanDraft } from '#lib/api/index.js';
import type { ChatFeedContext } from '#lib/chat/chatFeed.js';
import type { PrologueTable } from '#lib/prologue/table.svelte.js';
import { NOTHING_EDITABLE } from '#lib/record/recordEditable.js';
import type { HeldRoll } from '#lib/roll/rollSheet.svelte.js';
import type { RollsSeenMemory } from '#lib/roll/rollsSeen.svelte.js';
import type { OfStep } from '#lib/shakeUp/shakeUpStep.js';
import type { TableSnapshot } from '#lib/sync/pageCache.js';
import type { TypingWho } from './tableHeader.js';

/** The snapshot fields that other stores hold. */
type HeldElsewhere =
	| 'prologueRound'
	| 'heldRoll'
	| 'chatPosts'
	| 'chatHasMoreBefore'
	| 'chatLastReadPostID'
	| 'chatInitialReadMarker'
	| 'chatSyncedAt'
	| 'chatSyncedTo'
	| 'rollsSeen';

export type TableData = Omit<TableSnapshot, HeldElsewhere>;

export function createTableData(): TableData {
	const table = $state<TableData>({
		game: null,
		players: [],
		toneTopics: [],
		rankings: [],
		// The Rankings sheet's After board: the next ranking update run on the plans
		// already prepared, the same for every seat. Null while none is ahead (before
		// the main event, from row 13). Kept on the server's latest by the
		// page's projectedGuard, which the WS handlers share: see #lib/record/projectedRankings.
		projectedRankings: null,
		assets: [],
		laws: [],
		// Agreed peace terms, listed under the laws (migration 061).
		treaties: [],
		rumors: [],
		truths: [],
		// Which of the four lists' entries the viewer may edit now (#lib/record/recordEditable).
		recordEditable: NOTHING_EDITABLE,
		members: [],
		// Durable per-seat presence ("last here 3h ago") and reminder reachability.
		// Distinct from `members`, which is live socket state: this survives a
		// redeploy and answers "has anyone been here since?", which is the question
		// a stalled async game actually raises.
		playerActivity: [],
		secrets: [],
		// The server's word for when a secret written now stops being revisable ("Row 3").
		secretRevisableUntil: null,
		currentPlayerID: null,
		recordRows: [],
		// Loaded on mount for main_event, then kept in sync by plan.* WS events.
		plans: [],
		// Plan tokens (one per plan_type/player) drive the prep-grid pips. Refetched
		// on plan.prepared (a token appears) and rankings.updated (tokens may clear).
		planTokens: [],
		// The currently-running scene (location/time/peers), or null between scenes.
		// Loaded on mount and kept in sync via WS events (SCENES_PLAN.md).
		activeScene: null,
		activeScenePeers: [],
		// Server-authoritative "which step of the row are we in?" — see
		// model/row_state.go. The client never infers this from individual
		// events; it is set from the snapshot at load time and updated by
		// row_state.changed events. While loading, null; outside main_event
		// the server sends kind='phase_not_main_event'.
		rowState: null,
		bankedDice: [],
		// The current unresolved dice roll for this game (or null). Set by
		// roll.created WS events and on page load (via getRoll).
		activeRoll: null,
		activeRollDice: [],
		activeRollVotes: [],
		activeRollParticipants: [],
	});
	return table;
}

/** What the socket sets that no saved copy keeps: it would be stale by the time it was drawn. */
export interface TableLive {
	/** Who is typing now, in the order they started. */
	typingWho: TypingWho[];
	// Ephemeral mirror of the focus player's in-flight scene-setup
	// selections, fanned out so non-focus players can watch the form fill
	// in. Reset on scene start.
	sceneSetupDraft: OfStep<SceneSetupDraft> | null;
	// Ephemeral mirror of the focus player's currently-highlighted plan card
	// during the post-scene prep step. Cleared when a plan is prepared.
	preparePlanDraft: OfStep<PreparePlanDraft> | null;
}

export function createTableLive(): TableLive {
	const live = $state<TableLive>({ typingWho: [], sceneSetupDraft: null, preparePlanDraft: null });
	return live;
}

/** The stores that hold the rest of the snapshot. */
export interface SnapshotStores {
	prologue: PrologueTable;
	chatFeed: ChatFeedContext;
	rollSheet: { held: () => HeldRoll | null; restore: (held: HeldRoll | null) => void };
	rollsSeen: { memory: RollsSeenMemory; restore: (memory: RollsSeenMemory) => void };
}

// captureSnapshot/applySnapshot are exact mirrors; every field one writes
// the other reads. Keeping them total (no partial snapshots)
// is what stops a seeded page from rendering a half-populated table — the
// derived-throws-and-freezes-reactivity failure that the asset.taken bug
// produced.
export function captureSnapshot(table: TableData, stores: SnapshotStores): TableSnapshot {
	const { prologue, chatFeed, rollSheet, rollsSeen } = stores;
	return {
		...table,
		prologueRound: prologue.rounds.snapshot(),
		heldRoll: rollSheet.held(),
		// A history window is not restorable (see the note on TableSnapshot),
		// so snapshot an empty feed instead and let the next mount load a
		// fresh one.
		chatPosts: chatFeed.mode === 'live' ? chatFeed.posts : [],
		chatHasMoreBefore: chatFeed.mode === 'live' && chatFeed.hasMoreBefore,
		chatLastReadPostID: chatFeed.lastReadPostID,
		chatInitialReadMarker: chatFeed.initialReadMarker,
		chatSyncedAt: chatFeed.syncedAt,
		// Goes with the posts: null where they are not captured.
		chatSyncedTo: chatFeed.mode === 'live' ? chatFeed.syncedTo : null,
		rollsSeen: rollsSeen.memory,
	};
}

/** Writes straight into the data, never through the socket's context: a restore is not a live
 *  write. */
export function applySnapshot(table: TableData, stores: SnapshotStores, snapshot: TableSnapshot) {
	const {
		prologueRound,
		heldRoll,
		chatPosts,
		chatHasMoreBefore,
		chatLastReadPostID,
		chatInitialReadMarker,
		chatSyncedAt,
		chatSyncedTo,
		rollsSeen,
		...own
	} = snapshot;
	Object.assign(table, own);
	stores.prologue.rounds.restore(prologueRound);
	stores.rollSheet.restore(heldRoll);
	const { chatFeed } = stores;
	chatFeed.posts = chatPosts;
	chatFeed.hasMoreBefore = chatHasMoreBefore;
	chatFeed.lastReadPostID = chatLastReadPostID;
	chatFeed.initialReadMarker = chatInitialReadMarker;
	chatFeed.syncedAt = chatSyncedAt;
	chatFeed.syncedTo = chatSyncedTo;
	stores.rollsSeen.restore(rollsSeen);
}
