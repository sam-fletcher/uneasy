<!--
  Game shell: loads full game state, routes to phase-specific views, and frames
  them. The frame is a title bar (Home, the table's title, Help) and the player
  row, both as wide as the column group below them, above three panes: the Public Record, Play and Chat.
  A wide window shows the panes as columns and a narrow one swaps them with
  tabs (see lib/breakpoints.ts and docs/style/layout-widths.md "Layout widths"). The data and the
  live updates live here; the pieces of the frame are in lib/components/table/.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/modalShell.css';
	import '#lib/components/shared/statusText.css';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import {
		getGameState,
		getMe,
		touchActivity,
		addToneTopic,
		listAssets,
		getFullRecord,
		getActiveRollForGame,
		listBankedDice,
		listPlans,
		listPlanTokens,
		getVisibleSecrets,
		markLawsSeen,
		markRumorsSeen,
		markRankingsSeen,
		markTonesSeen,
		listLaws,
		listRumors,
		getSeenMarkers,
		getActiveScene,
		type Scene,
		type ScenePeerView,
		type SceneSetupDraft,
		type PreparePlanDraft,
		type RowState,
		type Account,
		getRoll,
	} from '#lib/api/index.js';
	import { announceResync, createConnection, type LoadOutcome, type WSMessage } from '#lib/sync/ws.js';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { clearConnection, publishConnection, setConnectionDown } from '#lib/sync/connectionStatus.svelte.js';
	import { readTableSnapshot, writeTableSnapshot, type TableSnapshot } from '#lib/sync/pageCache.js';
	import { provideSavedTextOwner, pruneSaved, type TableProgress } from '#lib/savedText.svelte.js';
	import { createResyncOrder } from '#lib/sync/resyncOrder.js';
	import { NOTHING_EDITABLE, type RecordEditable } from '#lib/record/recordEditable.js';
	import { logBoundaryError } from '#lib/boundaryError.js';
	import { reportRenderCrash } from '#lib/renderCrash.js';
	import {
		handleWSMessage as runWSMessage,
		syncActiveRoll,
		castRollAnswer,
		tableReads,
		startListRead,
		startEditableRead,
		readEndgame,
		markWrites,
		readPlans,
		readActiveScene,
		startResync,
		stopReadRetries,
		refreshProjectedRankings,
		applyMarginaliaAdded,
		refetchSecrets,
		type WSContext,
	} from './ws-handlers';
	import {
		reconnectResync,
		stopCatchUp,
		countUnread,
		hasUnreadMention,
		type ChatFeedContext,
	} from '#lib/chat/chatFeed.js';
	import { useChatOutbox } from '#lib/chat/chatOutboxState.svelte.js';
	import { chatWindowOf } from '#lib/chat/chatEdit.js';
	import {
		applyToneView,
		cycleToneStatus,
		newToneCounters,
		paintOwn,
		refreshToneTopic,
		type ToneWrite,
		type ToneWriteContext,
	} from '#lib/tones/toneWrites.js';
	import type {
		Game,
		Player,
		ToneTopic,
		Ranking,
		Asset,
		Law,
		Rumor,
		Treaty,
		Truth,
		ChatPost,
		RecordRow,
		LateArrival,
		PresenceMember,
		PlayerActivity,
		DiceRoll,
		DiceRollDie,
		VoteView,
		RollParticipant,
		BankedDie,
		Plan,
		PlanToken,
		Secret,
		ProjectedRankings,
	} from '#lib/api/index.js';
	import MainEventView from '#lib/components/phases/MainEventView.svelte';
	import RollSheet from '#lib/components/roll/RollSheet.svelte';
	import { createRollSheet } from '#lib/roll/rollSheet.svelte.js';
	import { closeListedSheets, sheetOver } from '#lib/sheets/sheetList.svelte.js';
	import { createTypingInPlay } from '#lib/roll/typingInPlay.svelte.js';
	import { closePeek } from '#lib/peek/assetPeek.svelte.js';
	import PublicRecord from '#lib/components/PublicRecord.svelte';
	import TableTitleBar from '#lib/components/table/TableTitleBar.svelte';
	import PlayerRow from '#lib/components/table/PlayerRow.svelte';
	import { createMuteMarks } from '#lib/notifications/muteMarks.js';
	import ShellColumn from '#lib/components/table/ShellColumn.svelte';
	import PaneName from '#lib/components/table/PaneName.svelte';
	import PaneTabs from '#lib/components/table/PaneTabs.svelte';
	import RecordTabs from '#lib/components/table/RecordTabs.svelte';
	import TonesSheet from '#lib/components/table/TonesSheet.svelte';
	import {
		leftPaneOf,
		panesShown,
		tabBarFor,
		paneMarksFor,
		type PaneId,
		type PaneMarkState,
		type RecordTab,
	} from '#lib/components/table/panes.js';
	import LobbyView from '#lib/components/phases/LobbyView.svelte';
	import PrologueView from '#lib/components/phases/PrologueView.svelte';
	import ShakeUpView from '#lib/components/phases/ShakeUpView.svelte';
	import WatcherPingRow from '#lib/components/shared/WatcherPingRow.svelte';
	import { copyPresence, pingRowVisible, type CopyPresence } from '#lib/notifications/pingMe.js';
	import { trackPushState } from '#lib/notifications/pushState.svelte.js';
	import { pushDevices } from '#lib/notifications/pushDevices.js';
	import EndedView from '#lib/components/phases/EndedView.svelte';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';
	import LawsRumors from '#lib/components/LawsRumors.svelte';
	import RetinueView from '#lib/components/RetinueView.svelte';
	import ChatPanel from '#lib/components/ChatPanel.svelte';
	import { createRollsSeen } from '#lib/roll/rollsSeen.svelte.js';
	import { openHelp } from '#lib/sheets/helpPanel.svelte.js';
	import type { WaitingOnState } from '#lib/table/waitingOn.js';
	import { stepHeading } from '#lib/table/stepHeading.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { tableTitle } from '#lib/table/tableTitle.js';
	import { createPrologueTable } from '#lib/prologue/table.svelte.js';
	import { adoptProjected, createLatestWins } from '#lib/record/projectedRankings.js';
	import { tableLayout } from '#lib/table/tableLayout.svelte.js';
	import { provideSheetHost } from '#lib/sheets/sheetHost.js';
	import { createTableMotion, provideTableMotion } from '#lib/motion/tableMotion.js';
	import { ownMove } from '#lib/motion/ownMove.js';
	import { copyDim } from '#lib/motion/copyDim.js';
	import { provideLandRead, provideReadAhead } from '#lib/sync/handOffContext.js';
	import { createHandOff, HAND_OFF_MAX_MS, within } from '#lib/sync/handOff.js';
	import type { OfStep } from '#lib/shakeUp/shakeUpStep.js';
	import { draftToDraw } from '#lib/plans/turnDraft.js';
	import type { LoadReason } from '#lib/motion/watchGate.js';
	import { hasNewEntries, seenThrough, type Revisioned } from '#lib/record/lawsRumorsSeen.js';
	import {
		advanceRankingsMarker,
		advanceTonesMarker,
		mergeSeenMarkers,
		rereadCouldClearADot,
		dividerMarkerAfterReread,
		chatOnScreenForDivider,
	} from '#lib/table/seenMarkers.js';
	import { latestRankingUpdate, rankingsDot } from '#lib/record/rankingsSheet.js';
	import {
		tonesDot,
		tonesSeenThrough,
		ownWriteMovesMarker,
		withToneRev,
		dotBeforeOwnWrite,
	} from '#lib/tones/tonesSeen.js';
	import { chipDots } from '#lib/assets/assetNews.js';
	import { closedRolls } from '#lib/sync/pageCache.js';
	import { AssetNewsState, ASSET_NEWS_EVENTS } from '#lib/assets/assetNewsState.svelte.js';
	import { provideSecretCounts } from '#lib/assets/secretCountsContext.js';
	import { provideAssetPeek, provideAssetPeekLayer } from '#lib/peek/assetPeek.svelte.js';
	import PeekLayer from '#lib/components/peek/PeekLayer.svelte';
	import { provideSuccession } from '#lib/assets/successionContext.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { RecordJump } from '#lib/record/recordJump.svelte.js';
	import { atRiskForPhase, typingIndicatorLabel, typingNames, type TypingWho } from '#lib/table/tableHeader.js';
	import { trackTableUse, type TableUse } from '#lib/table/tableUse.js';
	import { scenePeerAssets } from '#lib/chat/chatMentions.js';

	const gameID = $derived(page.params.id as string);

	// Whether a change is being made under the player's eye, so it may move: the chips' clock,
	// the step heading and the title bar ask it (#lib/motion/watchGate).
	const motion = createTableMotion();
	provideTableMotion(motion.gate);

	// ── Core state ────────────────────────────────────────────────────────────
	let game = $state<Game | null>(null);
	let players = $state<Player[]>([]);
	let toneTopics = $state<ToneTopic[]>([]);
	let rankings = $state<Ranking[]>([]);
	// The Rankings sheet's After board: the next ranking update run on the plans
	// already prepared, the same for every seat. Null while none is ahead (before
	// the main event, from row 13). Kept on the server's latest by the
	// guard below, which the WS handlers share: see #lib/record/projectedRankings.
	let projectedRankings = $state<ProjectedRankings | null>(null);
	const projectedGuard = createLatestWins();
	let assets = $state<Asset[]>([]);
	let laws = $state<Law[]>([]);
	// Agreed peace terms, listed under the laws (migration 061).
	let treaties = $state<Treaty[]>([]);
	let rumors = $state<Rumor[]>([]);
	let truths = $state<Truth[]>([]);
	// Which of the four lists' entries the viewer may edit now (#lib/record/recordEditable).
	let recordEditable = $state<RecordEditable>(NOTHING_EDITABLE);
	let members = $state<PresenceMember[]>([]);
	// Durable per-seat presence ("last here 3h ago") and reminder reachability.
	// Distinct from `members`, which is live socket state: this survives a
	// redeploy and answers "has anyone been here since?", which is the question
	// a stalled async game actually raises.
	let playerActivity = $state<PlayerActivity[]>([]);
	let secrets = $state<Secret[]>([]);
	// The server's word for when a secret written now stops being revisable ("Row 3").
	let secretRevisableUntil = $state<string | null>(null);
	let currentPlayerID = $state<number | null>(null);
	// The Prologue's round and live events for this table. The round store is the one home of the
	// open round: the table's state, the sheets, a claim's reply and each prologue.turn_advanced
	// event all hand it in (it keeps the newest by claims_made), and the title bar ("Prologue ·
	// Round 2"), the retinue's marginalia cap and PrologueView only read it. It lives here, not
	// in PrologueView, because the title bar is outside the view and must have the round from the
	// first paint. The channel carries the other prologue.* events from the socket to the view.
	const prologue = createPrologueTable();
	// Load errors only — the reason the page has no data, or stale data. It is
	// sticky (it explains an empty screen), it renders under the header where
	// the missing content would be, and it is cleared *only* by a successful
	// load. Action failures get their own state next to the control that
	// raised them; they must never land here. See adr/ERROR_HANDLING_PLAN.md:
	// this used to be one variable for both, so the resync clear below wiped
	// action errors seconds after they appeared, and action errors rendered
	// under the header — behind whichever modal had raised them.
	let loadError = $state('');
	let loading = $state(true);

	// Derived helpers
	// One consumer, deliberately: the lobby, where the facilitator is the only
	// player who can start the prologue. The flag reaches no other view — it
	// gates nothing else a player can see, and the app names the facilitator in
	// prose where it matters (the lobby verdict, the ending vote's tie-break)
	// rather than tagging their seat (owner, 2026-08-16).
	const isFacilitator = $derived(
		currentPlayerID != null && players.some((p) => p.id === currentPlayerID && p.is_facilitator),
	);

	// Typed text is saved on this device per seat (lib/savedText). Every field below names its
	// own step; this says whose seat it is.
	const textOwner = $derived(currentPlayerID == null ? null : { gameID: Number(gameID), playerID: currentPlayerID });
	provideSavedTextOwner(() => textOwner);

	// ── Typing indicators ─────────────────────────────────────────────────────
	let typingWho = $state<TypingWho[]>([]);
	let typingMap = new Map<number, TypingWho>();
	let typingTimeouts = new Map<number, ReturnType<typeof setTimeout>>();

	// ── Public record + unified chat feed ─────────────────────────────────────
	let recordRows = $state<RecordRow[]>([]);

	// Chat Overhaul Phase 2: the feed's state lives here (owned by the page,
	// like every other piece of table state), wired into a ChatFeedContext
	// (see #lib/chat/chatFeed) whose fields are get/set accessors over these runes
	// — the same pattern ws-handlers.ts uses for the rest of WSContext. Pass
	// `chatFeed` itself down to ChatPanel and into wsCtx rather than threading
	// each field as a separate prop.
	let chatFeedPosts = $state<ChatPost[]>([]);
	let chatFeedMode = $state<'live' | 'history'>('live');
	let chatHasMoreBefore = $state(false);
	let chatHasMoreAfter = $state(false);
	let chatLastReadPostID = $state(0);
	let chatInitialReadMarker = $state(0);
	// The server's clock at the last fetch of the window from "now" (see
	// ChatFeedContext.syncedAt). Plain `let`: nothing renders from it.
	let chatSyncedAt: string | null = null;
	// The newest post a chat list has answered with (lib/chat/chatFeed, ChatFeedContext.syncedTo).
	let chatSyncedTo: number | null = null;
	// True once the window has been hidden since the last re-read
	// (rereadSeenMarkers clears it). A hidden window has nobody reading at the
	// divider, even when Chat is docked on screen; a return by focus alone never
	// sets it. Plain, not $state: nothing renders from it. Starts false on each
	// mount, so a table the player moves to starts clean.
	let hiddenSinceReread = false;
	// Chat's read marker as the window was hidden. Coming back, a visible Chat
	// column reads the new messages itself before the re-read looks, so the
	// marker it compares against must be the one from before the window went away.
	let chatReadWhenHidden = 0;
	let chatLoadingOlder = $state(false);
	// The poster's own posts, drawn beside the list until it holds them (lib/chat/chatFeed `holdOwnPost`).
	let chatOwnPosts = $state.raw<ChatPost[]>([]);
	// Which rolls' results the chat may say, and the sheet's opening state (#lib/roll/rollsSeen).
	const rollsSeen = createRollsSeen(() => gameID);
	const chatFeed: ChatFeedContext = {
		get gameID() {
			return gameID;
		},
		get posts() {
			return chatFeedPosts;
		},
		set posts(v) {
			chatFeedPosts = v;
		},
		get mode() {
			return chatFeedMode;
		},
		set mode(v) {
			chatFeedMode = v;
		},
		get hasMoreBefore() {
			return chatHasMoreBefore;
		},
		set hasMoreBefore(v) {
			chatHasMoreBefore = v;
		},
		get hasMoreAfter() {
			return chatHasMoreAfter;
		},
		set hasMoreAfter(v) {
			chatHasMoreAfter = v;
		},
		get lastReadPostID() {
			return chatLastReadPostID;
		},
		set lastReadPostID(v) {
			chatLastReadPostID = v;
		},
		get initialReadMarker() {
			return chatInitialReadMarker;
		},
		set initialReadMarker(v) {
			chatInitialReadMarker = v;
		},
		get syncedAt() {
			return chatSyncedAt;
		},
		set syncedAt(v) {
			chatSyncedAt = v;
		},
		get syncedTo() {
			return chatSyncedTo;
		},
		set syncedTo(v) {
			chatSyncedTo = v;
		},
		get loadingOlder() {
			return chatLoadingOlder;
		},
		set loadingOlder(v) {
			chatLoadingOlder = v;
		},
		get ownPosts() {
			return chatOwnPosts;
		},
		set ownPosts(v) {
			chatOwnPosts = v;
		},
	};

	// ── Row state ─────────────────────────────────────────────────────────────
	// Server-authoritative "which step of the row are we in?" — see
	// model/row_state.go. The client never infers this from individual
	// events; it is set from the snapshot at load time and updated by
	// row_state.changed events. While loading, null; outside main_event
	// the server sends kind='phase_not_main_event'.
	let rowState = $state<RowState | null>(null);
	// The first load's row state, for the title alone. `rowState` waits for that load's second round of reads
	// (so a war's panel is drawn whole), but the title bar is on screen as soon as `game` is, and would read a
	// plain "Row 4" meanwhile. Gives way to any `rowState` that names a step, and is dropped once a load lands.
	let firstRowState = $state<RowState | null>(null);

	// ── Scene state (SCENES_PLAN.md) ──────────────────────────────────────────
	// activeScene is the currently-running scene (location/time/peers), or
	// null between scenes. Loaded on mount and kept in sync via WS events.
	let activeScene = $state<Scene | null>(null);
	let activeScenePeers = $state<ScenePeerView[]>([]);

	// A writer speaking as a peer that is in the active scene is named by the peer.
	const scenePeersNamed = $derived(scenePeerAssets(activeScene, activeScenePeers, assets));
	const typingLabel = $derived(
		typingIndicatorLabel(
			// The server tells every seat, yours included: the line names only the others.
			typingNames(
				typingWho.filter((w) => w.playerID !== currentPlayerID),
				(id) => scenePeersNamed.find((a) => a.id === id)?.name ?? null,
			),
		),
	);

	// Ephemeral mirror of the focus player's in-flight scene-setup
	// selections, fanned out so non-focus players can watch the form fill
	// in. Reset on scene start.
	let sceneSetupDraft = $state<OfStep<SceneSetupDraft> | null>(null);

	// Ephemeral mirror of the focus player's currently-highlighted plan card
	// during the post-scene prep step. Cleared when a plan is prepared.
	let preparePlanDraft = $state<OfStep<PreparePlanDraft> | null>(null);

	// Each is drawn only on the turn it was made on: a phone that slept through a turn change
	// still holds it (#lib/plans/turnDraft).
	const shownSceneDraft = $derived(draftToDraw(sceneSetupDraft, game, recordRows));
	const shownPlanDraft = $derived(draftToDraw(preparePlanDraft, game, recordRows));

	async function refreshActiveScene() {
		if (!game || game.phase !== 'main_event') {
			activeScene = null;
			activeScenePeers = [];
			return;
		}
		await readActiveScene(wsCtx);
	}

	// ── Dice roll state ───────────────────────────────────────────────────────
	// activeRoll is the current unresolved dice roll for this game (or null).
	// It's set by roll.created WS events and on page load (via getRoll).
	let activeRoll = $state<DiceRoll | null>(null);
	let activeRollDice = $state<DiceRollDie[]>([]);
	let activeRollVotes = $state<VoteView[]>([]);
	let activeRollParticipants = $state<RollParticipant[]>([]);
	let bankedDice = $state<BankedDie[]>([]);

	// ── Retinue sheet ─────────────────────────────────────────────────────────
	let retinueOpenForPlayer = $state<number | null>(null);

	// ── The blue dot on changed assets (#lib/assets/assetNews) ───────────────────────
	// The viewer's unseen asset changes, read from the server on every
	// (re)connect, on return to the window, and shortly after any event that
	// changes an asset. They light a retinue's chip (here), and its shut cards'
	// marks and the open card's lines (RetinueView), never a picker's card.
	const assetNews = new AssetNewsState(
		() => gameID,
		() => game?.phase,
	);
	const newByPlayer = $derived(chipDots(assetNews.visible, assets, assetNews.retinueSeen));
	// An open retinue clears its chip, and keeps it clear as changes land while
	// it is open (the sheet is over the chip, and its cards show them).
	$effect(() => {
		const owner = retinueOpenForPlayer;
		if (owner == null) return;
		void assetNews.visible;
		const held = assets;
		// It writes the chip markers it reads, so only the news, the board and the
		// open sheet re-run it.
		untrack(() => assetNews.markRetinue(owner, held));
	});
	let tonesOpen = $state(false);

	// ── Lobby push soft-ask ──────────────────────────────────────────────────
	// Whether this device is on waits for the server's own answer, not one from an earlier screen
	// (lib/notifications/pushDevices.ts).
	pushDevices.screenOpened();
	// vapidPublicKey is fetched once here (from getMe, alongside the rest of
	// onMount's auth check) and handed to LobbyView, which owns the rest of
	// the push-enable flow (its own pushState/dismissal/enable logic).
	let vapidPublicKey = $state('');
	let accountNotificationsOn = $state<boolean | null>(null);

	const blockingPlayerID = $derived.by(() => {
		if (!game) return null;
		if (game.phase === 'main_event') return game.focus_player_id;
		return null;
	});

	// Each phase view writes its WaitingOnState here; the page renders the
	// bar from this single source. Lobby has no phase-view component, so
	// the page computes its lobby state inline below.
	let waitingOn = $state<WaitingOnState>({ waitees: [] });
	// True while PrologueView draws a copy of another player's screen: the step heading fades with it.
	let prologueCopy = $state(false);
	// The open round while the Prologue's claims are open, for the retinue: its "+" on a card asset keeps
	// room for the takes still possible (prologue/marginaliaCap.ts). It is the round store's `titleRound`, the one
	// round the title bar reads too, so the title and the cap can never disagree. Null outside the choosing:
	// before the table is read, at round 0 and once the ranking step has begun.
	const prologueChoosingRound = $derived(
		game?.phase === 'prologue' && !game.prologue_ranking_step && prologue.rounds.titleRound >= 1
			? prologue.rounds.titleRound
			: null,
	);
	// The same for the Shake-Up: false for a reactor who has picked, who keeps their own live screen.
	let shakeUpCopy = $state(false);
	// Whether the play column draws any watcher's copy, in any phase (lib/notifications/pingMe.ts `copyPresence`
	// reads the fade's own switch, and holds a copy that has just left across a hand-off's gap).
	// Only the "Ping me when it's my move" row reads it.
	let copy = $state<CopyPresence>('off');
	// This device's push state, kept current for the whole page, so the row is drawn in the copy's own frame.
	const push = trackPushState();
	// The lobby's heading is "Gather the table" while a seat is empty and then
	// "Start the Prologue" (the owner's wording, Round 8). Only the facilitator can
	// start, so the second is theirs to do and everyone else's to watch.
	const lobbyWaitingOn = $derived.by<WaitingOnState>(() => {
		if (!game || game.phase !== 'lobby') return { waitees: [] };
		if (players.length < 2) {
			const need = 2 - players.length;
			return {
				waitees: [{ kind: 'label', text: `${need} more player${need === 1 ? '' : 's'}` }],
				stepLabel: 'gather the table',
			};
		}
		const facilitator = players.find((p) => p.is_facilitator);
		return {
			waitees: facilitator ? [{ kind: 'player', playerID: facilitator.id }] : [],
			stepLabel: 'start the Prologue',
		};
	});
	// The end waits on no one, so it has no who-line: the heading names what the
	// screen shows (`alone`, lib/table/stepHeading.ts).
	$effect(() => {
		if (game?.phase === 'lobby') waitingOn = lobbyWaitingOn;
		else if (game?.phase === 'ended') waitingOn = { waitees: [], stepLabel: 'final standings', alone: true };
	});

	// The open step's heading for the phases that don't draw it themselves.
	const phaseHeading = $derived(stepHeading(waitingOn, currentPlayerID, players));

	// Every player the game is currently waiting on — drives the clock on the
	// player row's chips, and whether Play's badge is lit. Derived from
	// `waitingOn`, NOT blockingPlayerID: the latter is phase-specific and
	// single-player, while a row can be waiting on several people at once (see
	// waitingOn.ts / ResolvingWaitees). Sharing the bar's source is the point —
	// the clock and the open step's heading can never disagree.
	//   'everyone' marks everyone: going dark there would read as "not you".
	//   'label' waitees (e.g. "facilitator to start") name no player → mark none.
	const waitingPlayerIDs = $derived.by<Set<number>>(() => {
		const ws = waitingOn.waitees;
		if (ws.some((w) => w.kind === 'everyone')) return new Set(players.map((p) => p.id));
		return new Set(ws.flatMap((w) => (w.kind === 'player' ? [w.playerID] : [])));
	});
	// Who the chips and Play's dot named as a roll's dice began to fall, kept until they land: the
	// list as it is now would tell the answer first (#lib/roll/rollSheet). null the rest of the time.
	let heldWaiting = $state.raw<Set<number> | null>(null);
	const shownWaiting = $derived(heldWaiting ?? waitingPlayerIDs);
	// Who has muted the table, or every table. It comes with a full load only, so a player who
	// stops being waited on has their mark dropped here (lib/notifications/muteMarks.ts).
	const muteMarks = createMuteMarks();
	$effect(() => {
		const ids = shownWaiting;
		untrack(() => (playerActivity = muteMarks.waiting(ids, playerActivity)));
	});
	const mutedPlayerIDs = $derived(new Set(playerActivity.filter((a) => a.reminder_muted).map((a) => a.player_id)));
	const tonesLocked = $derived(
		game != null && (game.phase === 'main_event' || game.phase === 'shake_up' || game.phase === 'ended'),
	);
	// Topics the table has actually taken a position on — the lobby's "N set"
	// chip. 'default' is the untouched state, so it doesn't count.
	const tonesSetCount = $derived(toneTopics.filter((t) => t.status !== 'default').length);
	// ── Panes ─────────────────────────────────────────────────────────────────
	// The table's three panes show as one, two or three columns, by viewport
	// width (lib/table/tableLayout). Below two columns a pane is a tab and `activePane`
	// is the one on screen. At two, Chat is docked and the left column shows
	// Public Record or Play. At three they all show. The table opens on Play, the
	// pane people return for, and the pane you pick is remembered only for this
	// visit: none of it is persisted and none of it is history, so Back leaves the
	// table instead of stepping through tabs.
	let activePane = $state<PaneId>('play');
	// What the Public Record pane shows. Opening Laws or Rumors is what marks
	// that list as seen.
	let recordTab = $state<RecordTab>('events');

	const layoutMode = $derived(tableLayout.mode);
	// Which panes are on screen, and the tab bar that goes with it. Both are
	// pure functions of the layout and the chosen pane (lib/components/table/panes).
	const leftPane = $derived(leftPaneOf(activePane));
	const paneShown = $derived(panesShown(layoutMode, activePane));
	const tabBar = $derived(tabBarFor(layoutMode, activePane));
	const tabPanes = $derived(tabBar.panes);
	const tabCurrent = $derived(tabBar.current);
	// From three columns up each column starts with its name, since no tab names
	// it. At two, only Chat's header does; on a phone the tab bar names them all.
	const nameColumns = $derived(layoutMode === 'three');

	async function selectPane(pane: PaneId) {
		activePane = pane;
		// The tab bar is drawn in the foot of whichever pane is showing, so the
		// button that was pressed is gone once the pane changes. Put focus on the
		// same tab in the new bar, or a keyboard or screen-reader user is dropped
		// back to the top of the page on every switch.
		await tick();
		document.querySelector<HTMLElement>(`.panes nav[aria-label="Panes"] [data-pane="${pane}"]`)?.focus();
	}
	function showRecordTab(tab: RecordTab) {
		activePane = 'record';
		recordTab = tab;
	}

	// The columns, for sheets to cover (lib/sheets/sheetHost). Header sheets (Help, a
	// player's retinue) cover Play, or the left column when there are two; on a
	// phone there is one column, so the answer is "the screen".
	let recordColumn = $state<HTMLElement | null>(null);
	let playColumn = $state<HTMLElement | null>(null);
	let chatColumn = $state<HTMLElement | null>(null);
	provideSheetHost(() =>
		layoutMode === 'three'
			? playColumn
			: layoutMode === 'two'
				? leftPane === 'record'
					? recordColumn
					: playColumn
				: null,
	);

	// ── Marks on the tabs and column names ────────────────────────────────────
	// Two marks with one meaning each, both on the label's corner. The red badge
	// on Play means it is YOUR move (the clocks on the player row already say whose
	// move it is for everyone else); the blue dot means something new since you
	// last had that pane on screen. Neither carries a count.
	const isMyMove = $derived(currentPlayerID != null && waitingPlayerIDs.has(currentPlayerID));
	const hasUnreadChat = $derived(countUnread(chatFeedPosts, chatLastReadPostID, currentPlayerID) > 0);
	// An unread message that pings me turns the Chat dot red (hasUnreadMention).
	const hasUnreadChatMention = $derived(hasUnreadMention(chatFeedPosts, chatLastReadPostID, currentPlayerID));
	// A message of yours that stopped trying, or was refused: only acting on it clears it (Marks).
	const outbox = useChatOutbox(() =>
		game && currentPlayerID != null ? { gameID: game.id, playerID: currentPlayerID } : null,
	);
	const hasUnsentChat = $derived(outbox.messages.some((m) => m.state !== 'waiting'));

	// ── Laws and Rumors: what is new to me ────────────────────────────────────
	// The server keeps the highest `rev` of each list this player has seen
	// (lib/record/lawsRumorsSeen). null until the first load says, so nothing lights up
	// for a marker nobody has read yet. Not snapshotted: a table painted from
	// the cache shows no dots until the load below has landed.
	let lawsSeenRev = $state<number | null>(null);
	let rumorsSeenRev = $state<number | null>(null);
	// The Laws tab lists laws and treaties under one marker, so everything that
	// asks "is anything on Laws new?" reads both: the dot, the report that
	// clears it, and the re-read that catches up the writer.
	const lawsTabEntries = $derived<Revisioned[]>([...laws, ...treaties]);
	// The Rumors tab, likewise, lists rumors and truths under one marker.
	const rumorsTabEntries = $derived<Revisioned[]>([...rumors, ...truths]);
	const lawsNew = $derived(lawsSeenRev != null && hasNewEntries(lawsTabEntries, lawsSeenRev));
	const rumorsNew = $derived(rumorsSeenRev != null && hasNewEntries(rumorsTabEntries, rumorsSeenRev));
	const paneMarks = $derived<PaneMarkState>(
		paneMarksFor({
			lawsNew,
			rumorsNew,
			yourMove: heldWaiting == null ? isMyMove : currentPlayerID != null && heldWaiting.has(currentPlayerID),
			unreadChat: hasUnreadChat,
			unreadMention: hasUnreadChatMention,
			unsent: hasUnsentChat,
		}),
	);

	// ── The roll's sheet ──────────────────────────────────────────────────────
	// Which roll's dice the player is owed, shown over Play, which is covered until they have fallen
	// (#lib/roll/rollSheet; DECISIONS "The roll's sheet").
	const typing = createTypingInPlay(() => playColumn);
	const rollSheet = createRollSheet({
		seen: rollsSeen,
		viewerID: () => currentPlayerID,
		closed: closedRolls,
		planType: (planID) => plans.find((p) => p.id === planID)?.plan_type,
		watching: () => motion.gate.watching(),
		playShown: () => paneShown.play,
		sheetOverPlay: () => sheetOver(playColumn),
		typingOnPlay: () => typing.typing || typing.now(),
		fetchRoll: getRoll,
		closeOtherSheets: () => {
			closeListedSheets();
			closePeek();
		},
		holdClocks: () => {
			heldWaiting = untrack(() => waitingPlayerIDs);
			return () => (heldWaiting = null);
		},
	});
	// Nothing moves behind the roll's sheet (DECISIONS "Motion", "Right after your own move"). `pre`,
	// so the change that raises the sheet can't move what is about to be under it.
	$effect.pre(() => {
		if (rollSheet.show || rollSheet.covered) return ownMove.cover();
	});
	// A roll seen on another of this player's devices stops waiting here.
	$effect(() => rollSheet.forgetSeen());
	// Rolls are the Main Event's: once the table has left it, none waits.
	$effect(() => {
		if (game && game.phase !== 'main_event' && rollSheet.state) untrack(() => rollSheet.drop());
	});

	// The podium's dot (migration 064): the last rank update this player has
	// seen, named by the row it falls after. null = none seen; undefined = not
	// known yet, or a server that doesn't send it, which shows no dot. The
	// game's latest update comes from phase and current_row (latestRankingUpdate),
	// so the dot lights on the row advance, for every seat.
	let rankingsSeenUpdate = $state<number | null | undefined>(undefined);
	const latestUpdate = $derived(latestRankingUpdate(game));
	const rankingsNew = $derived(rankingsDot(latestUpdate, rankingsSeenUpdate));

	// The Rankings sheet, opened by the podium or by the Prologue's "Rankings ›" row. Either way it asks
	// for a fresh board as it opens, so one that missed an event (a dropped socket) is current by the
	// time anyone reads it. In the Prologue the board is the view's own, re-read by its reconciling
	// loader (so a read that loses a race to a newer claim cannot roll it back); the projected board
	// is the Main Event's and the Prologue's sheet never draws it.
	let rankingsOpen = $state(false);
	function openRankingsSheet() {
		if (game?.phase === 'prologue') prologue.board.refresh();
		else refreshProjectedRankings(wsCtx);
	}
	// The sheet reports each update the player has had on screen: as it opens,
	// and again if one lands while it is open (so the dot never lights under
	// their eyes). Optimistic and best effort, like Laws: the dot clears at once,
	// the server keeps the higher of two devices' reports, and a miss only leaves
	// the dot up on another device.
	function reportRankingsSeen(update: number) {
		if (rankingsSeenUpdate === undefined) return; // not loaded, or an older server
		if (rankingsSeenUpdate !== null && update <= rankingsSeenUpdate) return;
		rankingsSeenUpdate = update;
		markRankingsSeen(gameID, update)
			.then((r) => {
				rankingsSeenUpdate = advanceRankingsMarker(rankingsSeenUpdate, r.seen_update);
			})
			.catch(() => {
				/* best effort */
			});
	}

	// The Tones row's dot (migration 068): a tone changed since the player last had
	// the sheet open. The marker is the highest tone rev seen; null = not loaded
	// yet (no dot), undefined = a server that doesn't send it (no dot). Only the
	// header row wears the dot, and it is deliberately not rolled up into
	// paneMarks: the Chat tab's and column name's dots stay for messages
	// (ruled 2026-12-04). It never says who or what changed: tones are anonymous.
	let tonesSeenRev = $state<number | null | undefined>(null);
	const tonesNew = $derived(tonesDot(toneTopics, tonesSeenRev));

	// The sheet reports what it is showing, as it opens and again whenever a tone
	// lands while it is open (so a change made inside the sheet, by this player or
	// another, never leaves a dot behind). Optimistic and best effort, like Laws:
	// the dot clears at once, the server keeps the higher of two devices' reports,
	// and a miss only leaves the dot up on another device. Highest asked is kept so
	// a reply that lands lower (the server clamps) can't set off a loop of requests.
	let reportedTones = 0;
	function reportTonesSeen(rev: number) {
		if (tonesSeenRev == null || rev <= tonesSeenRev || rev <= reportedTones) return;
		reportedTones = rev;
		tonesSeenRev = rev;
		markTonesSeen(gameID, rev)
			.then((r) => {
				tonesSeenRev = advanceTonesMarker(tonesSeenRev, r.seen_rev);
			})
			.catch(() => {
				reportedTones = 0; /* best effort: the next change tries again */
			});
	}
	$effect(() => {
		if (!tonesOpen) return;
		const top = tonesSeenThrough(toneTopics, tonesSeenRev);
		if (top != null) reportTonesSeen(top);
	});

	/** The player's own tone write came back with revision `rev`. The author's own
	 *  change must not light their dot, but moving the marker to it must not
	 *  swallow other players' earlier unseen changes either (see
	 *  ownWriteMovesMarker). The server does not catch the writer up for the same
	 *  reason: the sheet reports. */
	function noteOwnToneWrite(topicID: number, rev: number | undefined) {
		if (rev === undefined) return;
		const dotBefore = dotBeforeOwnWrite(toneTopics, topicID, tonesSeenRev);
		toneTopics = withToneRev(toneTopics, topicID, rev);
		if (ownWriteMovesMarker(tonesOpen, dotBefore)) reportTonesSeen(rev);
	}

	// Opening a list (with the Public Record on screen) is what marks it seen.
	// The highest rev already reported per list is kept so a reply that lands
	// lower than asked (the server clamps) can't set off a loop of requests.
	const reportedSeen = { laws: 0, rumors: 0 };
	$effect(() => {
		if (!paneShown.record || recordTab === 'events') return;
		const kind = recordTab;
		const seen = kind === 'laws' ? lawsSeenRev : rumorsSeenRev;
		if (seen == null) return;
		const top = seenThrough(kind === 'laws' ? lawsTabEntries : rumorsTabEntries, seen);
		if (top == null || top <= reportedSeen[kind]) return;
		reportedSeen[kind] = top;
		const report = kind === 'laws' ? markLawsSeen : markRumorsSeen;
		report(gameID, top)
			.then((r) => {
				if (kind === 'laws') lawsSeenRev = Math.max(lawsSeenRev ?? 0, r.seen_rev);
				else rumorsSeenRev = Math.max(rumorsSeenRev ?? 0, r.seen_rev);
			})
			// Best effort: a miss only leaves a dot up. Forget the attempt so the
			// next change to the list tries again.
			.catch(() => {
				reportedSeen[kind] = 0;
			});
	});

	// Your own writing isn't new to you: the server moves the writer's marker
	// along with the write, but the client only hears about the entry. So when a
	// list gains something above my marker, ask the server for the marker again
	// (after a beat, in case the event overtook the commit). Once per newest rev,
	// so someone else's entry, which leaves the marker where it was, doesn't
	// start a loop.
	const checkedTop = { laws: 0, rumors: 0 };
	// One pending re-read per list. A newer entry replaces the one waiting, and
	// leaving the page cancels both.
	const markerRereads: { laws?: ReturnType<typeof setTimeout>; rumors?: ReturnType<typeof setTimeout> } = {};
	$effect(() => {
		for (const kind of ['laws', 'rumors'] as const) {
			const seen = kind === 'laws' ? lawsSeenRev : rumorsSeenRev;
			if (seen == null) continue;
			const top = (kind === 'laws' ? lawsTabEntries : rumorsTabEntries).reduce((m, e) => Math.max(m, e.rev), 0);
			if (top <= seen || top <= checkedTop[kind]) continue;
			checkedTop[kind] = top;
			clearTimeout(markerRereads[kind]);
			markerRereads[kind] = setTimeout(() => {
				const read = kind === 'laws' ? listLaws(Number(gameID)) : listRumors(Number(gameID));
				void read
					.then((r) => {
						if (kind === 'laws') lawsSeenRev = Math.max(lawsSeenRev ?? 0, r.seen_rev);
						else rumorsSeenRev = Math.max(rumorsSeenRev ?? 0, r.seen_rev);
					})
					.catch(() => {
						/* best effort */
					});
			}, 500);
		}
	});

	// Your other devices: reading Laws, Rumors or chat there moves the markers on
	// the server, and that is private to you, so nothing is pushed here. A tab
	// that stays open would keep its dot until it reloaded. So when you come
	// back to this tab (createConnection's onForeground, below) it asks the
	// server for the three markers and folds them in. Only forwards, so a reply
	// that was in flight while you read something here, or arrives after a later
	// one, can't bring a dot back. Best effort: a miss leaves a dot for the next
	// return.
	//
	// A read can only clear dots, so with none lit it is skipped: most returns
	// to a phone cost nothing. (A marker not loaded yet counts as worth asking.)
	async function rereadSeenMarkers() {
		// Take the hidden flag and clear it before anything else, so every path
		// below (skipped, failed or ran) leaves it false. Clearing here rather than
		// in a finally means a hide that lands while the request is in flight is
		// kept for the next re-read, not wiped by this one.
		const hidden = hiddenSinceReread;
		hiddenSinceReread = false;
		// Chat counts as unread if it is unread now, or was when the window was
		// hidden (see chatReadWhenHidden). The return itself may already have read
		// the messages on this device, so the dot now can be off while the news was
		// there to be re-read.
		const chatUnread = hasUnreadChat || (hidden && countUnread(chatFeedPosts, chatReadWhenHidden, currentPlayerID) > 0);
		if (
			!rereadCouldClearADot({
				lawsNew,
				rumorsNew,
				unreadChat: chatUnread,
				rankingsNew,
				tonesNew,
				tones: tonesSeenRev,
				laws: lawsSeenRev,
				rumors: rumorsSeenRev,
			})
		)
			return;
		try {
			const fresh = await getSeenMarkers(gameID);
			const chatRead = hidden ? chatReadWhenHidden : chatLastReadPostID;
			const current = {
				laws: lawsSeenRev,
				rumors: rumorsSeenRev,
				chat: chatLastReadPostID,
				rankings: rankingsSeenUpdate,
				tones: tonesSeenRev,
			};
			const next = mergeSeenMarkers(current, fresh);
			// Chat's "4 new" divider has its own rule (dividerMarkerAfterReread):
			// it follows the dot only when chat was read on another device and Chat
			// is off screen, or the window was hidden since the last re-read (nobody
			// could have been reading at it). A window that stayed visible keeps its
			// divider even with Chat docked on screen. A divider this device's own
			// reading left behind also survives a return that only moved Laws or Rumors.
			chatInitialReadMarker = dividerMarkerAfterReread(
				{
					divider: chatInitialReadMarker,
					chat: chatRead,
					chatOnScreen: chatOnScreenForDivider(paneShown.chat, hidden),
				},
				fresh,
			);
			if (next === current) return;
			lawsSeenRev = next.laws;
			rumorsSeenRev = next.rumors;
			chatLastReadPostID = next.chat;
			rankingsSeenUpdate = next.rankings;
			tonesSeenRev = next.tones;
		} catch {
			/* best effort */
		}
	}

	// The table's one title ("Row 6 · Seek Answers", "Row 6 · Scene"). The row's
	// step and its plan come from the row state, which the server decides once,
	// so this and the profile page's row for this table cannot disagree.
	const titleRow = $derived(rowState?.title_step ? rowState : firstRowState);
	const title = $derived(
		game
			? tableTitle({
					phase: game.phase,
					current_row: game.current_row,
					title_step: titleRow?.title_step,
					plan_type: titleRow?.title_plan_type ?? null,
					outer_plan_type: titleRow?.title_outer_plan_type,
					prologue_round: prologue.rounds.titleRound,
					prologue_ranking_step: game.prologue_ranking_step,
					shake_up_category: game.shake_up_category,
				})
			: '',
	);

	// ── Plan state ────────────────────────────────────────────────────────────
	// Loaded on mount for main_event, then kept in sync by plan.* WS events.
	let plans = $state<Plan[]>([]);

	// Drop the saved text of steps the table has left (and anything long abandoned). Only for
	// the table actually loaded: moving between tables keeps this page, and for a moment the
	// old table's row would be read against the new one's saved text.
	$effect(() => {
		if (!game || !textOwner || game.id !== textOwner.gameID) return;
		const table: TableProgress = { owner: textOwner, phase: game.phase, currentRow: game.current_row, plans };
		untrack(() => pruneSaved(table));
	});
	// Plan tokens (one per plan_type/player) drive the prep-grid pips. Refetched
	// on plan.prepared (a token appears) and rankings.updated (tokens may clear).
	let planTokens = $state<PlanToken[]>([]);

	// Player name map passed to MainEventView for attribution.
	const playerNameMap = $derived(new Map(players.map((p) => [p.id, p.display_name])));

	// Publish the per-viewer "known secret" lookup to the asset-card seams
	// (CardPicker, scene + dice panels) via context, so they don't each thread
	// the visible-secrets array. The asset's public secret_count minus this is
	// the hidden ("struck eye") remainder. Backed by the live `secrets` state.
	provideSecretCounts(() => secrets);

	// What a peek opens (an asset's name, or the "Laws, rumors and tones" link): everything below
	// this page reads from here, and the page draws the card for those that are not in a sheet.
	provideAssetPeek({
		assets: () => assets,
		players: () => players,
		plans: () => plans,
		secrets: () => secrets,
		laws: () => laws,
		treaties: () => treaties,
		rumors: () => rumors,
		truths: () => truths,
		toneTopics: () => toneTopics,
		tonesLocked: () => tonesLocked,
	});
	const peekLayer = provideAssetPeekLayer();

	// Publish the line-of-succession crown lookup to the same asset-card + retinue
	// surfaces (ADR-007, Phase D). Crown role is a whole-game computation over all
	// live title marginalia, so the surfaces can't derive it from their own props.
	provideSuccession(
		() => assets,
		() => game?.throne_established ?? false,
	);

	// Per-player count of "needlessly at-risk" assets — the red badge on your
	// own chip (the avoidable case; see isNeedlesslyAtRisk). Only whether
	// it is above zero is drawn; the count itself is in the retinue.
	// Suppressed in the lobby: every joiner starts with a bare [Main Character]
	// peer, so the mark would fire on all chips at once and greet a new player
	// with three alarms on the screen that means "relax". Main-character
	// authoring stays available there (the retinue's marginalia "+" buttons
	// work) — it just isn't advertised until the prologue, where the player has
	// the context for it (ADR LOBBY_AND_CHECKLIST R3/D7). Suppressed once the game
	// has ended too, because nothing can be broken after that (atRiskForPhase).
	const atRiskByPlayer = $derived(atRiskForPhase(game?.phase, assets));

	// ── Public Record → Chat jump bridge ──────────────────────────────────────
	// Tapping a plan or scene line in the Public Record, or a round or act pip,
	// resolves the anchoring system post (Chat Overhaul Phase 2e: for a line the
	// loaded window first, cheap; then the Phase 1d anchor endpoint) and pushes a request to ChatPanel,
	// which scrolls there (on a phone, jumpTo switches to the Chat tab first). If the
	// anchor wasn't already loaded, this also switches the feed into history
	// mode via an around-fetch — ChatPanel's "Return to now" button gets the
	// player back to the live tail afterward. #lib/record/recordJump makes the jump,
	// and holds what to say in the record when it fails.
	let chatJumpRequest = $state<{ postID: number; key: number } | null>(null);
	let jumpKey = 0;
	function jumpTo(postID: number) {
		// On a phone the chat is another tab, so go there; in columns it is
		// already beside the record and just scrolls.
		if (layoutMode === 'phone') activePane = 'chat';
		chatJumpRequest = { postID, key: ++jumpKey };
	}
	// The play area's way into the chat, during a scene.
	let chatComposeRequest = $state<{ claim: boolean; key: number } | null>(null);
	function openChat(claim: boolean) {
		if (layoutMode === 'phone') activePane = 'chat';
		chatComposeRequest = { claim, key: ++jumpKey };
	}
	const recordJump = new RecordJump(chatFeed, jumpTo);
	function jumpToPlan(planID: number, status: Plan['status']) {
		// A plan chip lives at the plan's *resolution* row (plan.RowNumber), not
		// the row it was prepared on (prepared_at_row, which the record never
		// surfaces), so anything past 'pending' should land on the resolution —
		// which is also the plan-resolution container's opening post, so the
		// jump lands on a card header rather than mid-card
		// (adr/CHAT_VISUAL_HIERARCHY_PLAN.md S3). A pending plan has no
		// plan.resolving post yet; plan.prepared is all there is to jump to.
		const code = status === 'pending' ? 'plan.prepared' : 'plan.resolving';
		void recordJump.to({ code, planID }, `plan:${planID}`); // reports its own failure
	}
	function jumpToScene(rowNumber: number, entryID: number) {
		// SceneEntry doesn't carry scene_id — anchor by row's first scene.started.
		void recordJump.to({ code: 'scene.started', row: rowNumber }, `entry:${entryID}`); // reports its own failure
	}

	function jumpToRound(round: number) {
		void recordJump.to({ prologueRound: round }, `round:${round}`); // reports its own failure
	}
	function jumpToAct(category: string) {
		void recordJump.to({ shakeUpAct: category }, `act:${category}`); // reports its own failure
	}

	function jumpToArrival(arrival: LateArrival) {
		// Both lines carry the introduction's plan id, and it delays one newcomer at most.
		const code = arrival.asset_id == null ? 'arrival.scheduled' : 'arrival.arrived';
		void recordJump.to({ code, planID: arrival.origin_plan_id }, `arrival:${arrival.id}`); // reports its own failure
	}

	// ── WebSocket ─────────────────────────────────────────────────────────────
	let disconnect: (() => void) | null = null;
	// Reports input to the server over the socket, so a reminder for a table in
	// use is skipped (tableUse.ts).
	let tableUse: TableUse | null = null;

	// Whether the connection is down is not drawn here: the strip lives at the
	// very top of the screen, in +layout.svelte, and reads it from
	// #lib/sync/connectionStatus. This page publishes into it (onStatus and the retry,
	// in onMount) and clears it in onDestroy.

	// Reactive context handed to the extracted WS dispatcher (ws-handlers.ts).
	// Each accessor is backed by a $state rune above, so the dispatcher's
	// assignments stay reactive here. typingMap/typingTimeouts are shared by
	// reference (mutated in place).
	// Which of two resyncs out at once may write what: the newest to have landed wins, and a live row state
	// outranks a resync sent before it (#lib/sync/resyncOrder).
	const resyncOrder = createResyncOrder();
	// Asks the connection for a load of the table, which it asks again until one lands (#lib/sync/ws). Set
	// with the connection; before then its first load is still to come.
	let resync: (why?: LoadReason) => void = () => {};
	const wsCtx: WSContext = {
		get gameID() {
			return gameID;
		},
		loadGameState: (why) => resync(why),
		landRead: (read) => handOff.read(read),
		typingMap,
		typingTimeouts,
		get game() {
			return game;
		},
		set game(v) {
			game = v;
		},
		get players() {
			return players;
		},
		set players(v) {
			players = v;
		},
		get members() {
			return members;
		},
		set members(v) {
			members = v;
		},
		get toneTopics() {
			return toneTopics;
		},
		set toneTopics(v) {
			toneTopics = v;
		},
		// A getter, not a by-reference share like typingMap above: the Map is
		// declared down in the tone-setting section, after this object literal
		// is built. Nothing reads it until a message arrives, so laziness is free.
		get toneWrites() {
			return toneWrites;
		},
		// Another player's tone write landed: fetch this player's own view of the
		// topic (their floor may have moved), never over their own taps.
		refreshTone: (topicID: number) => {
			void refreshToneTopic(toneWriteCtx, topicID);
		},
		get rankings() {
			return rankings;
		},
		set rankings(v) {
			rankings = v;
		},
		get projectedRankings() {
			return projectedRankings;
		},
		set projectedRankings(v) {
			projectedRankings = v;
		},
		prologue,
		projectedGuard,
		get assets() {
			return assets;
		},
		set assets(v) {
			assets = v;
		},
		get laws() {
			return laws;
		},
		set laws(v) {
			laws = v;
		},
		get treaties() {
			return treaties;
		},
		set treaties(v) {
			treaties = v;
		},
		get rumors() {
			return rumors;
		},
		set rumors(v) {
			rumors = v;
		},
		get truths() {
			return truths;
		},
		set truths(v) {
			truths = v;
		},
		get recordEditable() {
			return recordEditable;
		},
		set recordEditable(v) {
			recordEditable = v;
		},
		get secrets() {
			return secrets;
		},
		set secrets(v) {
			secrets = v;
		},
		get secretRevisableUntil() {
			return secretRevisableUntil;
		},
		set secretRevisableUntil(v) {
			secretRevisableUntil = v;
		},
		chatFeed,
		get recordRows() {
			return recordRows;
		},
		set recordRows(v) {
			recordRows = v;
		},
		get rowState() {
			return rowState;
		},
		set rowState(v) {
			// The socket's own write: a resync still out read the row state before it (#lib/sync/resyncOrder).
			resyncOrder.rowWritten();
			rowState = v;
		},
		get activeScene() {
			return activeScene;
		},
		set activeScene(v) {
			activeScene = v;
		},
		get activeScenePeers() {
			return activeScenePeers;
		},
		set activeScenePeers(v) {
			activeScenePeers = v;
		},
		get sceneSetupDraft() {
			return sceneSetupDraft;
		},
		set sceneSetupDraft(v) {
			sceneSetupDraft = v;
		},
		get preparePlanDraft() {
			return preparePlanDraft;
		},
		set preparePlanDraft(v) {
			preparePlanDraft = v;
		},
		get activeRoll() {
			return activeRoll;
		},
		set activeRoll(v) {
			// Every way a roll reaches the page comes through here, so a result is held before it is drawn.
			if (v) rollSheet.resolved(v);
			activeRoll = v;
		},
		get activeRollDice() {
			return activeRollDice;
		},
		set activeRollDice(v) {
			if (activeRoll) rollSheet.dice(activeRoll.id, v);
			activeRollDice = v;
		},
		rollPosted: (rollID, planID, postID, rollerID) => rollSheet.linePosted(rollID, planID, postID, rollerID),
		rollWaiting: (w) => rollSheet.waiting(w && { roll: w.roll, dice: w.dice }),
		get activeRollVotes() {
			return activeRollVotes;
		},
		set activeRollVotes(v) {
			activeRollVotes = v;
		},
		get activeRollParticipants() {
			return activeRollParticipants;
		},
		set activeRollParticipants(v) {
			activeRollParticipants = v;
		},
		get bankedDice() {
			return bankedDice;
		},
		set bankedDice(v) {
			bankedDice = v;
		},
		get plans() {
			return plans;
		},
		set plans(v) {
			plans = v;
		},
		get planTokens() {
			return planTokens;
		},
		set planTokens(v) {
			planTokens = v;
		},
		get typingWho() {
			return typingWho;
		},
		set typingWho(v) {
			typingWho = v;
		},
	};
	// The socket's writes to these lists say so to their reads; a read's own assignment does not (#lib/sync/listReads).
	markWrites(wsCtx, ['assets', 'recordRows']);

	function applyWSMessage(msg: WSMessage) {
		runWSMessage(wsCtx, msg);
		if (ASSET_NEWS_EVENTS.has(msg.type)) assetNews.scheduleRefresh();
	}

	// Counts the hand-offs that replaced the step: the Main Event opens each new one at its top.
	let newSteps = $state(0);

	// Every frame from the socket goes through here (a move's messages arrive as one, ADR-010, and are applied
	// in one run), and every read of the plans, the scene or the wars: a read that would take the step on
	// screen away waits for the row state that brings the next, so the two are drawn in one frame
	// (#lib/sync/handOff).
	const handOffTimer = (ms: number, fn: () => void) => {
		const timer = setTimeout(fn, ms);
		return () => clearTimeout(timer);
	};
	const handOff = createHandOff({
		view: () => ({
			phase: game?.phase ?? null,
			rowState,
			turnSceneID: activeScene?.kind === 'turn' ? activeScene.id : null,
			plans,
			viewerID: currentPlayerID,
		}),
		apply: applyWSMessage,
		readAhead: (next, frame) => readAhead.current?.(next, frame) ?? null,
		newStep: () => newSteps++,
		after: handOffTimer,
	});
	provideLandRead(handOff.read, handOff.idle);
	// Filled by the Main Event's view with what a row state needs read before it is drawn (the wars of a
	// war's hold), for the gate above and for the page's own resync.
	const readAhead = provideReadAhead();

	// ── Data loading ──────────────────────────────────────────────────────────
	// Flips true the first time loadGameState completes. Past that point the
	// page is showing real state and a failed refresh must stay silent — see
	// the catch below. Deliberately not $state: nothing renders off it.
	let gameStateLoaded = false;
	// The same moment, as state for the player row: its own chip is centred only
	// once the chips' marks are the server's (a clock arrives after the players
	// do, and would widen a chip under a scroll already set).
	let tableSettled = $state(false);

	// Set by askAccount when the account check answers, so every resync can match
	// us against the roster it just fetched. Not $state: only currentPlayerID,
	// derived from it below, is ever rendered.
	let me: Account | null = null;

	// The in-flight getMe() call, started in onMount alongside the WebSocket so
	// the two run concurrently rather than back to back. loadGameState awaits
	// THIS rather than reading `me`, because the resync fires from ws.onopen and
	// can therefore win the race against getMe: reading a still-null `me` there
	// would leave the seat unresolved and bounce the player to /profile.
	// Not $state: awaited, never rendered.
	let mePromise: Promise<Account | null> | null = null;

	// A check that failed is forgotten, so the next resync asks again. Held on
	// to, it would fail that resync and every one after it, and the table would
	// stay unfilled until a reload. Whatever only needs the account is set here,
	// so a later try sets it as the first would have.
	function askAccount(): Promise<Account | null> {
		const asked = getMe().then((account) => {
			if (account) {
				me = account;
				vapidPublicKey = account.vapid_public_key;
				accountNotificationsOn = account.notifications_on;
			}
			return account;
		});
		mePromise = asked;
		asked.catch(() => {
			if (mePromise === asked) mePromise = null;
		});
		return asked;
	}

	// ── Snapshot (stale-while-revalidate) ────────────────────────────────────
	// captureSnapshot/applySnapshot are exact mirrors; every field one writes
	// the other reads. Keeping them adjacent and total (no partial snapshots)
	// is what stops a seeded page from rendering a half-populated table — the
	// derived-throws-and-freezes-reactivity failure that the asset.taken bug
	// produced. If you add server-owned state above, add it to both.
	function captureSnapshot(): TableSnapshot {
		return {
			game,
			players,
			toneTopics,
			rankings,
			projectedRankings,
			assets,
			laws,
			treaties,
			rumors,
			truths,
			recordEditable,
			members,
			playerActivity,
			secrets,
			secretRevisableUntil,
			currentPlayerID,
			prologueRound: prologue.rounds.snapshot(),
			recordRows,
			plans,
			planTokens,
			activeScene,
			activeScenePeers,
			rowState,
			bankedDice,
			activeRoll,
			activeRollDice,
			activeRollVotes,
			activeRollParticipants,
			heldRoll: rollSheet.held(),
			// A history window is not restorable (see the note on TableSnapshot),
			// so snapshot an empty feed instead and let the next mount load a
			// fresh one.
			chatPosts: chatFeedMode === 'live' ? chatFeedPosts : [],
			chatHasMoreBefore: chatFeedMode === 'live' && chatHasMoreBefore,
			chatLastReadPostID,
			chatInitialReadMarker,
			chatSyncedAt,
			// Goes with the posts: null where they are not captured.
			chatSyncedTo: chatFeedMode === 'live' ? chatSyncedTo : null,
			rollsSeen: rollsSeen.memory,
		};
	}

	function applySnapshot(s: TableSnapshot) {
		game = s.game;
		players = s.players;
		toneTopics = s.toneTopics;
		rankings = s.rankings;
		projectedRankings = s.projectedRankings;
		assets = s.assets;
		laws = s.laws;
		treaties = s.treaties;
		rumors = s.rumors;
		truths = s.truths;
		recordEditable = s.recordEditable;
		members = s.members;
		playerActivity = s.playerActivity;
		secrets = s.secrets;
		secretRevisableUntil = s.secretRevisableUntil;
		currentPlayerID = s.currentPlayerID;
		prologue.rounds.restore(s.prologueRound);
		recordRows = s.recordRows;
		plans = s.plans;
		planTokens = s.planTokens;
		activeScene = s.activeScene;
		activeScenePeers = s.activeScenePeers;
		rowState = s.rowState;
		bankedDice = s.bankedDice;
		activeRoll = s.activeRoll;
		activeRollDice = s.activeRollDice;
		activeRollVotes = s.activeRollVotes;
		activeRollParticipants = s.activeRollParticipants;
		rollSheet.restore(s.heldRoll);
		chatFeedPosts = s.chatPosts;
		chatHasMoreBefore = s.chatHasMoreBefore;
		chatLastReadPostID = s.chatLastReadPostID;
		chatInitialReadMarker = s.chatInitialReadMarker;
		chatSyncedAt = s.chatSyncedAt;
		chatSyncedTo = s.chatSyncedTo;
		rollsSeen.restore(s.rollsSeen);
	}

	// Resolves true when the snapshot landed, false when it didn't, and null when a load
	// started after it had landed first. It never rejects, because a failed background
	// refresh must leave the page showing what it already had; but the connection still
	// has to hear about the failure, because it decides from it whether the table is live
	// and whether to load again. So only createConnection calls this: anything else that
	// wants a load asks it, with `resync`, declared above.
	// `why` says whether a change this read brings may move on screen: a catch-up (the first
	// load, a reconnect, the closing's resync after a refused action) arrives still; a `live`
	// one (a phase change the player is watching) doesn't (#lib/motion/watchGate).
	async function loadGameState(why: LoadReason = 'catch-up'): Promise<LoadOutcome> {
		// A phase change after this tab's own move: the move lasts until it is read, however long.
		if (why === 'live') ownMove.liveRead(motion.gate.holding);
		const landed = motion.gate.load(why);
		// Anything still held is older than what this read brings, so it goes first: applied after,
		// it would put the older state back. (What waits for a read ahead is dropped instead: this read
		// brings the row state and the wars with it.) After the gate, so a catch-up's flush arrives still.
		handOff.supersede();
		const ticket = resyncOrder.send();
		try {
			// One parallel round in place of four sequential ones. These fetches
			// are mutually independent; the old code awaited them in series only
			// because the guards below read `data.game.phase`, which made them
			// look dependent. Production carries a fixed ~390ms per-request cost
			// (measured against /healthz, which touches no DB and still takes that
			// long), so four serial hops burned ~1.6s before a single query ran.
			//
			// Failure semantics are preserved exactly. Game state and assets still
			// reject the load — the page cannot render without them, and their
			// rejection lands in the catch below. Secrets and chat stay
			// best-effort, caught individually so neither can take the table down
			// with it.
			//
			// listAssets is now unconditional: its old guard named all five phases,
			// so it was a tautology. getVisibleSecrets used to be skipped in lobby
			// and no longer is — that costs one cheap empty response in the single
			// phase nobody is waiting on, and saves a round trip in every other.
			// ListVisibleSecretsForGame has no phase gate and returns [] when there
			// is nothing visible.
			// Take a number before the read, so a WS refetch asked for while this is
			// out (a plan prepared, an update landing) outranks it: see
			// #lib/record/projectedRankings.
			const projectedSeq = projectedGuard.next();
			// Each list a read replaces whole takes a ticket as its read goes out, and lands it where it
			// assigns, so what changed the list since is not undone (#lib/sync/listReads).
			const landAssets = startListRead(wsCtx, 'assets');
			const landSecrets = startListRead(wsCtx, 'secrets');
			const landEditable = startEditableRead(wsCtx);
			const activitySent = muteMarks.loadSent();
			const [data, assetData, secretData] = await Promise.all([
				getGameState(gameID),
				listAssets(gameID),
				getVisibleSecrets(gameID).catch(() => null),
				// Chat is available in every phase, so it resyncs unconditionally.
				// reconnectResync (Chat Overhaul Phase 2b) does the right thing for
				// both the very first load (never answered → full initial fetch) and
				// every reconnect after that (live mode: cheap `after` fetch;
				// history mode: only what was edited or deleted — "Return to now"
				// fetches what is new on demand). This runs on every (re)connect per createConnection's
				// contract, so it must never refetch the whole feed.
				reconnectResync(chatFeed).catch(() => {
					/* the chat does not take the table down with it, and tries again by itself */
				}),
				// Beside the posts, so a roll's line is drawn right the first time. Never rejects, and waits
				// no longer than FIRST_PAINT_WAIT_MS.
				rollsSeen.load(),
			]);

			// Two loads can finish in the wrong order. One whose first answers come after a newer one's have
			// landed stands down here: the older would put its game, roster and laws back, and its second round
			// below takes the plans, the scene and the roll from any load still out, so one that then failed
			// would drop the newer one's (#lib/sync/resyncOrder). Judged against the newest that landed, so a newer
			// one that fails its first round changes nothing.
			if (!resyncOrder.landRound(ticket)) return null;
			game = data.game;
			if (!gameStateLoaded) firstRowState = data.row_state ?? null;
			secretRevisableUntil = data.secret_revisable_until ?? null;
			// Newer by claims_made than what a turn event already told us, or the first we hold.
			if (data.prologue_round_state) prologue.rounds.apply(data.prologue_round_state);
			// The asset dots (#lib/assets/assetNewsState). Read once the phase is known, so
			// a load or a PhaseChanged into the Main Event asks, and the Prologue
			// does not. Best effort and never rejects, so it is not awaited.
			void assetNews.refresh();
			players = data.players;
			if (data.tone_topics) toneTopics = data.tone_topics;
			if (data.rankings) rankings = data.rankings;
			// undefined = that read failed or the server predates the field: keep
			// what we have. null = no update is ahead.
			adoptProjected(projectedGuard, projectedSeq, data.projected_rankings, (board) => {
				projectedRankings = board;
			});
			if (data.laws) laws = data.laws;
			if (data.treaties) treaties = data.treaties;
			if (data.rumors) rumors = data.rumors;
			if (data.truths) truths = data.truths;
			landEditable(data.record_editable);
			// Assign-only, for the same reason as player_activity below: the
			// payload is best-effort, and a resync that lost that one query
			// shouldn't blank the dots.
			if (data.laws_rumors_seen) {
				lawsSeenRev = data.laws_rumors_seen.laws;
				rumorsSeenRev = data.laws_rumors_seen.rumors;
				// Forward only: this read may have been in flight while the sheet
				// reported a newer update here. An older server omits the field,
				// which leaves it unknown and the dot dark.
				rankingsSeenUpdate = advanceRankingsMarker(rankingsSeenUpdate, data.laws_rumors_seen.rankings);
				// Same, for the Tones row's dot (migration 068).
				tonesSeenRev = advanceTonesMarker(tonesSeenRev, data.laws_rumors_seen.tones);
			}
			// Who is online is the socket's to say (PresenceSnapshot), not this read's, so it is carried
			// over: a load on an open socket hears no new snapshot until someone joins or leaves. A new
			// socket is sent one, held until its load is in.
			const online = new Set(members.filter((m) => m.online).map((m) => m.id));
			members = data.players.map((p) => ({ id: p.id, display_name: p.display_name, online: online.has(p.id) }));
			// Assign-only: the payload is best-effort server-side, and a resync
			// that lost the one query shouldn't blank a header line that was
			// already correct.
			if (data.player_activity) playerActivity = muteMarks.settle(data.player_activity, activitySent);
			// A phase with no row state (the endgame, a row not begun) answers "none": an older resync that is
			// still waiting must not write its row state over that.
			if (!(data.game.phase === 'main_event' && data.game.current_row > 0)) resyncOrder.landNoRow(ticket);

			// Resolve our seat from whichever roster just arrived, rather than
			// only from the one onMount happened to see. A first load that
			// failed never reaches here, so without this a player who stayed on
			// the page (see onMount) would sit at a table the app didn't know
			// they were sitting at even after a later resync succeeded.
			// Assign-only, never clear: a mid-game roster that somehow omits us
			// is not a reason to pull the seat out from under a live session.
			// Until onMount has `me`, wait on the check in flight: a resync that
			// beats getMe home must not read null and silently lose the seat.
			// With none in flight, because that check failed, ask again.
			const account = me ?? (await (mePromise ?? askAccount()));
			const seat = account ? data.players.find((p) => p.account_id === account.id) : undefined;
			if (seat) currentPlayerID = seat.id;

			// Assigned here, once every fetch in the round above has landed, rather
			// than from inside the individual promise callbacks. Keeping the
			// original assignment order matters: a derived that reads assets and
			// secrets together must never observe one updated without the other —
			// that is the shape of the asset.taken bug that froze reactivity.
			landAssets(assetData.assets);
			// null means the secrets fetch failed and was tolerated; leave whatever
			// is already on screen rather than blanking it.
			landSecrets(secretData?.secrets ?? null);

			// Public record, plans, active roll, and active scene only matter
			// in main_event.
			if (data.game.phase === 'main_event' && data.game.current_row > 0) {
				// As the reads of the plans and the scene go out, so that one sent before them cannot
				// land on top of what they say.
				const landResync = startResync(wsCtx, handOff.flush);
				// A war's hold needs the wars read as well (a tab that was away comes back to one): they are
				// put on the page with the row state, so it opens drawn whole (lib/sync/handOff.ts, `readAhead`).
				// Waited for no longer than a hand-off waits: the other reads here must not be held up by it.
				const warsRead = data.row_state && readAhead.current?.(data.row_state);
				const warsAhead = warsRead ? within(warsRead, HAND_OFF_MAX_MS, handOffTimer) : null;
				const landRecord = startListRead(wsCtx, 'recordRows');
				const landTokens = startListRead(wsCtx, 'planTokens');
				const landBanked = startListRead(wsCtx, 'bankedDice');
				const [recordData, , plansData, tokensData, sceneData, bankedData, writeWars] = await Promise.all([
					getFullRecord(gameID),
					// Installs the roll itself, guarded against the live roll events
					// and fetches it races — see syncActiveRoll.
					syncActiveRoll(wsCtx, getActiveRollForGame(gameID)),
					listPlans(gameID),
					listPlanTokens(gameID).catch(() => null),
					getActiveScene(gameID).catch(() => null),
					listBankedDice(gameID).catch(() => null),
					warsAhead,
				]);
				landRecord(recordData.rows);
				// A failed read of either assigns nothing: it must not wipe the list (#lib/sync/listReads).
				landTokens(tokensData?.tokens ?? null);
				writeWars?.();
				// Not over a newer resync's, nor over a live row state that came after this read went out
				// (#lib/sync/resyncOrder): the wait for the wars above is what lets them overtake it.
				if (resyncOrder.landRow(ticket)) rowState = data.row_state ?? null;
				landBanked(bankedData?.dice ?? null);
				// Last: it writes the plans and the scene, then lets go of anything still waiting.
				landResync(plansData.plans, sceneData);
			} else if (data.game.phase === 'shake_up' || data.game.phase === 'ended') {
				// The endgame has no scene, just the current shake-up roll
				// (getActiveRollForGame is shake-up-aware), the now-static Public
				// Record (rows 1-13 are frozen from here on — one fetch, no
				// polling) and the plans, which the record's entries are named
				// from. Shake-up rolls never enter the voting stage, so
				// activeRollVotes is left alone here — ShakeUpView passes
				// DiceRollPanel a literal empty votes array.
				// Parallel for the same reason as the round above: these are
				// independent, and serialising them cost an extra ~390ms hop in the
				// endgame. The record and the plans are tolerated, so their failing
				// still leaves the roll on screen. The roll is not: it is what the Shake-Up turns on,
				// and a failed read of it that was swallowed left a first load with no
				// roll, nothing said and no second try (the events only patch a roll
				// that is already on screen). Failing here keeps what the page holds,
				// and the connection tries the whole load again, as it does for the
				// plans in the Main Event above.
				await readEndgame(
					wsCtx,
					() => syncActiveRoll(wsCtx, getActiveRollForGame(gameID), { votes: false }),
					() => getFullRecord(gameID),
				);
			}

			// Every loadGameState after the first (a reconnect, a tab made visible again, a phase change,
			// the closing's own resync after a refused action) tells the Prologue
			// to read its own claims, hands and slot ANYs again: events missed while the socket was
			// away left it nothing to react to, and the round store above moved only the round.
			// Not on the first load: the view's own mount reads then.
			const wasLoaded = gameStateLoaded;
			gameStateLoaded = true;
			tableSettled = true;
			firstRowState = null;
			// Opening the table is use, reported once it has loaded with a seat
			// (the endpoint 403s a non-member), whichever try that took. Only in a
			// visible tab: a browser restoring its tabs loads the background ones
			// too, and nobody has seen those.
			if (!wasLoaded && currentPlayerID !== null && document.visibilityState === 'visible') pingActivity();
			if (wasLoaded && data.game.phase === 'prologue') prologue.events.resync();
			// Panels that hold state of their own read it again (a war's panel), for the same reason.
			if (wasLoaded) announceResync();
			// Written on success only, so a failed refresh never overwrites a
			// good snapshot with a partial one.
			writeTableSnapshot(gameID, captureSnapshot());
			// A resync that reached here has replaced every field it owns, so
			// whatever the banner was complaining about is moot. Clearing on
			// success rather than on entry means a *failed* resync leaves the
			// previous message up instead of blanking it mid-flight.
			// Safe to clear unconditionally now that only load failures live
			// here — this line used to erase action errors too, seconds after
			// the player raised them.
			loadError = '';
			return true;
		} catch (e) {
			// Only the initial load may raise the banner. This function runs on
			// every WS (re)connect — including the reconnect a returning player
			// triggers by making the tab visible (see ws.ts's onVisibility). If
			// the server was redeployed or the machine slept while the tab sat
			// in the background, the first fetch over a dead pooled connection
			// fails with a bare "Failed to fetch" even though the socket just
			// opened fine and the very next resync will succeed. A failed
			// background refresh must leave the page showing what it already
			// had — the same call profile/+page.svelte's refreshTables makes.
			if (!gameStateLoaded) {
				loadError = e instanceof Error ? e.message : 'Could not load game state.';
			}
			// Quiet on screen, but not to the connection: it closes this socket
			// and resyncs again at the growing backoff, rather than keeping a live
			// socket over a board that never refreshed.
			return false;
		} finally {
			landed();
		}
	}

	// ── Activity heartbeat ────────────────────────────────────────────────────
	// Tells the server this player has the table on screen, which is what the
	// Retinue header's "last here 3h ago" reads, and what a turn reminder falls
	// back on to skip a table in use. Only foreground events fire it — a load in a
	// visible tab, and a tab becoming visible — because the whole point is to mean
	// something a socket connection doesn't: a tab left open on a phone in a
	// drawer stays connected for days, and would otherwise report as present.
	//
	// Throttled here as well as server-side (playerActivityThrottle, one hour).
	// The server one is what makes the value honest; this one just avoids a
	// request per tab switch, which on a phone is a lot of requests to have
	// the server decline.
	const ACTIVITY_MIN_GAP_MS = 5 * 60_000;
	let lastActivityPing = 0;
	function pingActivity() {
		const now = Date.now();
		if (now - lastActivityPing < ACTIVITY_MIN_GAP_MS) return;
		lastActivityPing = now;
		// Fire-and-forget by design: this is observational, and a failure must
		// never surface as an error banner over the game.
		void touchActivity(gameID, Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => {});
	}

	onMount(() => {
		const onVisible = () => {
			if (document.visibilityState === 'visible') pingActivity();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	});

	// What someone typing on Play is read from (#lib/roll/typingInPlay).
	onMount(() => typing.listen());

	// Remember that the window was hidden, for chat's divider (see
	// rereadSeenMarkers). Set on hide only; the return that follows is what reads
	// it, and rereadSeenMarkers clears it.
	onMount(() => {
		const onHidden = () => {
			if (document.visibilityState !== 'hidden') return;
			hiddenSinceReread = true;
			chatReadWhenHidden = chatLastReadPostID;
		};
		document.addEventListener('visibilitychange', onHidden);
		return () => document.removeEventListener('visibilitychange', onHidden);
	});

	onMount(async () => {
		// Before the first await: opening the table is itself use.
		tableUse = trackTableUse();
		try {
			// Paint last-known state before touching the network. The load below
			// runs regardless and overwrites all of it — this only decides
			// whether the player watches a spinner for a second or looks at
			// their table while it refreshes.
			//
			// `loading` is what gates the whole render, so clearing it here is
			// the entire point. `gameStateLoaded` is deliberately NOT set: it
			// governs error reporting, and a snapshot is not evidence that the
			// server can still be reached, so a failed first load must still
			// raise its banner — over the stale content, which is honest.
			const cached = readTableSnapshot(gameID);
			if (cached) {
				applySnapshot(cached);
				loading = false;
			}

			// getMe and the WebSocket handshake are independent — the upgrade
			// carries the session cookie and needs nothing from the account object
			// — so they run concurrently, saving one ~390ms round trip off the
			// front of every table load.
			const asked = askAccount();
			// A move's messages arrive as one frame and are applied together (lib/sync/handOff.ts).
			const conn = createConnection(gameID, (msg) => handOff.receive([msg]), loadGameState, {
				onBatch: handOff.receive,
				onOpen: (send) => tableUse?.connected(send),
				onStatus: (status) => setConnectionDown(status === 'down'),
				onForeground: () => {
					void rereadSeenMarkers();
					void assetNews.refresh();
					rollsSeen.reread();
				},
			});
			disconnect = conn.disconnect;
			resync = conn.resync;
			publishConnection(() => void conn.retryNow());

			if (!(await asked)) {
				// Stop the socket retrying against a page we are leaving. Opening it
				// before the auth check is what buys the overlap; the server rejects
				// the upgrade for a signed-out visitor, and without this the backoff
				// would keep reconnecting after the redirect.
				disconnect();
				void goto(resolve(`/?next=/table/${gameID}`)); // navigation: nothing follows it
				return;
			}
			// createConnection (above) runs loadGameState on every (re)connect —
			// including this initial one — and buffers any events that arrive
			// during the fetch so we never miss a transition. Await `ready` so the
			// seat it resolves is available below.
			await conn.ready;

			// `ready` resolves through a `.finally`, so it settles whether that
			// first resync succeeded or failed — deliberately, so a failed
			// fetch can't leave the socket frozen. The cost is that an
			// unresolved seat here is ambiguous: it means either "no seat at
			// this table" or "the fetch never landed". Only the first is
			// grounds for sending someone away. Reading the second as one
			// bounced players to /profile over a transient blip — exactly what
			// a dead pooled connection after a redeploy produces — and it
			// looked random, because reopening the tab usually worked. The
			// catch in loadGameState has already put the reason on screen;
			// stay put and let the next resync repair it.
			if (!gameStateLoaded) return;

			if (currentPlayerID === null) {
				void goto(resolve('/profile')); // navigation: nothing follows it
			}
		} catch (e) {
			loadError = e instanceof Error ? e.message : 'Could not load table.';
		} finally {
			loading = false;
		}
	});

	// The endgame-mode interrupt modal used to live here — a facilitator-only
	// scrim triggered by the `uneasy:endgame_choice_required` window event, with
	// a Cancel button that dropped the table into limbo. Retired with the row
	// 7 → 8 table vote (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §7): the mode is
	// settled by everyone, one row before it can matter, in
	// EndgameVotePanel.svelte. The 409 that drove it is now an ordinary error.

	onDestroy(() => {
		clearTimeout(markerRereads.laws);
		clearTimeout(markerRereads.rumors);
		disconnect?.();
		stopReadRetries(wsCtx);
		stopCatchUp(chatFeed);
		tableUse?.stop();
		handOff.destroy();
		clearConnection();
		typingTimeouts.forEach(clearTimeout);
		assetNews.destroy();
		rollsSeen.destroy();
		rollSheet.destroy();
		motion.destroy();
	});

	// A move failed in a way that leaves this page perhaps behind (#lib/api/tableBehind), and nothing may be
	// coming to say what is true: load the table.
	useWindowEvents(['table_behind'], () => resync());

	// ── Plan helpers ─────────────────────────────────────────────────────────
	/** Re-fetches the plan list and tokens. Passed to MainEventView as
	 *  onPlansChanged; preparing a plan also places a token, so the grid pips
	 *  must stay in sync with the plan list. */
	async function refreshPlans() {
		// A failed read may hide the player's own move, and nothing else is coming for it: load the table,
		// once however many of the reads fail.
		let asked = false;
		const reload = () => {
			if (asked) return;
			asked = true;
			resync();
		};
		try {
			// Also refetch assets: many plan actions mutate assets (festivity
			// introduces/takes peers, war seizes, duels/demands break marginalia),
			// but asset deltas otherwise arrive only over the WebSocket. Pulling
			// them here means the actor's own screen (retinue, peer lists) reflects
			// the change even if the socket is momentarily down — plans alone left
			// it stale until a reload.
			// The assets come on their own: the plans don't wait for them, and the answer is judged in the
			// tick that assigns it (#lib/sync/listReads). The tokens come with the plans, so the prepare
			// screen's eligibility key changes once, not twice. A failed read assigns nothing.
			const landAssets = startListRead(wsCtx, 'assets');
			void listAssets(gameID)
				.then((d) => landAssets(d.assets))
				.catch(reload);
			const landTokens = startListRead(wsCtx, 'planTokens');
			const [landPlans, tokensData] = await Promise.all([readPlans(wsCtx), listPlanTokens(gameID).catch(() => null)]);
			landTokens(tokensData?.tokens ?? null);
			// Last, and by the gate: the list may have to wait for the row state, and the
			// tokens don't (#lib/sync/handOff).
			landPlans();
		} catch {
			reload();
		}
	}

	// ── Tone-setting ──────────────────────────────────────────────────────────
	// Rendered inside the Tones sheet, not in the page banner. The sheet is a
	// scrim and a raised panel over its column, so a message in the page banner
	// is painted underneath the dialog the player is looking at — they'd see the
	// topic silently fail to change with the dialog still open. Cleared when the
	// sheet opens.
	let toneError = $state('');

	/** Both entry points to the Tones sheet (the chat header's chip and the
	 *  lobby's and prologue's own links) go through here so a message left over
	 *  from a previous visit never greets the player on open. */
	function openTones() {
		toneError = '';
		tonesOpen = true;
	}

	/** In-flight tone writes, keyed by topic — owned by #lib/tones/toneWrites and
	 *  also read by ws-handlers to drop this client's own echoes. */
	const toneWrites = new Map<number, ToneWrite>();

	/** The refetch rules' counters (#lib/tones/toneWrites): taps that began a write, and
	 *  fetches sent, per topic. */
	const toneCounters = newToneCounters();

	/** The last tap that found nothing higher (the floor is Never). A new object
	 *  each time, so the sheet reacts to a second tap on the same tile. */
	let toneBlocked = $state<{ topicID: number } | null>(null);

	const toneWriteCtx: ToneWriteContext = {
		get gameID() {
			return gameID;
		},
		// Paints the player's own setting and the tile at max(own, floor), and says
		// which tile it painted: the echo filter remembers it.
		paint: (topicID, own) => {
			let tile = own;
			toneTopics = toneTopics.map((t) => {
				if (t.id !== topicID) return t;
				const painted = paintOwn(t, own);
				tile = painted.status;
				return painted;
			});
			return tile;
		},
		applyView: (topicID, view, pendingOwn) => {
			toneTopics = toneTopics.map((t) => (t.id === topicID ? applyToneView(t, view, pendingOwn) : t));
		},
		blocked: (topicID) => {
			toneBlocked = { topicID };
		},
		noteWritten: noteOwnToneWrite,
		setError: (message) => {
			toneError = message;
		},
		inFlight: toneWrites,
		counters: toneCounters,
	};

	function cycleTopicStatus(topic: ToneTopic) {
		// Read the tile and its floor off the live array rather than the `topic`
		// argument. The argument is a snapshot from render, and taps can outrun it.
		const live = toneTopics.find((t) => t.id === topic.id) ?? topic;
		void cycleToneStatus(toneWriteCtx, topic.id, live);
	}

	/** Adds a custom topic. Resolves true if it was added, so the sheet can
	 *  clear its box. */
	async function addTopic(text: string): Promise<boolean> {
		toneError = '';
		try {
			const { topic } = await addToneTopic(gameID, text);
			noteOwnToneWrite(topic.id, topic.rev);
			return true;
		} catch (e) {
			toneError = e instanceof Error ? e.message : 'Could not add topic.';
			return false;
		}
	}
</script>

<div class="table-page" data-layout={layoutMode}>
	<TableTitleBar
		{title}
		gameId={gameID}
		route={page.url.pathname}
		phase={game?.phase}
		{game}
		{players}
		{rankings}
		projected={projectedRankings}
		{currentPlayerID}
		onRankingsOpen={openRankingsSheet}
		bind:rankingsOpen
		prologueBoard={game?.phase === 'prologue' ? prologue.board : null}
		{rankingsNew}
		latestRankingUpdate={latestUpdate}
		onRankingsSeen={reportRankingsSeen}
	/>

	<PlayerRow
		{players}
		{currentPlayerID}
		waitingPlayerIDs={shownWaiting}
		{mutedPlayerIDs}
		{atRiskByPlayer}
		{newByPlayer}
		settled={tableSettled}
		onSelect={(playerID) => (retinueOpenForPlayer = playerID)}
	/>

	{#if loadError}
		<ErrorText message={loadError} extra="error" />
	{/if}

	<!--
		The three panes, left to right: Public Record, Play, Chat. Wide windows show
		them as columns and narrow ones swap them with tabs, but all three stay
		mounted either way (a pane that isn't showing is only hidden), so the chat
		keeps its place in the feed while you are on Play. `data-layout` is how the
		stylesheet below knows which; it comes from lib/table/tableLayout, the one place
		the breakpoints are read.
	-->
	<div class="panes" data-layout={layoutMode}>
		<!-- Public Record ───────────────────────────────────────────────────────
		     Events, Laws or Rumors, chosen by the chips at its foot. Shown in
		     every phase: in the Prologue Events is the thirteen blank rows while
		     Laws and Rumors fill up, and the lobby gets no special treatment. -->
		<ShellColumn
			pane="record"
			label="Public Record"
			shown={paneShown.record}
			bind:el={recordColumn}
			head={nameColumns ? recordHead : undefined}
			foot={recordFoot}
		>
			{#if !loading && game}
				{#if recordTab === 'events'}
					<PublicRecord
						rows={recordRows}
						currentRow={game.current_row}
						phase={game.phase}
						shakeUpCategory={game.shake_up_category}
						prologueRound={prologueChoosingRound}
						prologueClosing={!!game.prologue_ranking_step}
						playerNames={playerNameMap}
						{players}
						onPlanJump={jumpToPlan}
						onSceneJump={jumpToScene}
						onArrivalJump={jumpToArrival}
						onRoundJump={jumpToRound}
						onActJump={jumpToAct}
						waiting={recordJump.waiting}
					/>
				{:else}
					<div class="record-list">
						<LawsRumors
							kind={recordTab}
							{laws}
							{treaties}
							{rumors}
							{truths}
							{plans}
							{players}
							playerNames={playerNameMap}
							{assets}
							seenLaws={lawsSeenRev}
							seenRumors={rumorsSeenRev}
							editable={recordEditable}
						/>
					</div>
				{/if}
			{/if}
		</ShellColumn>

		<!-- Play ────────────────────────────────────────────────────────────────
		     The war bands and the open step's heading are drawn by the phase view. -->
		<ShellColumn
			pane="play"
			label="Play"
			shown={paneShown.play}
			bind:el={playColumn}
			head={nameColumns ? playHead : undefined}
			foot={playFoot}
		>
			<!-- play-steps: a button that makes or declines a move is centred (shared/actionButton.css). -->
			<div
				class="phase-column play-steps"
				class:covered={rollSheet.covered}
				inert={rollSheet.covered}
				use:copyPresence={(now) => {
					copy = now;
				}}
				use:copyDim={() => ownMove.active() && motion.gate.watching()}
			>
				<!-- The first line of the play area: for a viewer looking at a copy on a device that won't get
				     a push, one row to fix it. Outside every copy, so it is never faded (WatcherPingRow). -->
				{#if pingRowVisible({ copy, yourMove: phaseHeading?.yours ?? false, pushState: push.current })}
					<WatcherPingRow inset={game?.phase === 'main_event' ? 'main_event' : 'phase'} />
				{/if}
				{#if !loading && game}
					<!-- The main event draws the open step's heading itself, at the top of
					     the step. The other phases haven't moved onto steps yet, so until
					     each does the page states the same ask above it. -->
					{#if game.phase !== 'main_event' && phaseHeading}
						<!-- The heading is part of a phase's copy and fades only while that view is drawing one
						     (`prologueCopy`, `shakeUpCopy`: each view publishes it). `phaseHeading.watching` is
						     also true for a Prologue player who is done but can still undo it, while their own
						     claim is still landing (the modal is open or its reply is being applied), and for a
						     Shake-Up reactor who has picked; all of those keep their own screen and so their own
						     gold heading. -->
						<div class="phase-heading">
							<div
								data-watching={(game.phase === 'shake_up' && shakeUpCopy) ||
									(game.phase === 'prologue' && prologueCopy)}
							>
								<StepHeading heading={phaseHeading} />
							</div>
						</div>
					{/if}
				{/if}

				<!--
					A throw during render used to blank the page with no message: there was no
					boundary anywhere in the app, and the two incidents we've had (the
					asset.taken payload that had to be merged rather than replaced, and the
					optimistic-append/WS duplicate key) both presented as "the UI froze"
					rather than as an error. Scoped to the phase views only — the title bar,
					player row, Public Record and chat stay alive, so the
					player can still read the table and reach the reload. `reset` re-renders:
					worth offering first, since a bad payload is usually repaired by the next
					resync.
				-->
				<svelte:boundary
					onerror={(error) => {
						const where = `table phase view (${game?.phase ?? 'no game'})`;
						logBoundaryError(where, error);
						reportRenderCrash(where, error, game?.id);
					}}
				>
					{#if loading}
						<div class="center-message">Loading…</div>

						<!-- ── Lobby ──────────────────────────────────────────────────────────── -->
					{:else if game?.phase === 'lobby'}
						<LobbyView
							{gameID}
							{game}
							{players}
							{members}
							{currentPlayerID}
							{waitingPlayerIDs}
							{isFacilitator}
							{vapidPublicKey}
							bind:accountOn={accountNotificationsOn}
							{tonesSetCount}
							onOpenTones={openTones}
							onOpenHelp={() => openHelp()}
						/>

						<!-- ── Prologue ───────────────────────────────────────────────────────── -->
					{:else if game?.phase === 'prologue'}
						<PrologueView
							{gameID}
							{game}
							bind:players
							bind:rankings
							bind:assets
							{currentPlayerID}
							bind:waitingOn
							bind:watchingCopy={prologueCopy}
							{laws}
							{rumors}
							{tonesSetCount}
							onResync={() => resync()}
							{prologue}
							onOpenTones={openTones}
							onOpenRankings={() => (rankingsOpen = true)}
							onOpenRetinue={(playerID) => (retinueOpenForPlayer = playerID ?? currentPlayerID)}
							onOpenLaws={() => showRecordTab('laws')}
							onOpenRumors={() => showRecordTab('rumors')}
						/>

						<!-- ── Main Event ─────────────────────────────────────────────────────── -->
					{:else if game?.phase === 'main_event'}
						<MainEventView
							{game}
							{players}
							{rankings}
							{assets}
							{currentPlayerID}
							bind:recordRows
							{rowState}
							bind:activeRoll
							bind:activeRollDice
							bind:activeRollVotes
							bind:activeRollParticipants
							bind:bankedDice={
								() => bankedDice,
								(v) => {
									// The dice panel's own write after a spend: a read sent before it must not bring the die back.
									tableReads(wsCtx).bankedDice.wrote(bankedDice, v);
									bankedDice = v;
								}
							}
							{plans}
							{planTokens}
							onPlansChanged={refreshPlans}
							onRollCast={(roll) => castRollAnswer(wsCtx, roll)}
							{activeScene}
							{activeScenePeers}
							sceneSetupDraft={shownSceneDraft}
							preparePlanDraft={shownPlanDraft}
							{newSteps}
							onSceneRefresh={refreshActiveScene}
							onOpenChat={openChat}
							bind:waitingOn
						/>

						<!-- ── Shake-Up ───────────────────────────────────────────────────────── -->
					{:else if game?.phase === 'shake_up'}
						<ShakeUpView
							{gameID}
							{game}
							{players}
							{assets}
							{rankings}
							{currentPlayerID}
							bind:activeRoll
							bind:activeRollDice
							bind:activeRollParticipants
							bind:waitingOn
							bind:watchingCopy={shakeUpCopy}
						/>

						<!-- ── Ended ──────────────────────────────────────────────────────────── -->
					{:else if game?.phase === 'ended'}
						<EndedView
							{rankings}
							{players}
							{assets}
							{laws}
							{rumors}
							{currentPlayerID}
							onOpenRetinue={(playerID) => (retinueOpenForPlayer = playerID)}
							onOpenLaws={() => showRecordTab('laws')}
							onOpenRumors={() => showRecordTab('rumors')}
						/>
					{:else if game}
						<!-- A game whose phase this page doesn't know. With no game at all (a
						     first load that failed) there is nothing to draw: the error above says why. -->
						<div class="center-message">Unknown phase.</div>
					{/if}

					{#snippet failed(_error, reset)}
						<div class="center-message boundary-failed" role="alert">
							<p>Something went wrong displaying this part of the table.</p>
							<div class="boundary-actions">
								<button class="action-btn primary not-a-move" onclick={reset}>Try again</button>
								<button class="action-btn secondary not-a-move" onclick={() => location.reload()}>
									Reload the page
								</button>
							</div>
						</div>
					{/snippet}
				</svelte:boundary>
			</div>
			<!-- /.phase-column -->
		</ShellColumn>

		<!-- Chat ────────────────────────────────────────────────────────────────
		     Tones open from the chat header and rise over this column. -->
		<ShellColumn pane="chat" label="Chat" shown={paneShown.chat} bind:el={chatColumn} foot={chatFoot}>
			{#if !loading && currentPlayerID != null && game}
				<ChatPanel
					{gameID}
					feed={chatFeed}
					chatWindow={chatWindowOf(game.phase, game.current_row)}
					{players}
					{currentPlayerID}
					{typingLabel}
					{activeScene}
					{activeScenePeers}
					{assets}
					{plans}
					{rollsSeen}
					openRoll={rollSheet.open}
					holdAfter={rollSheet.chatAfter}
					onReleaseHold={rollSheet.releaseChat}
					jumpRequest={chatJumpRequest}
					composeRequest={chatComposeRequest}
					visible={paneShown.chat}
					showName={layoutMode !== 'phone'}
					{tonesSetCount}
					{tonesNew}
					onOpenTones={openTones}
				/>
			{/if}

			<TonesSheet
				open={tonesOpen}
				onClose={() => (tonesOpen = false)}
				topics={toneTopics}
				locked={tonesLocked}
				error={toneError}
				onCycle={cycleTopicStatus}
				blocked={toneBlocked}
				onAdd={addTopic}
			/>
		</ShellColumn>
	</div>

	<PeekLayer layer={peekLayer} />

	<RollSheet
		sheet={rollSheet}
		gameID={game?.id}
		{plans}
		{players}
		{assets}
		{rankings}
		viewerID={currentPlayerID}
		step={phaseHeading
			? {
					label: phaseHeading.label,
					yours: phaseHeading.yours,
					planID: rowState?.plan_id ?? null,
					spendingIn: game?.phase === 'shake_up' && game.shake_up_step === 2 ? game.shake_up_category : null,
				}
			: null}
		onGo={() => (activePane = 'play')}
	/>

	<RetinueSheet open={retinueOpenForPlayer !== null} onClose={() => (retinueOpenForPlayer = null)}>
		{#if retinueOpenForPlayer !== null}
			<RetinueView
				playerId={retinueOpenForPlayer}
				{players}
				{members}
				{playerActivity}
				{assets}
				{secrets}
				{rankings}
				viewerPlayerId={currentPlayerID}
				focusPlayerId={blockingPlayerID}
				isWaitedOn={shownWaiting.has(retinueOpenForPlayer)}
				{rowState}
				assetNews={assetNews.visible}
				onCardSeen={(assetID) => assetNews.markCard(assetID)}
				prologueRound={prologueChoosingRound}
				phase={game?.phase ?? null}
				revisableUntil={secretRevisableUntil}
				onSecretsChanged={() => refetchSecrets(wsCtx)}
				onMarginaliaAdded={(assetID, marginalia) => applyMarginaliaAdded(wsCtx, assetID, marginalia)}
			/>
		{/if}
	</RetinueSheet>
</div>

<!-- What a column's name bar and foot hold. A name bar only from three columns up,
     where no tab names the pane. The foot is the tab bar the layout calls for, and
     for the Public Record the Events / Laws / Rumors chips above it. Only the pane
     that is showing draws its foot, so the page never holds a second, hidden copy
     of a tab bar. -->
{#snippet recordHead()}
	<PaneName pane="record" marked={paneMarks.record} />
{/snippet}

{#snippet playHead()}
	<PaneName pane="play" marked={paneMarks.play} />
{/snippet}

{#snippet recordFoot()}
	{#if paneShown.record}
		<!-- Pinned over the chips, so it shows wherever the list is scrolled to. -->
		{#if recordTab === 'events' && recordJump.error}
			<ErrorText message={recordJump.error} extra="error" />
		{/if}
		<RecordTabs current={recordTab} {lawsNew} {rumorsNew} onSelect={(tab) => (recordTab = tab)} />
		{#if tabPanes.length > 0}
			<PaneTabs panes={tabPanes} current={tabCurrent} marks={paneMarks} onSelect={selectPane} />
		{/if}
	{/if}
{/snippet}

{#snippet playFoot()}
	{#if paneShown.play && tabPanes.length > 0}
		<PaneTabs panes={tabPanes} current={tabCurrent} marks={paneMarks} onSelect={selectPane} />
	{/if}
{/snippet}

<!-- Chat has a tab bar only on a phone: from two columns up it is docked. -->
{#snippet chatFoot()}
	{#if paneShown.chat && layoutMode === 'phone'}
		<PaneTabs panes={tabPanes} current={tabCurrent} marks={paneMarks} onSelect={selectPane} />
	{/if}
{/snippet}

<style>
	/* ── Layout ─────────────────────────────────────────────────────────────── */

	.table-page {
		display: flex;
		flex-direction: column;
		/* Fills main.full-bleed, which the layout sizes to the viewport minus
		   whatever the update banner is taking (see body:has in +layout.svelte). */
		height: 100%;
		max-width: 100%;
		/* The column group's widest box for this layout (app.css). The title bar,
		   the player row and the panes are all this wide, or the window if it is
		   narrower, and centred: one width, set here once. */
		--table-group: var(--layout-column-max);
	}
	.table-page[data-layout='two'] {
		--table-group: var(--layout-group-two);
	}
	.table-page[data-layout='three'] {
		--table-group: var(--layout-group-three);
	}

	/* The panes. A column is drawn at phone width, between 360 and 440: columns
	   share spare room equally up to the top of that band, and past it the group
	   is centred (docs/style/layout-widths.md "Layout widths"). The gaps between columns
	   are --space-2, and there is no padding outside the outer two: the group's
	   box is exactly the columns and gaps, so the title bar above and the player
	   row sit over the same box. The breakpoints in lib/breakpoints.ts are device
	   widths (744 and 1112), where the columns fit with room to spare.

	   One row, always: the columns are as tall as the space under the player row
	   and scroll inside. Panes that share the screen (all three on a phone; the
	   left column's two at two columns) sit in the same grid cell and are told
	   apart by ShellColumn hiding the ones that aren't shown. */
	.panes {
		flex: 1;
		min-height: 0;
		width: min(100%, var(--table-group));
		margin-inline: auto;
		display: grid;
		grid-template-rows: minmax(0, 1fr);
		justify-content: center;
	}

	/* A phone: one column, capped at the top of the band and centred. */
	.panes[data-layout='phone'] {
		grid-template-columns: minmax(0, var(--layout-column-max));
	}
	.panes[data-layout='phone'] > :global(.shell-column) {
		grid-area: 1 / 1;
	}

	/* Two columns: Chat docked on the right; the left column is Public Record or
	   Play. */
	.panes[data-layout='two'] {
		grid-template-columns: repeat(2, minmax(var(--layout-column-min), var(--layout-column-max)));
		column-gap: var(--space-2);
	}
	.panes[data-layout='two'] > :global(.shell-column[data-pane='record']),
	.panes[data-layout='two'] > :global(.shell-column[data-pane='play']) {
		grid-area: 1 / 1;
	}
	.panes[data-layout='two'] > :global(.shell-column[data-pane='chat']) {
		grid-area: 1 / 2;
	}

	/* Three columns, side by side. */
	.panes[data-layout='three'] {
		grid-template-columns: repeat(3, minmax(var(--layout-column-min), var(--layout-column-max)));
		column-gap: var(--space-2);
	}

	/* Columns have no boxes: only a thin line in the gutter between them. */
	.panes[data-layout='two'] > :global(.shell-column[data-pane='chat'])::before,
	.panes[data-layout='three'] > :global(.shell-column[data-pane='play'])::before,
	.panes[data-layout='three'] > :global(.shell-column[data-pane='chat'])::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: calc(-1 * var(--space-1) - 0.5px);
		width: 1px;
		background: var(--color-border);
		pointer-events: none;
	}

	/* The play column's content. The open step's heading (outside the main
	   event) sits above the phase view in it, so it shares the column's width and not the other panes'.
	   A named query container: components inside adapt to the COLUMN's width via
	   @container column (…), never to the viewport (docs/style/layout-widths.md "Layout
	   widths"). */
	.phase-column {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		container: column / inline-size;
	}
	/* A roll's dice haven't fallen: the step behind the sheet would tell the answer. */
	.phase-column.covered {
		visibility: hidden;
	}

	/* The open step's heading above the lobby, the Prologue, the Shake-Up and the
	   end. Each of those pads its content 8px from the sides, so the heading takes
	   the same 8px and shares a left edge with the first line under it. The Main
	   Event draws its own heading, inside its own 8px padding: every screen of the
	   play column has the same 8px screen gutter (docs/style/layout-widths.md "Layout
	   widths"). */
	.phase-heading {
		flex: none;
		padding: var(--space-4) var(--layout-gutter) 0;
	}

	/* Laws and Rumors: plain lists that scroll inside the column. No padding above: each starts with
	   its heading, which is the 44px the Events list starts with (RecordHeading), so the heading
	   doesn't jump as you switch tabs. */
	.record-list {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 var(--layout-gutter) var(--space-3);
	}

	/* :global — see ChatPanel; the element belongs to ErrorText now. */
	.table-page :global(.error) {
		padding: var(--space-2) var(--space-4);
		flex-shrink: 0;
	}

	/* Error-boundary fallback. Inherits .center-message's fill-and-centre. */
	.boundary-failed {
		flex-direction: column;
		gap: var(--space-3);
		text-align: center;
		padding: var(--space-4);
	}
	.boundary-actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
		justify-content: center;
	}

	.center-message {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		color: var(--color-text-secondary);
	}
</style>
