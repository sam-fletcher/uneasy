// ws-handlers.ts — the WebSocket message dispatcher for the table page,
// extracted from +page.svelte. handleWSMessage mutates the page's reactive
// state through a WSContext whose accessors are backed by the component's
// $state runes, so assignments here stay reactive in the component.

import { EventTypes, type WSMessage } from '#lib/sync/ws.js';
import { applyVoteCast } from '#lib/roll/rollVotes.js';
import { fileDraft } from '#lib/plans/turnDraft.js';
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
	ChatPost,
	SceneEntry,
	RowState,
	Scene,
	ScenePeerView,
	SceneSetupDraft,
	PreparePlanDraft,
	DiceRoll,
	DiceRollDie,
	VoteView,
	RollParticipant,
	Plan,
} from '#lib/api/index.js';
import { appendLivePost, replacePost } from '#lib/chat/chatFeed.js';
import { rollLine } from '#lib/roll/rollLine.js';
import { chatOutboxSeen } from '#lib/chat/chatOutbox.js';
import { acceptToneEcho } from '#lib/tones/toneWrites.js';
import { hasRoundState } from '#lib/prologue/claimApply.js';
import type { WSContext } from './ws/context.js';
import { refreshPlanTokens, refreshProjectedRankings } from './ws/reads.js';
import { nextPlanSeq, nextSceneSeq, refreshPlan, refreshAllPlans, withPlan } from './ws/stepReads.js';
import {
	dropRollFetchOfPlan,
	fetchRoll,
	refreshBankedDice,
	rollFetchInFlight,
	rollFetchState,
	rollSyncPending,
	supersedeRollFetch,
} from './ws/rollReads.js';
import { closeRecordEditing, refetchRecordEditable } from './ws/record.js';
import { applyMarginaliaAdded, establishThroneIfMonarch, refetchSecrets } from './ws/assets.js';
import { upsertPlanIntoRecord } from './ws/plans.js';

export type { WSContext };
export { markWrites, refreshProjectedRankings, startListRead, tableReads } from './ws/reads.js';
export { readActiveScene, readPlans, startResync, stopReadRetries } from './ws/stepReads.js';
export { castRollAnswer, syncActiveRoll, ROLL_FETCH_TRIES, ROLL_RETRY_MS } from './ws/rollReads.js';
export { startEditableRead } from './ws/record.js';
export { applyMarginaliaAdded, refetchSecrets };
export { readEndgame } from './ws/endgame.js';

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
			nextSceneSeq();
			// activeScene is content state (which scene is showing); rowState
			// is step state. Both need to update — the latter via
			// RowStateChanged, which arrives separately.
			ctx.activeScene = null;
			ctx.activeScenePeers = [];
			break;
		}
		case EventTypes.SceneStarted: {
			nextSceneSeq();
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
				nextSceneSeq();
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
