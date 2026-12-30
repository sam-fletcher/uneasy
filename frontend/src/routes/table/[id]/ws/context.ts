// What the socket's handlers and reads see of the table page.

import type { EventTypes, WSMessage } from '#lib/sync/ws.js';
import type { LoadReason } from '#lib/motion/watchGate.js';
import type { StepRead } from '#lib/sync/handOff.js';
import type { OfStep } from '#lib/shakeUp/shakeUpStep.js';
import type {
	Game,
	Player,
	PresenceMember,
	ToneTopic,
	Ranking,
	Asset,
	Law,
	Rumor,
	Treaty,
	Truth,
	Secret,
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
import type { ChatFeedContext } from '#lib/chat/chatFeed.js';
import type { TypingWho } from '#lib/table/tableHeader.js';
import type { ToneWrite } from '#lib/tones/toneWrites.js';
import type { LatestWins } from '#lib/record/projectedRankings.js';
import type { RecordEditable } from '#lib/record/recordEditable.js';
import type { PrologueTable } from '#lib/prologue/table.svelte.js';

/**
 * Mutable view of the table page's WS-synced state. Its fields are reactive
 * accessors the page supplies, so assigning one updates the screen.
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
	/** In-flight tone writes by topic id — see #lib/tones/toneWrites. The
	 *  tone.updated handler reads it (and never writes it), to tell this client's own tone.updated echoes from
	 *  another player's edit; the payload carries no originating player id. */
	readonly toneWrites: Map<number, ToneWrite>;
	/** Fetches this player's own view of one topic, after another player's write
	 *  to it (their floor may have moved even if the tile did not). Never over the
	 *  player's own taps: see refreshToneTopic in #lib/tones/toneWrites. */
	refreshTone: (topicID: number) => void;
	rankings: Ranking[];
	/** The Rankings sheet's After board; null while no update is ahead. Written
	 *  by refreshProjectedRankings and the page's resync, both through `projectedGuard`. */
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

export type EventType = (typeof EventTypes)[keyof typeof EventTypes];
/** What one live message does to the page. */
export type Handler = (ctx: WSContext, msg: WSMessage) => void;
/** A subject's table of them, by message type. */
export type Handlers = Partial<Record<EventType, Handler>>;
