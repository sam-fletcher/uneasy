// ws-handlers.ts — the WebSocket message dispatcher for the table page,
// extracted from +page.svelte. handleWSMessage mutates the page's reactive
// state through a WSContext whose accessors are backed by the component's
// $state runes, so assignments here stay reactive in the component.

import { EventTypes, type WSMessage } from '#lib/sync/ws.js';
import { applyVoteCast } from '#lib/roll/rollVotes.js';
import { createTableReads, type MarkedReads, type ReadRule } from '#lib/sync/listReads.js';
import { createRecordEditableReads, NOTHING_EDITABLE, type RecordEditable } from '#lib/record/recordEditable.js';
import type { LoadReason } from '#lib/motion/watchGate.js';
import type { StepRead } from '#lib/sync/handOff.js';
import type { OfStep } from '#lib/shakeUp/shakeUpStep.js';
import { fileDraft } from '#lib/plans/turnDraft.js';
import {
	getRoll,
	listBankedDice,
	getVisibleSecrets,
	getPlan,
	listPlans,
	listPlanTokens,
	getActiveScene,
	getRankings,
	getRecordEditable,
} from '#lib/api/index.js';
import type {
	Game,
	LateArrival,
	Player,
	PresenceMember,
	ToneTopic,
	Ranking,
	Asset,
	Marginalium,
	Law,
	Rumor,
	Treaty,
	Truth,
	Secret,
	ChatPost,
	SceneEntry,
	RecordRow,
	RowState,
	Scene,
	ScenePeerView,
	SceneSetupDraft,
	PreparePlanDraft,
	DiceRoll,
	DiceRollDie,
	VoteView,
	RollParticipant,
	BankedDie,
	Plan,
	PlanToken,
	ActiveRollPayload,
	ProjectedRankings,
} from '#lib/api/index.js';
import { appendLivePost, replacePost, type ChatFeedContext } from '#lib/chat/chatFeed.js';
import { rollLine } from '#lib/roll/rollLine.js';
import { backoffRetry, type BackoffRetry } from '#lib/sync/backoffRetry.js';
import type { TypingWho } from '#lib/table/tableHeader.js';
import { chatOutboxSeen } from '#lib/chat/chatOutbox.js';
import { acceptToneEcho, type ToneWrite } from '#lib/tones/toneWrites.js';
import { adoptProjected, type LatestWins } from '#lib/record/projectedRankings.js';
import { hasRoundState } from '#lib/prologue/claimApply.js';
import type { PrologueTable } from '#lib/prologue/table.svelte.js';

/**
 * Mutable view of the table page's WS-synced state. Each property is backed
 * by a component $state rune via get/set accessors, so handleWSMessage can
 * read and assign exactly as the inline version did.
 */
export interface WSContext {
	readonly gameID: string;
	/** Asks for a load of the whole table. The connection runs it, and asks again until one lands
	 *  (lib/sync/ws, `resync`), so callers need not wait on it or hear of its failures. */
	loadGameState: (why?: LoadReason) => void | Promise<unknown>;
	/** Where a read's answer about the plans or the scene goes: it may have to wait for the row
	 *  state (#lib/sync/handOff). */
	landRead: (read: StepRead) => void;
	game: Game | null;
	players: Player[];
	members: PresenceMember[];
	toneTopics: ToneTopic[];
	/** In-flight tone writes by topic id — see #lib/tones/toneWrites. Read (not
	 *  written) here, to tell this client's own tone.updated echoes from
	 *  another player's edit; the payload carries no originating player id. */
	readonly toneWrites: Map<number, ToneWrite>;
	/** Fetches this player's own view of one topic, after another player's write
	 *  to it (their floor may have moved even if the tile did not). Never over the
	 *  player's own taps: see refreshToneTopic in #lib/tones/toneWrites. */
	refreshTone: (topicID: number) => void;
	rankings: Ranking[];
	/** The Rankings sheet's After board; null while no update is ahead. Written
	 *  here and by the page's resync, both through `projectedGuard`. */
	projectedRankings: ProjectedRankings | null;
	readonly projectedGuard: LatestWins;
	/** The Prologue's round store and its event channel (#lib/prologue/table.svelte). A stable
	 *  reference: turn events go into `rounds`, every prologue.* event is relayed on `events`. */
	readonly prologue: PrologueTable;
	assets: Asset[];
	laws: Law[];
	treaties: Treaty[];
	rumors: Rumor[];
	truths: Truth[];
	/** What the viewer may edit of the four lists above (#lib/record/recordEditable). */
	recordEditable: RecordEditable;
	/** Until when a secret written now can be revised ("Row 3"), as the server says it;
	 *  null when it states no limit. */
	secretRevisableUntil: string | null;
	secrets: Secret[];
	/** Owns the contiguous post window, live/history mode, and cursors — see
	 *  #lib/chat/chatFeed. A stable reference; ScenePostCreated mutates its .posts
	 *  field via appendLivePost rather than reassigning this property. */
	readonly chatFeed: ChatFeedContext;
	recordRows: RecordRow[];
	rowState: RowState | null;
	activeScene: Scene | null;
	activeScenePeers: ScenePeerView[];
	/** The drafts as last heard, each under its turn: drawn only while that is the turn (#lib/plans/turnDraft). */
	sceneSetupDraft: OfStep<SceneSetupDraft> | null;
	preparePlanDraft: OfStep<PreparePlanDraft> | null;
	activeRoll: DiceRoll | null;
	activeRollDice: DiceRollDie[];
	activeRollVotes: VoteView[];
	activeRollParticipants: RollParticipant[];
	/** A roll's line has arrived live, ahead of what the roll caused (lib/roll/rollSheet `linePosted`). */
	rollPosted: (rollID: number, planID: number | null, postID: number, rollerID?: number) => void;
	/** What the table's read of the roll says is waiting for this player (lib/roll/rollSheet `waiting`). */
	rollWaiting: (waiting: ActiveRollPayload['waiting']) => void;
	bankedDice: BankedDie[];
	plans: Plan[];
	planTokens: PlanToken[];
	/** Who is typing now, in the order they started: the player and, while they speak
	 *  as a peer, the asset (the page names the peer when it is in the scene). */
	typingWho: TypingWho[];
	readonly typingMap: Map<number, TypingWho>;
	readonly typingTimeouts: Map<number, ReturnType<typeof setTimeout>>;
}

// The throne is established the first time a `monarch` title is claimed, and the
// flag never flips back (ADR-007). The backend sets it in the same path that
// adds the monarch-title marginalia, but emits no game-state event — so clients
// learn of it from that marginalia arriving (MarginaliaAdded for a main-character
// claim, MarginaliaUpdated for a Shake-Up title put on a note already there, or
// AssetCreated for an extra-peer claim). Flipping it here keeps the
// crown UI live without a refetch; monotonic, so re-seeing the title is a no-op.
function establishThroneIfMonarch(ctx: WSContext, marginalia: Marginalium[]) {
	if (!ctx.game || ctx.game.throne_established) return;
	if (marginalia.some((m) => m.title === 'monarch')) {
		ctx.game = { ...ctx.game, throne_established: true };
	}
}

/**
 * A marginalia added to an asset, by its id: the live event's work, and also what the player's own
 * add does with the server's answer. A phone that missed the event (the connection dropped, the
 * very case a repeated add answers) has the marginalia from the answer; one that has it already
 * is left as it is.
 */
export function applyMarginaliaAdded(ctx: WSContext, assetID: number, marginalia: Marginalium): void {
	ctx.assets = ctx.assets.map((a) => {
		if (a.id !== assetID) return a;
		const already = a.marginalia.find((m) => m.id === marginalia.id);
		return already ? a : { ...a, marginalia: [...a.marginalia, marginalia] };
	});
	// Main-character monarch claim establishes the throne (ADR-007).
	establishThroneIfMonarch(ctx, [marginalia]);
}

/** The secrets this viewer can read, each with whether they may still revise it. */
export function refetchSecrets(ctx: WSContext) {
	const land = startListRead(ctx, 'secrets');
	getVisibleSecrets(ctx.gameID)
		.then((d) => land(d.secrets))
		.catch(() => {});
}

/** One clock per table page for the reads of what the viewer may edit (#lib/record/recordEditable). */
const editableReadSets = new WeakMap<WSContext, ReturnType<typeof createRecordEditableReads>>();
function editableReads(ctx: WSContext) {
	let reads = editableReadSets.get(ctx);
	if (!reads) {
		reads = createRecordEditableReads();
		editableReadSets.set(ctx, reads);
	}
	return reads;
}

/** A read that says what the viewer may edit is going out: call what this returns with its answer. A
 *  read that failed, or brought none, changes nothing. */
export function startEditableRead(ctx: WSContext): (answer: RecordEditable | undefined) => void {
	const reads = editableReads(ctx);
	const ticket = reads.send();
	return (answer) => {
		if (answer && reads.land(ticket)) ctx.recordEditable = answer;
	};
}

/** An entry was added, and it may be one this player typed: the event is the whole table's, so it
 *  can't say. */
function refetchRecordEditable(ctx: WSContext) {
	const land = startEditableRead(ctx);
	getRecordEditable(ctx.gameID)
		.then((d) => land(d.record_editable))
		.catch(() => {});
}

/** The row ended, so nothing on the record can be edited: a new row starts with nothing written on
 *  it, and what is written on it arrives as its own event. */
function closeRecordEditing(ctx: WSContext) {
	editableReads(ctx).rowEnded();
	ctx.recordEditable = NOTHING_EDITABLE;
}

/** The viewer's unspent banked dice, read again. The page's own spend patches the list too, and two
 *  reads can answer in either order: see `lib/sync/listReads.ts`. */
function refreshBankedDice(ctx: WSContext) {
	const land = startListRead(ctx, 'bankedDice');
	listBankedDice(ctx.gameID)
		.then((d) => land(d.dice))
		.catch(() => {});
}

type ReadList = 'assets' | 'secrets' | 'bankedDice' | 'planTokens' | 'recordRows';

/**
 * A read of one of the page's whole lists is going out: take its ticket now, and call the function
 * returned with the answer, in the tick that assigns it. The answer is merged with what is on screen
 * by that list's rule (`lib/sync/listReads.ts`) and assigned; `null` is a read that failed (or was
 * tolerated as failed) and assigns nothing, so a failed read never wipes a list and never outranks an
 * older good one. The first load of a list that fails stays at the list it started with, empty.
 */
export function startListRead<K extends ReadList>(ctx: WSContext, list: K): (answer: WSContext[K] | null) => void {
	const rule = tableReads(ctx)[list] as unknown as ReadRule<WSContext[K][number]>;
	const ticket = rule.send(ctx[list]);
	return (answer) => {
		if (!answer) return;
		const next = rule.land(ticket, answer, ctx[list]);
		// A read's own assignment is not a change, whatever setter it goes through.
		if (next) rule.assigning(() => (ctx[list] = next as WSContext[K]));
	};
}

/**
 * The endgame's reads of a load: the roll, which must succeed (a failure goes to the caller), and
 * the Public Record and the plans, which are tolerated. The record's rows are frozen from here on, but
 * a Main Event load still out can land after this one, so its answer takes a ticket as the reads go
 * out, like any other, and an older load's rows cannot put a Row 13 plan back to pending.
 *
 * The plans name who each law, rumor, treaty and truth came from and on which row, and `GET /state`
 * carries none. Nothing waits for them: they land when they answer, newest read winning
 * (`readPlans`), and a failed read keeps what the page holds.
 */
export async function readEndgame(
	ctx: WSContext,
	readRoll: () => Promise<unknown>,
	readRecord: () => Promise<{ rows: RecordRow[] }>,
): Promise<void> {
	const land = startListRead(ctx, 'recordRows');
	void readPlans(ctx).then(
		(landPlans) => landPlans(),
		() => {},
	);
	const [, record] = await Promise.all([
		readRoll(),
		readRecord().catch(() => null) /* the sidebar keeps what it has */,
	]);
	land(record?.rows ?? null);
}

/**
 * Make every write to these lists on `ctx` say so to the list's reads (`wrote`): the socket's handlers
 * write `ctx.assets = ...` and the like, so a read still out may predate the write. A read's own
 * assignment goes through `startListRead`, which mutes it. The page calls this once for its context and
 * the tests call it for theirs, so the two cannot differ. Works on a plain property or an accessor.
 */
export function markWrites(ctx: WSContext, lists: ('assets' | 'recordRows')[]) {
	for (const list of lists) {
		const rule = tableReads(ctx)[list] as unknown as MarkedReads<unknown>;
		const was = Object.getOwnPropertyDescriptor(ctx, list)!;
		let held = was.value;
		const read = was.get ?? (() => held);
		const write = was.set ?? ((v: unknown) => (held = v));
		Object.defineProperty(ctx, list, {
			configurable: true,
			enumerable: true,
			get: read,
			set(v) {
				rule.wrote(read() as unknown[], v as unknown[]);
				write(v);
			},
		});
	}
}

/** The page's whole-list reads, each judged against what changed the list since it went out. One set
 *  per table page, shared by the socket's refetches and the page's own loads. */
const tableReadSets = new WeakMap<WSContext, ReturnType<typeof createTableReads>>();
export function tableReads(ctx: WSContext) {
	let reads = tableReadSets.get(ctx);
	if (!reads) {
		reads = createTableReads();
		tableReadSets.set(ctx, reads);
	}
	return reads;
}

export function handleWSMessage(ctx: WSContext, msg: WSMessage) {
	switch (msg.type) {
		case EventTypes.PhaseChanged: {
			const newPhase = msg.payload.phase as Game['phase'];
			if (ctx.game) ctx.game = { ...ctx.game, phase: newPhase };
			// The Shake-Up counts as a row of its own. Not on the Prologue's close: its entries are
			// Row 1's and stay editable through it.
			if (newPhase === 'shake_up' || newPhase === 'ended') closeRecordEditing(ctx);
			// The player is watching this happen, so what it brings may move.
			void ctx.loadGameState('live');
			break;
		}
		case EventTypes.PlayerJoined: {
			const player = msg.payload.player as Player;
			if (!ctx.players.find((p) => p.id === player.id)) {
				ctx.players = [...ctx.players, player];
				ctx.members = [...ctx.members, { id: player.id, display_name: player.display_name, online: false }];
			}
			break;
		}
		case EventTypes.PresenceSnapshot: {
			const snap = msg.payload.members as PresenceMember[];
			ctx.members = ctx.members.map((m) => ({
				...m,
				online: snap.some((s) => s.id === m.id),
			}));
			break;
		}
		case EventTypes.TypingUpdate: {
			const { player_id, display_name, typing, speaking_as_asset_id } = msg.payload as {
				player_id: number;
				display_name: string;
				typing: boolean;
				speaking_as_asset_id?: number | null;
			};
			const t = ctx.typingTimeouts.get(player_id);
			if (t) clearTimeout(t);
			if (typing) {
				ctx.typingMap.set(player_id, {
					playerID: player_id,
					name: display_name,
					assetID: speaking_as_asset_id ?? null,
				});
				ctx.typingTimeouts.set(
					player_id,
					setTimeout(() => {
						ctx.typingMap.delete(player_id);
						ctx.typingWho = [...ctx.typingMap.values()];
					}, 4000),
				);
			} else {
				ctx.typingMap.delete(player_id);
				ctx.typingTimeouts.delete(player_id);
			}
			ctx.typingWho = [...ctx.typingMap.values()];
			break;
		}
		case EventTypes.ToneUpdated: {
			const { topic_id, topic, status, rev } = msg.payload as {
				topic_id: number;
				topic: string;
				status: string;
				rev?: number;
			};
			// Applying our own echoes made a rapidly-cycled tile replay the
			// cycle one step per round trip. A topic with no write in flight
			// (every other player's edit, and every freshly added topic) falls
			// straight through. The payload's status is the TILE, not anyone's
			// own setting.
			if (!acceptToneEcho(ctx.toneWrites, topic_id, status as ToneTopic['status'])) break;
			const held = ctx.toneTopics.find((t) => t.id === topic_id);
			if (!held) {
				// A topic someone just added: no settings yet, so nothing to fetch.
				ctx.toneTopics = [
					...ctx.toneTopics,
					{
						id: topic_id,
						game_id: Number(ctx.gameID),
						topic,
						status: status as ToneTopic['status'],
						rev: rev ?? 0,
						own_status: 'default',
						floor_status: 'default',
					},
				];
				break;
			}
			// Revs come in order (the server writes a topic under a lock), so an
			// echo older than the rev already held is a late one: ignore it. An
			// equal rev is a write hidden under a stricter setting: the tile stands,
			// but a floor may have moved.
			if (rev !== undefined && rev < (held.rev ?? 0)) break;
			ctx.toneTopics = ctx.toneTopics.map((t) =>
				t.id === topic_id ? { ...t, status: status as ToneTopic['status'], rev: Math.max(t.rev ?? 0, rev ?? 0) } : t,
			);
			ctx.refreshTone(topic_id);
			break;
		}
		case EventTypes.RankingsUpdated: {
			ctx.rankings = msg.payload.rankings as Ranking[];
			// A ranking update may clear plan tokens for a full category.
			refreshPlanTokens(ctx);
			// And the next update's board is then a different one.
			refreshProjectedRankings(ctx);
			break;
		}
		case EventTypes.FocusChanged: {
			if (ctx.game) ctx.game = { ...ctx.game, focus_player_id: msg.payload.player_id as number };
			// rowState is updated separately by RowStateChanged.
			break;
		}
		case EventTypes.PrologueTurnAdvanced: {
			// The round store moves the title bar and every screen's round and claimants on (the newer
			// of two by claims_made), and PrologueView hears the event on the channel, after the store
			// has it, to fall back to a reload for a payload with no round. Without this a watcher's
			// screen (and so the copy of the player's screen it draws) stayed on the player who had
			// just claimed until a reload: the claim's own event carries no round state.
			if (hasRoundState(msg.payload)) ctx.prologue.rounds.apply(msg.payload);
			ctx.prologue.events.relay(msg.type, msg.payload);
			break;
		}
		case EventTypes.RowAdvanced: {
			const newRow = msg.payload.row_number as number;
			if (ctx.game) ctx.game = { ...ctx.game, current_row: newRow };
			closeRecordEditing(ctx);
			// The update ahead is the next line from the new row, and from row 13
			// there is none.
			refreshProjectedRankings(ctx);
			// A secret written on the row just left can't be revised now (`revisable`), and one
			// written from here on can be until the next.
			ctx.secretRevisableUntil = (msg.payload.secret_revisable_until as string | null | undefined) ?? null;
			refetchSecrets(ctx);
			// Chat is now a single continuous game-wide feed; no reset needed.
			break;
		}
		case EventTypes.SceneEnded: {
			sceneSeq++;
			// activeScene is content state (which scene is showing); rowState
			// is step state. Both need to update — the latter via
			// RowStateChanged, which arrives separately.
			ctx.activeScene = null;
			ctx.activeScenePeers = [];
			break;
		}
		case EventTypes.SceneStarted: {
			sceneSeq++;
			const scene = msg.payload.scene as Scene;
			const peers = msg.payload.peers as ScenePeerView[];
			ctx.activeScene = scene;
			ctx.activeScenePeers = peers;
			ctx.sceneSetupDraft = null;
			break;
		}
		case EventTypes.SceneSetupDraft: {
			ctx.sceneSetupDraft = fileDraft(msg.payload as SceneSetupDraft, ctx.recordRows);
			break;
		}
		case EventTypes.PreparePlanDraft: {
			ctx.preparePlanDraft = fileDraft(msg.payload as PreparePlanDraft, ctx.recordRows);
			break;
		}
		case EventTypes.RowStateChanged: {
			ctx.rowState = msg.payload.row_state as RowState;
			break;
		}
		case EventTypes.ScenePeerClaimed: {
			const { scene_id, peer_asset_id, controller_id } = msg.payload as {
				scene_id: number;
				peer_asset_id: number;
				controller_id: number;
			};
			if (ctx.activeScene && ctx.activeScene.id === scene_id) {
				sceneSeq++;
				ctx.activeScenePeers = ctx.activeScenePeers.map((p) =>
					p.peer_asset_id === peer_asset_id ? { ...p, controller_player_id: controller_id } : p,
				);
			}
			break;
		}
		case EventTypes.ScenePostCreated: {
			const post = msg.payload.post as ChatPost;
			const line = rollLine(post, ctx.plans);
			if (line) ctx.rollPosted(line.rollID, post.plan_id ?? null, post.id, line.rollerID);
			appendLivePost(ctx.chatFeed, post);
			// A history window takes no live post, and yours must still leave the queue.
			chatOutboxSeen(ctx.chatFeed.gameID, post);
			break;
		}
		case EventTypes.ScenePostEdited: {
			// The same post, new words: replaced by id wherever the feed holds it.
			replacePost(ctx.chatFeed, msg.payload.post as ChatPost);
			break;
		}
		case EventTypes.SceneEntryCreated: {
			const entry = msg.payload.entry as SceneEntry;
			ctx.recordRows = ctx.recordRows.map((row) =>
				row.row_number === entry.row_number
					? { ...row, entries: row.entries.find((e) => e.id === entry.id) ? row.entries : [...row.entries, entry] }
					: row,
			);
			break;
		}
		// Asset events
		case EventTypes.AssetCreated: {
			const asset = msg.payload.asset as Asset;
			if (!ctx.assets.find((a) => a.id === asset.id)) {
				ctx.assets = [...ctx.assets, asset];
			}
			// Extra-peer monarch claim (≤3-player games) arrives as a new asset
			// carrying its title marginalia — establish the throne if so.
			establishThroneIfMonarch(ctx, asset.marginalia ?? []);
			break;
		}
		case EventTypes.AssetUpdated: {
			// Merged over the asset held, like asset.taken below. The server sends it whole,
			// but when it could not read the asset's marginalia or secret count after a change
			// it had saved, it sends the bare row, and the client keeps its own notes and count
			// (handler/assets.go, loadAssetEnriched). Replacing would drop them from the screen.
			const asset = msg.payload.asset as Partial<Asset> & { id: number };
			ctx.assets = ctx.assets.map((a) => (a.id === asset.id ? { ...a, ...asset } : a));
			break;
		}
		case EventTypes.AssetTaken: {
			// The take payload is a raw asset row — it carries the new owner_id but
			// NOT marginalia or secret_count (those aren't columns on the asset
			// table). Merge over the existing entry so we apply the ownership change
			// without dropping marginalia (a take's own marginalia arrives on its own
			// marginalia.added event, never on this one). Replacing
			// wholesale would leave marginalia undefined and crash every consumer
			// that reads it (isNeedlesslyAtRisk, AssetCardSelectable, the header
			// at-risk count), which throws inside a derived and freezes reactivity.
			const asset = msg.payload.asset as Asset;
			if (ctx.assets.some((a) => a.id === asset.id)) {
				ctx.assets = ctx.assets.map((a) => (a.id === asset.id ? { ...a, ...asset } : a));
			} else {
				// An asset this client has not seen yet: the take beat its asset.created. Two Prologue
				// claims in one moment (claim B takes a card asset claim A has just made) release their
				// events in either order. Dropping the take would leave the later asset.created to insert
				// the asset under its maker; so the asset goes in now, owned by its taker, with the
				// marginalia and secret count a raw row lacks, and asset.created finds it present and
				// leaves it alone (a card asset made in a claim has no notes yet).
				ctx.assets = [
					...ctx.assets,
					{ ...asset, marginalia: asset.marginalia ?? [], secret_count: asset.secret_count ?? 0 },
				];
			}
			break;
		}
		case EventTypes.AssetLeveraged: {
			const { asset_id } = msg.payload as { asset_id: number };
			ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, is_leveraged: true } : a));
			break;
		}
		case EventTypes.AssetRefreshed: {
			const { asset_id } = msg.payload as { asset_id: number };
			ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, is_leveraged: false } : a));
			break;
		}
		case EventTypes.AssetDestroyed: {
			const { asset_id, destroyed_at } = msg.payload as { asset_id: number; destroyed_at?: string };
			// Use the server's stamp so the tombstone order matches a reload's;
			// the client clock is only a fallback for a payload without one.
			const stamp = destroyed_at ?? new Date().toISOString();
			// Keep the asset, flagged, as a reload's list does (the server's list
			// includes destroyed assets). Panels look names up by id — "Broke bob's
			// resource" — and the retinue shows a tombstone. Every picker already
			// filters is_destroyed; dropping the row made live and reload disagree.
			ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, is_destroyed: true, destroyed_at: stamp } : a));
			break;
		}
		case EventTypes.MarginaliaAdded: {
			const { asset_id, marginalia } = msg.payload as { asset_id: number; marginalia: Marginalium };
			applyMarginaliaAdded(ctx, asset_id, marginalia);
			break;
		}
		case EventTypes.MarginaliaUpdated: {
			const { asset_id, marginalia } = msg.payload as { asset_id: number; marginalia: Marginalium };
			ctx.assets = ctx.assets.map((a) => {
				if (a.id !== asset_id) return a;
				// A title is immutable once stamped, so an update that carries none is older than the
				// stamp (a text edit and a Shake-Up claim of the same marginalia can broadcast in either
				// order). It is ignored whole, words included: the stamp's own broadcast carried the
				// claim's final words, and an older update would put the earlier ones back. Everything
				// else an update carries (the position, the torn flag, the title) is unchanged by an
				// edit, and a tear has its own event.
				const held = a.marginalia.find((m) => m.id === marginalia.id);
				if (held?.title != null && marginalia.title == null) return a;
				return { ...a, marginalia: a.marginalia.map((m) => (m.id === marginalia.id ? marginalia : m)) };
			});
			// A Shake-Up title stamped on a peer's existing marginalia arrives as an update, not an add,
			// so the monarch's claim establishes the throne here too (ADR-007).
			establishThroneIfMonarch(ctx, [marginalia]);
			break;
		}
		case EventTypes.MarginaliaTorn: {
			const { asset_id, position } = msg.payload as { asset_id: number; position: number };
			ctx.assets = ctx.assets.map((a) => {
				if (a.id !== asset_id) return a;
				return {
					...a,
					marginalia: a.marginalia.map((m) => (m.position === position ? { ...m, is_torn: true } : m)),
				};
			});
			break;
		}
		// Dice roll events
		case EventTypes.RollCreated: {
			const { roll, dice, participants } = msg.payload as {
				roll: DiceRoll;
				dice?: DiceRollDie[];
				participants?: RollParticipant[];
			};
			rollFetchState(ctx).announced.add(roll.id);
			// Fetch full details (includes dice + participants) so we're in sync.
			fetchRoll(ctx, roll);
			// A plan's cast carries its dice and players, so the roll is drawn in the frame that takes the
			// plan's form away; the fetch still overwrites them. No vote exists yet. The same roll already on
			// screen may be newer than this, unless it is `unread` (showUnread): its dice and players never read.
			if (dice && participants && (ctx.activeRoll?.id !== roll.id || ctx.activeRoll.unread)) {
				ctx.activeRoll = roll;
				ctx.activeRollDice = dice;
				ctx.activeRollVotes = [];
				ctx.activeRollParticipants = participants;
			}
			// A plan-linked roll may have been cast in the request that changed the plan
			// (Chronicle Histories' cast-roll closes its invoke phase). plan.updated, later
			// in the same frame, brings the row and drops this read's answer; the read
			// stands for when that message doesn't come (the server could not read the plan).
			if (roll.plan_id != null) refreshPlan(ctx, roll.plan_id);
			break;
		}
		case EventTypes.RollLeverageAdded: {
			const { roll_id, die } = msg.payload as { roll_id: number; die: DiceRollDie };
			supersedeRollFetch(ctx, roll_id);
			// Append the broadcast die row directly. Refetching the whole roll
			// per event raced: two commits in quick succession issued overlapping
			// getRoll calls, and an older response landing last clobbered the
			// newer dice list, so a die went missing until a manual refresh.
			if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
				if (!ctx.activeRollDice.some((d) => d.id === die.id)) {
					ctx.activeRollDice = [...ctx.activeRollDice, die];
				}
				// Banked-die spend or asset leverage may have changed our
				// unspent-banked list; refresh.
				refreshBankedDice(ctx);
			}
			break;
		}
		case EventTypes.RollStageChanged: {
			const { roll_id, stage } = msg.payload as { roll_id: number; stage: DiceRoll['stage'] };
			supersedeRollFetch(ctx, roll_id);
			if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
				ctx.activeRoll = { ...ctx.activeRoll, stage };
			}
			break;
		}
		case EventTypes.RollIntentSet: {
			const { roll_id, player_id, intent } = msg.payload as {
				roll_id: number;
				player_id: number;
				intent: 'aid' | 'interfere';
			};
			supersedeRollFetch(ctx, roll_id);
			if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
				ctx.activeRollParticipants = ctx.activeRollParticipants.map((p) =>
					p.player_id === player_id ? { ...p, intent } : p,
				);
			}
			break;
		}
		case EventTypes.RollReadyChanged: {
			const { roll_id, player_id, is_ready } = msg.payload as {
				roll_id: number;
				player_id: number;
				is_ready: boolean;
			};
			supersedeRollFetch(ctx, roll_id);
			if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
				ctx.activeRollParticipants = ctx.activeRollParticipants.map((p) =>
					p.player_id === player_id ? { ...p, is_ready } : p,
				);
			}
			break;
		}
		case EventTypes.RollVoteCast: {
			const { roll_id, player_id } = msg.payload as {
				roll_id: number;
				player_id: number;
			};
			supersedeRollFetch(ctx, roll_id);
			if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
				// Hidden ballot: only that the player voted.
				ctx.activeRollVotes = applyVoteCast(ctx.activeRollVotes, roll_id, player_id);
			}
			break;
		}
		case EventTypes.RollVoteResolved: {
			const { roll_id, adjusted_difficulty, ballot } = msg.payload as {
				roll_id: number;
				adjusted_difficulty: number;
				ballot: VoteView[];
			};
			supersedeRollFetch(ctx, roll_id);
			if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
				ctx.activeRoll = { ...ctx.activeRoll, adjusted_difficulty };
				ctx.activeRollVotes = ballot;
			}
			break;
		}
		case EventTypes.RollResolved: {
			const resolvedRoll = msg.payload.roll as DiceRoll;
			const resolvedDice = msg.payload.dice as DiceRollDie[];
			const onScreen = ctx.activeRoll?.id === resolvedRoll.id;
			// A roll cast and resolved in one request (the last duel bout, a
			// festivity guest roll nobody can leverage) sends roll.created and
			// roll.resolved back to back, so this can arrive while the roll's own
			// fetch is still out and nothing is on screen for it yet. The event
			// carries the resolved roll and its dice, so install them now rather
			// than dropping the event and waiting for a fetch that predates it.
			// A page resync still out is the same case: its snapshot may predate
			// this resolution, and the roll may not be on screen for it to patch.
			if (onScreen || rollFetchInFlight(ctx, resolvedRoll.id) || rollSyncPending(ctx)) {
				if (!onScreen) {
					// Whatever roll was still showing is not this one: its
					// participants and ballot must not sit under the new roll.
					ctx.activeRollVotes = [];
					ctx.activeRollParticipants = [];
				}
				ctx.activeRoll = resolvedRoll;
				ctx.activeRollDice = resolvedDice;
			}
			// The payload has no participants or ballot. If a fetch was out, it
			// predates the resolution: drop it and fetch again.
			supersedeRollFetch(ctx, resolvedRoll.id);
			break;
		}
		// Plan events
		case EventTypes.PlanPrepared: {
			const prepared = msg.payload.plan as Plan;
			nextPlanSeq(prepared.id);
			const idx = ctx.plans.findIndex((p) => p.id === prepared.id);
			ctx.plans = idx >= 0 ? ctx.plans.map((p) => (p.id === prepared.id ? prepared : p)) : [...ctx.plans, prepared];
			// Mirror the plan onto the public record so its chip appears
			// without a full reload. row_number is null while a variable-delay
			// plan awaits its reveal; this event re-broadcasts once the real
			// row is assigned (see upsertPlanIntoRecord).
			upsertPlanIntoRecord(ctx, prepared);
			// Preparing places a token; refresh the pips for every viewer.
			refreshPlanTokens(ctx);
			// The token moves the board the next update leaves.
			refreshProjectedRankings(ctx);
			// A secret Spread Rumors prep stashes the rumor text as a hidden
			// Secret on the preparer's asset (not broadcast, to avoid leaking the
			// text). Refetch visible secrets so the preparer sees their new note;
			// the per-viewer endpoint keeps it hidden from everyone else.
			if (prepared.plan_type === 'spread_rumors') refetchSecrets(ctx);
			// Plan was committed; clear the highlight broadcast.
			ctx.preparePlanDraft = null;
			break;
		}
		// demand.prepared is the one event in the plan_id group below whose payload
		// is a whole plan ({ plan }), not { plan_id }: reading plan_id fetched
		// /api/plans/undefined. Both senders (an ordinary demand's OnPrepare and the
		// counter-demand synthesis) also send plan.prepared with the same plan, which
		// puts it on screen, so this only announces itself on window.
		case EventTypes.DemandPrepared:
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		case EventTypes.PlanResolving: {
			const resolving = msg.payload.plan as Plan;
			nextPlanSeq(resolving.id);
			// A plan born resolving (a festivity's duel, a counter-propaganda) has no
			// plan.prepared on this page, so the list does not hold it yet: add it, as
			// PlanPrepared does, so the festivity panel can read the duel's status once
			// it resolves. This fixes only the list. The counter's missing record line
			// was the fault that lasted: the record is fed by the plan.resolving event.
			ctx.plans = withPlan(ctx.plans, resolving);
			upsertPlanIntoRecord(ctx, resolving);
			break;
		}
		case EventTypes.PlanResolved: {
			const { plan_id, result } = msg.payload as { plan_id: number; result: string };
			// Drop any refetch still in flight — it predates this event — and
			// take a fresh snapshot, since the patch below only knows the status.
			refreshPlan(ctx, plan_id);
			// A plan that fell through (a war's delay reveal landing past the record)
			// gives its token back, so the next update's board moves again. Any
			// other result leaves the tokens as they were.
			if (result === 'cancelled') refreshProjectedRankings(ctx);
			// The backend stores status 'resolved' (MarkPlanResolved); mirror
			// that exactly so live state matches a reload and every 'resolved'
			// check across the UI (chip styling, scene prompts, demand/war
			// filters) fires.
			const patch = (p: Plan): Plan =>
				p.id === plan_id ? { ...p, status: 'resolved', result: result as Plan['result'] } : p;
			ctx.plans = ctx.plans.map(patch);
			ctx.recordRows = ctx.recordRows.map((row) => {
				if (!row.plans.some((p) => p.id === plan_id)) return row;
				return { ...row, plans: row.plans.map(patch) };
			});
			// The plan's dice roll is kept visible through the resolving sub-flow
			// so the make/mar option picker can read its outcome. Once the plan
			// leaves 'resolving', that roll is done — clear it so the resolved
			// roll panel doesn't linger. This mirrors GetActiveRollForGame, which
			// stops returning the roll the moment its plan is no longer resolving
			// (so a reload already drops it); without this, the live view kept the
			// panel up until the next reload (most visible on Chronicle Histories,
			// whose long multi-step resolution invites frequent reloads).
			dropRollFetchOfPlan(ctx, plan_id);
			if (ctx.activeRoll && ctx.activeRoll.plan_id === plan_id) {
				ctx.activeRoll = null;
				ctx.activeRollDice = [];
				ctx.activeRollVotes = [];
				ctx.activeRollParticipants = [];
			}
			break;
		}
		case EventTypes.PlanUpdated: {
			// The server's catch-all: this plan's stored state changed in a
			// request, whichever route made it. It carries the plan's row (every
			// player at the table may read one whole), so the new step is drawn in
			// the frame that brings its row state. Without a row, a newer read of
			// this plan was started on the server, so this page reads it itself.
			const { plan_id, plan } = msg.payload as { plan_id: number; plan?: Plan };
			if (!plan) {
				refreshPlan(ctx, plan_id);
				break;
			}
			// Written here and not through `landRead`: this runs inside the frame's apply, where a write
			// held for the row state is not let go by the one later in the same frame (lib/sync/handOff). It would
			// wait out the cap, with every later frame behind it. The new sequence number drops the reads
			// still out for this plan, which the messages before this one in the frame started.
			nextPlanSeq(plan_id);
			ctx.plans = withPlan(ctx.plans, plan);
			break;
		}
		case EventTypes.ArrivalScheduled:
		case EventTypes.ArrivalArrived: {
			const { arrival } = msg.payload as { arrival: LateArrival };
			ctx.recordRows = ctx.recordRows.map((row) => {
				if (row.row_number !== arrival.row_number) return row;
				const others = (row.arrivals ?? []).filter((a) => a.id !== arrival.id);
				return { ...row, arrivals: [...others, arrival].sort((a, b) => a.id - b.id) };
			});
			break;
		}
		case EventTypes.LiaisePhaseChanged:
		case EventTypes.LiaiseChoicesRevealed:
		case EventTypes.LiaiseKeepSecretSubmitted:
		case EventTypes.DuelChampionElected:
		case EventTypes.PlanChoiceApplied:
		case EventTypes.DuelStakesSelected:
		case EventTypes.DuelBoutDeclared:
		case EventTypes.DuelBoutResolved:
		case EventTypes.DuelBoutsComplete:
		case EventTypes.FestivityGuestRolled:
		case EventTypes.FestivityGuestChose:
		case EventTypes.FestivityHostChose:
		case EventTypes.FestivityInsistHostMar:
		case EventTypes.FestivityUpdated:
		case EventTypes.FestivityChallengeIssued:
		case EventTypes.FestivityChallengeDeclined:
		case EventTypes.FestivityDuelTriggered:
		case EventTypes.WarDeclared:
		case EventTypes.DemandResolved:
		case EventTypes.DemandDraftPick:
		case EventTypes.DemandCounterPending:
		case EventTypes.DemandCounterPlaced:
		case EventTypes.DemandRetargeted:
		case EventTypes.RumorTakeConsentRequested:
		case EventTypes.RumorTakeConsentResolved:
		case EventTypes.DecreeCouncilDeclined:
		case EventTypes.DecreeDebateStarted: {
			const { plan_id } = msg.payload as { plan_id: number };
			refreshPlan(ctx, plan_id);
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.DecreeCouncilJoined: {
			const { plan_id } = msg.payload as { plan_id: number };
			refreshPlan(ctx, plan_id);
			// Joining the council mints an ephemeral 'decree' banked die for the
			// roll. Refresh the unspent-banked list so the +1 die shows up the
			// moment the roll opens, rather than only after a manual page refresh.
			refreshBankedDice(ctx);
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.DemandLeverageSet: {
			// Adds dice to the target plan's open roll without going through
			// RollLeverageAdded; refresh dice if it's the active roll.
			const { plan_id, roll_id } = msg.payload as { plan_id: number; roll_id: number };
			// Through the roll fetch guard: a bare getRoll here let a late answer
			// overwrite the dice roll.resolved had just installed.
			if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
				fetchRoll(ctx, ctx.activeRoll);
			} else {
				supersedeRollFetch(ctx, roll_id);
			}
			refreshPlan(ctx, plan_id);
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.WarPlayerJoined:
		case EventTypes.WarBattleCostDue:
		case EventTypes.WarBattleCostPaid:
		case EventTypes.WarPlayerSurrendered:
		case EventTypes.WarAssetSeized:
		case EventTypes.WarPeaceProposed:
		case EventTypes.WarPeaceVote:
		case EventTypes.WarEnded: {
			// War events expose war_id only; refresh all plans so any
			// war-bearing plans pick up updated participants / costs / peace state.
			refreshAllPlans(ctx);
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.LawEnacted: {
			const { law } = msg.payload as { law: Law };
			if (law) {
				const idx = ctx.laws.findIndex((l) => l.id === law.id);
				ctx.laws = idx >= 0 ? ctx.laws.map((l) => (l.id === law.id ? law : l)) : [...ctx.laws, law];
				refetchRecordEditable(ctx);
			}
			break;
		}
		case EventTypes.TreatyAgreed: {
			// Peace terms agreed by everyone in a war, kept on the Laws tab. Public,
			// so every client gets the frame; replacing by id keeps a replay harmless.
			const { treaty } = msg.payload as { treaty: Treaty };
			if (treaty) {
				const idx = ctx.treaties.findIndex((t) => t.id === treaty.id);
				ctx.treaties =
					idx >= 0 ? ctx.treaties.map((t) => (t.id === treaty.id ? treaty : t)) : [...ctx.treaties, treaty];
			}
			break;
		}
		case EventTypes.TruthDeclared: {
			// A truth, listed on the Rumors tab: what a Seek Answers preparer learned before
			// the roll, a declared truth, a truthful answer, or Spread Propaganda's changes to
			// society. Public; replacing by id keeps a replay harmless.
			const { truth } = msg.payload as { truth: Truth };
			if (truth) {
				const idx = ctx.truths.findIndex((t) => t.id === truth.id);
				ctx.truths = idx >= 0 ? ctx.truths.map((t) => (t.id === truth.id ? truth : t)) : [...ctx.truths, truth];
				refetchRecordEditable(ctx);
			}
			break;
		}
		case EventTypes.TruthUpdated: {
			const { truth } = msg.payload as { truth: Truth };
			if (truth) ctx.truths = ctx.truths.map((t) => (t.id === truth.id ? truth : t));
			break;
		}
		case EventTypes.LawUpdated: {
			const { law } = msg.payload as { law: Law };
			if (law) ctx.laws = ctx.laws.map((l) => (l.id === law.id ? law : l));
			break;
		}
		case EventTypes.RumorCreated: {
			const { rumor } = msg.payload as { rumor: Rumor };
			if (rumor) {
				const idx = ctx.rumors.findIndex((r) => r.id === rumor.id);
				ctx.rumors = idx >= 0 ? ctx.rumors.map((r) => (r.id === rumor.id ? rumor : r)) : [...ctx.rumors, rumor];
				refetchRecordEditable(ctx);
			}
			break;
		}
		case EventTypes.RumorUpdated: {
			const { rumor } = msg.payload as { rumor: Rumor };
			if (rumor) ctx.rumors = ctx.rumors.map((r) => (r.id === rumor.id ? rumor : r));
			break;
		}
		case EventTypes.SecretCreated: {
			// A new secret exists. Its existence is public, so bump the asset's
			// secret_count for everyone (the open/struck-eye totals stay live
			// without an asset refetch). The text stays gated — refetch visible
			// secrets so anyone with visibility picks up the content.
			const { asset_id } = msg.payload as { asset_id: number };
			ctx.assets = ctx.assets.map((a) => (a.id === asset_id ? { ...a, secret_count: a.secret_count + 1 } : a));
			refetchSecrets(ctx);
			// Liaise's look picker marks assets the preparer reads in full; this changes that.
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.SecretRevised: {
			// Only words changed (the event carries none): no count, and nobody new can read them.
			refetchSecrets(ctx);
			break;
		}
		case EventTypes.SecretVisibilityGrant: {
			// No new secret — only the viewer's readable set may grow. Refetch
			// visible secrets; secret_count (existence) is unchanged.
			refetchSecrets(ctx);
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.RevealSubmitted:
		case EventTypes.RevealComplete: {
			// Reveal widgets subscribe to these directly; no plan ID in payload.
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.EndgameModeSet: {
			const mode = (msg.payload as { mode: string }).mode;
			// The tally also closed the window and completed the deferred row
			// advance; row.advanced / row_state.changed carry the rest.
			if (ctx.game) ctx.game = { ...ctx.game, ending_mode: mode };
			break;
		}
		case EventTypes.EndgameVoteCast: {
			// EndgameVotePanel owns the ballot and merges this by player_id —
			// the vote is an upsert, so a changed vote must REPLACE that player's
			// entry rather than append a second one (the optimistic-append/WS
			// duplicate trap: two keyed rows for one id freeze reactivity).
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.ShakeUpStepChanged:
		case EventTypes.ShakeUpRolled:
		case EventTypes.ShakeUpSpendOpened:
		case EventTypes.ShakeUpPicked:
		case EventTypes.ShakeUpPickWithdrawn:
		case EventTypes.ShakeUpRoundResolved:
		case EventTypes.ShakeUpSpendCommitted:
		case EventTypes.ShakeUpSpendAbandoned:
		case EventTypes.ShakeUpEnded: {
			if (msg.type === EventTypes.ShakeUpStepChanged && ctx.game) {
				const p = msg.payload as { category: string; step: number };
				ctx.game = { ...ctx.game, shake_up_category: p.category, shake_up_step: p.step };
			}
			window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
			break;
		}
		case EventTypes.PrologueChoiceClaimed:
		case EventTypes.PrologueRankingStepChanged:
		case EventTypes.PrologueTrackRanked:
		case EventTypes.PrologueExtraPeerCreated:
		case EventTypes.PrologueClosingReadyChanged: {
			// Step changes update the game's ranking_step locally so the
			// view re-renders the right sub-flow without a full reload.
			if (msg.type === EventTypes.PrologueRankingStepChanged && ctx.game) {
				const step = (msg.payload as { step: string }).step;
				ctx.game = { ...ctx.game, prologue_ranking_step: step ? (step as Game['prologue_ranking_step']) : null };
			}
			ctx.prologue.events.relay(msg.type, msg.payload);
			break;
		}
	}
}

/** The list with `plan` in its place, or added: a plan born resolving has no plan.prepared on this page. */
function withPlan(plans: Plan[], plan: Plan): Plan[] {
	return plans.some((p) => p.id === plan.id) ? plans.map((p) => (p.id === plan.id ? plan : p)) : [...plans, plan];
}

/**
 * Mirror a plan onto the public record's per-row plan list so its chip
 * appears/updates without a full reload. `row_number` is null while a
 * variable-delay plan (Make War / Clandestinely Liaise) awaits its delay
 * reveal; the reveal closing assigns the real row and re-broadcasts the plan,
 * so we upsert into the assigned row and drop any stale copy from another row.
 */
function upsertPlanIntoRecord(ctx: WSContext, plan: Plan) {
	if (plan.row_number == null) return;
	const targetRow = plan.row_number;
	ctx.recordRows = ctx.recordRows.map((row) => {
		const without = row.plans.filter((p) => p.id !== plan.id);
		if (row.row_number === targetRow) {
			// Insert by row_order so the live record matches resolution order
			// (and a reload, which sorts by row_order). Appending instead would
			// show plans in arrival order — e.g. a Make Demands plan slotted in
			// before its target, or a delay-reveal war landing on a busy row,
			// would display out of sequence until the next full reload.
			return { ...row, plans: [...without, plan].sort((a, b) => a.row_order - b.row_order) };
		}
		// Leave untouched rows referentially stable to avoid needless rerenders.
		return without.length === row.plans.length ? row : { ...row, plans: without };
	});
}

/**
 * Re-fetch the plan tokens so the prep-grid pips stay accurate. Called when a
 * token may have appeared (plan.prepared) or been cleared (rankings.updated).
 * Best-effort: a failed fetch is harmless because the next resync refills them.
 */
function refreshPlanTokens(ctx: WSContext) {
	const land = startListRead(ctx, 'planTokens');
	listPlanTokens(ctx.gameID)
		.then((d) => land(d.tokens))
		.catch(() => {
			/* ignore — resync keeps us in sync */
		});
}

/**
 * Re-fetch the board the next ranking update leaves (the Rankings sheet's After
 * chip). The server computes it from the plans already prepared, the same for
 * every seat, so any event that adds or clears a token, or moves the row or the
 * rankings, asks again rather than patching. A response applies only while it is
 * still the latest request (#lib/record/projectedRankings), and one that lacks the field
 * (a server older than this client) changes nothing. Best-effort: a failed fetch
 * leaves the old board until the next event or resync.
 */
export function refreshProjectedRankings(ctx: WSContext) {
	const seq = ctx.projectedGuard.next();
	getRankings(ctx.gameID)
		.then((d) => {
			adoptProjected(ctx.projectedGuard, seq, d.projected_rankings, (board) => {
				ctx.projectedRankings = board;
			});
		})
		.catch(() => {
			/* the next event or resync refills it */
		});
}

// Latest-wins guard for single-plan refetches. A fetch answers with the plan as
// it stood when the server read it, but the response can land after a later WS
// event already patched the plan (or after a newer fetch) — and writing it back
// would roll the plan backwards. A duel that settles itself fires a burst of
// plan events within milliseconds, so a `resolving` snapshot used to overwrite
// the `plan.resolved` patch and leave the finished panel on screen until a
// reload. Every fetch, and every WS patch that carries plan state, takes a new
// sequence number; a response only applies if it still holds the latest one.
const planSeq = new Map<number, number>();
function nextPlanSeq(planID: number): number {
	const seq = (planSeq.get(planID) ?? 0) + 1;
	planSeq.set(planID, seq);
	return seq;
}

function refreshPlan(ctx: WSContext, planID: number) {
	const seq = nextPlanSeq(planID);
	getPlan(planID)
		.then((detail) => {
			if (planSeq.get(planID) !== seq) return;
			const patched = () => withPlan(ctx.plans, detail.plan);
			ctx.landRead({
				plans: patched(),
				// Asked again: it may have waited, and something newer spoken for the plan since.
				apply: () => {
					if (planSeq.get(planID) === seq) ctx.plans = patched();
				},
			});
		})
		.catch(() => {
			// Nothing waits on a read that something newer has spoken for.
			if (planSeq.get(planID) !== seq) return;
			// A dropped single-plan refetch would otherwise leave this client stuck
			// on stale plan state — e.g. a resolved take-consent that never advances
			// to "hide source" until a manual page refresh. Fall back to a full
			// plans reload (the same path a manual refresh takes) so we self-heal.
			refreshAllPlans(ctx);
		});
}

// The same guard for the whole list: an older list must not land over a newer one.
let planListSent = 0;
let planListApplied = 0;

/** The list as read, except for the plans something newer has spoken for since it was asked for. */
function mergePlans(current: Plan[], read: Plan[], since: ReadonlyMap<number, number>): Plan[] {
	const newer = (p: Plan) => planSeq.get(p.id) !== since.get(p.id);
	const merged = read.map((p) => (newer(p) ? (current.find((c) => c.id === p.id) ?? p) : p));
	// A plan the socket added after the read was sent is not in it.
	return [...merged, ...current.filter((c) => newer(c) && !read.some((p) => p.id === c.id))];
}

/**
 * Reads the plan list and resolves to the step that puts it on the page, so a caller with other
 * reads of its own can write them all in one go. Rejects if the read fails.
 */
export async function readPlans(ctx: WSContext): Promise<() => void> {
	const sent = ++planListSent;
	const since = new Map(planSeq);
	const { plans } = await listPlans(ctx.gameID);
	return () => {
		const merged = () => mergePlans(ctx.plans, plans, since);
		if (sent < planListApplied) return;
		ctx.landRead({
			plans: merged(),
			apply: () => {
				if (sent < planListApplied) return;
				planListApplied = sent;
				ctx.plans = merged();
			},
		});
	};
}

// Latest-wins for the scene: a read sent before the scene ended or started must not undo it.
let sceneSeq = 0;

// The newest read sent has dropped every answer asked before it, so when it fails nothing else is coming:
// it is asked again by itself, more slowly each time, until one lands. Not the whole table's job: the rest
// of a load stands without the scene, and failing the load on it would reload the table for as long as this
// one read failed.
const sceneRetries = new WeakMap<WSContext, BackoffRetry>();
function sceneRetry(ctx: WSContext): BackoffRetry {
	let retry = sceneRetries.get(ctx);
	if (!retry) {
		retry = backoffRetry(() => void readActiveScene(ctx));
		sceneRetries.set(ctx, retry);
	}
	return retry;
}

/** The page is going: ask for nothing more. */
export function stopReadRetries(ctx: WSContext): void {
	sceneRetry(ctx).destroy();
}

/** Reads the scene in play and puts it on the page. A read that fails leaves the screen alone, and
 *  is asked again. */
export async function readActiveScene(ctx: WSContext): Promise<void> {
	const seq = ++sceneSeq;
	const data = await getActiveScene(ctx.gameID).catch(() => null);
	if (seq !== sceneSeq) return;
	if (!data) {
		sceneRetry(ctx).failed();
		return;
	}
	sceneRetry(ctx).succeeded();
	ctx.landRead({
		turnSceneID: data.scene?.kind === 'turn' ? data.scene.id : null,
		apply: () => {
			if (seq !== sceneSeq) return;
			ctx.activeScene = data.scene;
			ctx.activeScenePeers = data.peers;
		},
	});
}

/**
 * The page's resync reads the plans and the scene itself: call this as its reads go out. Every read
 * sent before is older than what they will say, and is dropped. The returned step writes their answer
 * and then applies whatever is still waiting, in one frame. A read sent since is newer than the
 * resync's: whether it has landed, is waiting or is still out, it stands. A `scene` of null is a read
 * that failed: it leaves the screen's, and is asked again.
 */
export function startResync(ctx: WSContext, flush: () => void) {
	const sent = ++planListSent;
	planListApplied = sent;
	for (const planID of planSeq.keys()) nextPlanSeq(planID);
	const since = new Map(planSeq);
	const sceneAsked = ++sceneSeq;
	return (plans: Plan[], scene: { scene: Scene | null; peers: ScenePeerView[] } | null) => {
		if (planListApplied === sent) ctx.plans = mergePlans(ctx.plans, plans, since);
		if (sceneAsked === sceneSeq) {
			if (scene) {
				ctx.activeScene = scene.scene;
				ctx.activeScenePeers = scene.peers;
				sceneRetry(ctx).succeeded();
			} else {
				sceneRetry(ctx).failed();
			}
		}
		flush();
	};
}

// Latest-wins guard for the active roll's fetch — the same shape as planSeq
// above, but the table shows one roll at a time, so one counter per page
// (keyed by its ctx) rather than one per id. One at a time holds because only
// one non-shake-up roll can be open (a partial unique index), and the shake-up
// opens the next roller's roll in the same request that resolves the previous
// one: roll.resolved(N) is followed at once by roll.created(N+1), and the
// single slot plus the sequence number below keep N's late answer out.
//
// roll.created fetches the roll, and the response can land after later events
// about that roll. The roll event handlers only patch a roll that is already
// on screen, so with the fetch still out they dropped the event, and the older
// response then installed the roll as it stood before it: "Dice roll in
// progress…" on a roll that had resolved, or a duel's choices that never came,
// until a reload. A fetch now applies only while it still holds the latest
// sequence number. Anything that would have patched a roll that is still
// loading takes a new number (dropping the stale fetch) and fetches again.
//
// The page's own resync (loadGameState, on load and on every reconnect) reads
// the active roll too, and is a third writer of the same four fields. It used
// to write them unguarded, which went wrong both ways: a snapshot read before
// a roll resolved could land after roll.resolved and put the unresolved roll
// back, and a snapshot that read "no roll" (the plan had finished) could be
// undone by a roll fetch still out for that roll. So the resync draws from this
// counter as well (syncActiveRoll): its answer applies only if no roll event or
// fetch took a newer number while it was out, and an answer that does apply
// takes a number itself, which drops any fetch still out. Resyncs also queue
// behind each other by generation: a reconnect can start one while another is
// still out, and only the newest answer may apply, however they land.
// While the newest resync is out, a roll event treats it like an in-flight
// fetch of the roll on screen: it supersedes it with a fetch, so the resync's
// older answer is not the last word and the roll still ends up complete.
interface RollFetchState {
	/** Every roll fetch, and every resync answer that applies, takes the next. */
	seq: number;
	/** The roll whose fetch is in flight (as announced, or as on screen), or
	 *  null once that fetch has landed or been superseded. */
	inFlight: DiceRoll | null;
	/** Taken by each page resync as it starts, so a later one supersedes an
	 *  earlier one. Separate from seq: a resync that fails must not cost a
	 *  fetch still out its number. */
	resyncGen: number;
	/** The newest resync is still out: no answer, failure or newer number yet. */
	resyncPending: boolean;
	/** Rolls the socket has announced (roll.created), or a cast's answer has brought: see `castRollAnswer`. */
	announced: Set<number>;
}
const rollFetchStates = new WeakMap<WSContext, RollFetchState>();
function rollFetchState(ctx: WSContext): RollFetchState {
	let state = rollFetchStates.get(ctx);
	if (!state) {
		state = { seq: 0, inFlight: null, resyncGen: 0, resyncPending: false, announced: new Set() };
		rollFetchStates.set(ctx, state);
	}
	return state;
}

/** True while a fetch for this roll is in flight and nothing newer has landed. */
function rollFetchInFlight(ctx: WSContext, rollID: number): boolean {
	return rollFetchState(ctx).inFlight?.id === rollID;
}

/** True while the newest page resync is out and nothing newer has taken a number. */
function rollSyncPending(ctx: WSContext): boolean {
	return rollFetchState(ctx).resyncPending;
}

/**
 * Takes the next number. Any fetch or resync answer that holds an older one is
 * dropped when it lands, and the resync still out has been outdated, so it is
 * no longer pending. Every writer of the counter goes through here.
 */
function takeNumber(state: RollFetchState): number {
	state.inFlight = null;
	state.resyncPending = false;
	return ++state.seq;
}

/**
 * The page's resync of the active roll: awaits `read` and installs the answer
 * (or clears the roll, when the answer has none), unless it has been
 * outdated. The ticket is taken before the await, in the caller's own tick, so
 * an event that arrives while the read is out counts as newer than it:
 *
 * - a roll event or fetch took a number since: that one is newer than this
 *   snapshot, whenever the server read it;
 * - a later resync started: it owns the answer now (a reconnect can start one
 *   while another is out, and landing order says nothing about which read is
 *   newer).
 *
 * An answer that applies takes a number itself, which drops a fetch still out;
 * otherwise a fetch for a roll this answer just cleared would put it straight
 * back. A read that fails costs nothing: it rejects, and a fetch still out is
 * untouched. Shake-up rolls never reach the voting stage, so the
 * endgame resync passes `votes: false` to leave the ballot as it is.
 */
export async function syncActiveRoll(
	ctx: WSContext,
	read: Promise<ActiveRollPayload>,
	{ votes = true }: { votes?: boolean } = {},
): Promise<void> {
	const state = rollFetchState(ctx);
	const seq = state.seq;
	const gen = ++state.resyncGen;
	state.resyncPending = true;
	let data: ActiveRollPayload;
	try {
		data = await read;
	} finally {
		// This resync is over, answered or failed; unless a later one has taken
		// over the flag.
		if (state.resyncGen === gen) state.resyncPending = false;
	}
	if (state.resyncGen !== gen || state.seq !== seq) return;
	takeNumber(state);
	if (data.roll) {
		state.announced.add(data.roll.id); // as far as castRollAnswer goes, the server told us of it
		ctx.activeRoll = data.roll;
		ctx.activeRollDice = data.dice;
		if (votes) ctx.activeRollVotes = data.votes;
		ctx.activeRollParticipants = data.participants;
	} else {
		// No active roll server-side (none open, and any plan-linked roll's plan
		// has finished resolving): clear any stale one.
		ctx.activeRoll = null;
		ctx.activeRollDice = [];
		if (votes) ctx.activeRollVotes = [];
		ctx.activeRollParticipants = [];
	}
	// After the roll, and only for an answer that applies: a stale "nothing waits" must not drop a
	// roll an event has just brought.
	ctx.rollWaiting(data.waiting);
}

/** How many times a roll's fetch is asked in all, and how long it waits between asks. */
export const ROLL_FETCH_TRIES = 3;
export const ROLL_RETRY_MS = 1500;

/**
 * Fetches `roll` and installs the answer, unless something newer has started
 * since. A fetch that fails is asked again after a short wait, up to
 * ROLL_FETCH_TRIES in all, and only while it is still the latest: the server
 * answers a roll whole or not at all (its dice, votes and participants come
 * together), so one failed ask leaves all three missing, and nothing else would
 * bring them. The screen is left as it is until an answer lands. After the last
 * failure the page asks for the whole table, which reads the roll and is asked
 * again until it lands (`loadGameState`); until then `roll`, as it was announced
 * and marked unread, is what a screen empty of it shows.
 */
function fetchRoll(ctx: WSContext, roll: DiceRoll) {
	const state = rollFetchState(ctx);
	const seq = takeNumber(state);
	state.inFlight = roll;
	// True, and clears the in-flight mark, only if this fetch is still the latest.
	const claimLatest = () => {
		if (state.seq !== seq) return false;
		state.inFlight = null;
		return true;
	};
	const ask = (left: number) => {
		getRoll(roll.id)
			.then((data) => {
				if (!claimLatest()) return;
				ctx.activeRoll = data.roll;
				ctx.activeRollDice = data.dice;
				ctx.activeRollVotes = data.votes;
				ctx.activeRollParticipants = data.participants;
			})
			.catch(() => {
				if (state.seq !== seq) return;
				if (left > 1) {
					// Still marked in flight, so an event for this roll in the meantime
					// supersedes the wait with a fetch of its own.
					setTimeout(() => {
						if (state.seq === seq) ask(left - 1);
					}, ROLL_RETRY_MS);
					return;
				}
				if (!claimLatest()) return;
				// A resolution that got here first has already put the roll on screen;
				// the announced roll predates it, so only fill an empty screen.
				if (ctx.activeRoll?.id !== roll.id) showUnread(ctx, roll);
				// Also for a roll already on screen: it has gone without what the fetch was for.
				void ctx.loadGameState();
			});
	};
	ask(ROLL_FETCH_TRIES);
}

/** Puts a roll on screen before its dice, votes and players have been read. The panel says it is
 *  loading rather than drawing a roll with nobody on it. */
function showUnread(ctx: WSContext, roll: DiceRoll): void {
	ctx.activeRoll = { ...roll, unread: true };
	ctx.activeRollDice = [];
	ctx.activeRollVotes = [];
	ctx.activeRollParticipants = [];
}

/**
 * An event arrived about a roll. If that roll's fetch is still out, the fetch
 * predates the event and the handler's patch may have found no roll to patch,
 * so supersede the fetch with a new one. A no-op once the fetch has landed.
 *
 * A page resync still out is the same: its snapshot may predate the event, and
 * would overwrite what the handler patches in. When the roll is on screen,
 * supersede the resync too, with a fetch of that roll. A roll that isn't on
 * screen is left to the resync, which may be the only thing that brings it.
 */
function supersedeRollFetch(ctx: WSContext, rollID: number) {
	const state = rollFetchState(ctx);
	if (state.inFlight?.id === rollID) fetchRoll(ctx, state.inFlight);
	else if (state.resyncPending && ctx.activeRoll?.id === rollID) fetchRoll(ctx, ctx.activeRoll);
}

/**
 * The answer to a cast (the request that opens a plan's roll), with the roll as it was cast. The
 * socket announces every roll too, with roll.created and the events after it, and the two
 * connections don't keep order, so the answer can reach the page after the socket's roll has been
 * fetched, patched, resolved and even cleared. It is the older word then: putting it on screen
 * reset the roller's page to the vote with nobody on the roll, for good.
 *
 * So the answer is put on screen, as cast, only while nothing newer says anything about the roll:
 *  - the roll is already on screen: the socket's copy is fresher, leave it;
 *  - the socket announced it (roll.created, or a resync brought it) and its fetch has landed or been
 *    dropped: whatever it showed since is the newer word, even when that was nothing (the roll was
 *    resolved and cleared), so drop the answer;
 *  - the socket announced it without its dice and players (a server before they were carried) and
 *    its fetch is still out: nothing is on screen yet, and the caster would keep seeing the step
 *    before until the fetch lands (seconds, on a slow line, or with retries). Show the answer now;
 *    the fetch, which is still the latest, overwrites it;
 *  - the socket has not spoken (late, or down): show it now and fetch the rest, which a page with
 *    no socket event never had; roll.created arriving after that is only a second fetch.
 */
export function castRollAnswer(ctx: WSContext, roll: DiceRoll): void {
	const state = rollFetchState(ctx);
	if (ctx.activeRoll?.id === roll.id) return;
	const fetchOut = state.inFlight?.id === roll.id;
	if (state.announced.has(roll.id) && !fetchOut) return;
	showUnread(ctx, roll);
	if (!fetchOut) {
		state.announced.add(roll.id);
		fetchRoll(ctx, roll);
	}
}

/**
 * The plan finished and its roll is cleared with it (plan.resolved). A fetch
 * for that roll still in flight would put it straight back, so drop it. So
 * would a resync still out, if the roll on screen is this plan's.
 */
function dropRollFetchOfPlan(ctx: WSContext, planID: number) {
	const state = rollFetchState(ctx);
	if (state.inFlight?.plan_id === planID || (state.resyncPending && ctx.activeRoll?.plan_id === planID)) {
		takeNumber(state);
	}
}

function refreshAllPlans(ctx: WSContext) {
	readPlans(ctx)
		.then((land) => land())
		// The last thing that would have brought the plan up to date: load the table.
		.catch(() => void ctx.loadGameState());
}
