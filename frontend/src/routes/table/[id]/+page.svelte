<!--
  Game shell: loads full game state, routes to phase-specific views, and frames
  them. The frame is a title bar (Home, the table's title, Help) and the player
  row, both as wide as the column group below them, above three panes: the Public Record, Play and Chat.
  A wide window shows the panes as columns and a narrow one swaps them with
  tabs (see lib/breakpoints.ts and docs/style/layout-widths.md "Layout widths"). This page is the
  markup and the wiring between its modules: the data (lib/table/tableData), the live updates
  (./wsContext.svelte and ./ws-handlers), the loads (./tableLoad.svelte), and one module per other
  job, each made below. The pieces of the frame are in lib/components/table/.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/modalShell.css';
	import '#lib/components/shared/statusText.css';
	import { fromAction } from 'svelte/attachments';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { leaveWithin } from '#lib/boot/leaveWithin.js';
	import { onMount, onDestroy, untrack } from 'svelte';
	import { getRoll } from '#lib/api/index.js';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { clearConnection } from '#lib/sync/connectionStatus.svelte.js';
	import { createTableData, createTableLive } from '#lib/table/tableData.svelte.js';
	import { provideSavedTextOwner, pruneSaved, type TableProgress } from '#lib/savedText.svelte.js';
	import { logBoundaryError } from '#lib/boundaryError.js';
	import { reportRenderCrash } from '#lib/renderCrash.js';
	import {
		castRollAnswer,
		tableReads,
		stopReadRetries,
		refreshProjectedRankings,
		applyMarginaliaAdded,
		refetchSecrets,
	} from './ws-handlers';
	import { createTableLink } from './wsContext.svelte';
	import { createTableLoad } from './tableLoad.svelte';
	import { stopCatchUp, countUnread, hasUnreadMention } from '#lib/chat/chatFeed.js';
	import { createChatFeed } from '#lib/chat/chatFeedState.svelte.js';
	import { useChatOutbox } from '#lib/chat/chatOutboxState.svelte.js';
	import { chatWindowOf } from '#lib/chat/chatEdit.js';
	import { createToneSheet } from '#lib/tones/toneSheet.svelte.js';
	import MainEventView from '#lib/components/phases/MainEventView.svelte';
	import RollSheet from '#lib/components/roll/RollSheet.svelte';
	import { createRollSheet } from '#lib/roll/rollSheet.svelte.js';
	import { closeListedSheets, sheetOver } from '#lib/sheets/sheetList.svelte.js';
	import { createTypingInPlay } from '#lib/roll/typingInPlay.svelte.js';
	import { closePeek } from '#lib/peek/assetPeek.svelte.js';
	import PublicRecord from '#lib/components/PublicRecord.svelte';
	import TableTitleBar from '#lib/components/table/TableTitleBar.svelte';
	import PlayerRow from '#lib/components/table/PlayerRow.svelte';
	import ShellColumn from '#lib/components/table/ShellColumn.svelte';
	import PaneName from '#lib/components/table/PaneName.svelte';
	import PaneTabs from '#lib/components/table/PaneTabs.svelte';
	import RecordTabs from '#lib/components/table/RecordTabs.svelte';
	import TonesSheet from '#lib/components/table/TonesSheet.svelte';
	import { paneMarksFor, type PaneMarkState } from '#lib/components/table/panes.js';
	import { createTablePanes } from '#lib/table/tablePanes.svelte.js';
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
	import { createWaiting } from '#lib/table/waiting.svelte.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { tableTitle } from '#lib/table/tableTitle.js';
	import { createPrologueTable } from '#lib/prologue/table.svelte.js';
	import { createLatestWins } from '#lib/record/projectedRankings.js';
	import { provideSheetHost } from '#lib/sheets/sheetHost.js';
	import { createTableMotion, provideTableMotion } from '#lib/motion/tableMotion.js';
	import { ownMove } from '#lib/motion/ownMove.js';
	import { copyDim } from '#lib/motion/copyDim.js';
	import { provideLandRead, provideReadAhead } from '#lib/sync/handOffContext.js';
	import { draftToDraw } from '#lib/plans/turnDraft.js';
	import { createSeenDots } from '#lib/table/seenDots.svelte.js';
	import { chipDots } from '#lib/assets/assetNews.js';
	import { closedRolls } from '#lib/sync/pageCache.js';
	import { AssetNewsState, ASSET_NEWS_EVENTS } from '#lib/assets/assetNewsState.svelte.js';
	import { provideSecretCounts } from '#lib/assets/secretCountsContext.js';
	import { provideAssetPeek, provideAssetPeekLayer } from '#lib/peek/assetPeek.svelte.js';
	import PeekLayer from '#lib/components/peek/PeekLayer.svelte';
	import { provideSuccession } from '#lib/assets/successionContext.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { createRecordJumps } from '#lib/record/recordJumps.svelte.js';
	import { atRiskForPhase, typingIndicatorLabel, typingNames } from '#lib/table/tableHeader.js';
	import { scenePeerAssets } from '#lib/chat/chatMentions.js';

	const gameID = $derived(page.params.id as string);

	// Whether a change is being made under the player's eye, so it may move: the chips' clock,
	// the step heading and the title bar ask it (#lib/motion/watchGate).
	const motion = createTableMotion();
	provideTableMotion(motion.gate);

	// ── Core state ────────────────────────────────────────────────────────────
	// The table's data, one reactive object (#lib/table/tableData), and what the socket sets that no
	// saved copy keeps.
	const table = createTableData();
	const live = createTableLive();
	const projectedGuard = createLatestWins();
	// The Prologue's round and live events for this table. The round store is the one home of the
	// open round: the table's state, the sheets, a claim's reply and each prologue.turn_advanced
	// event all hand it in (it keeps the newest by claims_made), and the title bar ("Prologue ·
	// Round 2"), the retinue's marginalia cap and PrologueView only read it. It lives here, not
	// in PrologueView, because the title bar is outside the view and must have the round from the
	// first paint. The channel carries the other prologue.* events from the socket to the view.
	const prologue = createPrologueTable();
	// Derived helpers
	// One consumer, deliberately: the lobby, where the facilitator is the only
	// player who can start the prologue. The flag reaches no other view — it
	// gates nothing else a player can see, and the app names the facilitator in
	// prose where it matters (the lobby verdict, the ending vote's tie-break)
	// rather than tagging their seat (owner, 2026-08-16).
	const isFacilitator = $derived(
		table.currentPlayerID != null && table.players.some((p) => p.id === table.currentPlayerID && p.is_facilitator),
	);

	// Typed text is saved on this device per seat (lib/savedText). Every field below names its
	// own step; this says whose seat it is.
	const textOwner = $derived(
		table.currentPlayerID == null ? null : { gameID: Number(gameID), playerID: table.currentPlayerID },
	);
	provideSavedTextOwner(() => textOwner);

	// ── Public record + unified chat feed ─────────────────────────────────────
	// The chat feed's state (#lib/chat/chatFeedState). Passed whole to ChatPanel and into link.ctx.
	const chatFeed = createChatFeed(() => gameID);
	// Which rolls' results the chat may say, and the sheet's opening state (#lib/roll/rollsSeen).
	const rollsSeen = createRollsSeen(() => gameID);
	// A writer speaking as a peer that is in the active scene is named by the peer.
	const scenePeersNamed = $derived(scenePeerAssets(table.activeScene, table.activeScenePeers, table.assets));
	const typingLabel = $derived(
		typingIndicatorLabel(
			// The server tells every seat, yours included: the line names only the others.
			typingNames(
				live.typingWho.filter((w) => w.playerID !== table.currentPlayerID),
				(id) => scenePeersNamed.find((a) => a.id === id)?.name ?? null,
			),
		),
	);

	// Each is drawn only on the turn it was made on: a phone that slept through a turn change
	// still holds it (#lib/plans/turnDraft).
	const shownSceneDraft = $derived(draftToDraw(live.sceneSetupDraft, table.game, table.recordRows));
	const shownPlanDraft = $derived(draftToDraw(live.preparePlanDraft, table.game, table.recordRows));

	// ── Retinue sheet ─────────────────────────────────────────────────────────
	let retinueOpenForPlayer = $state<number | null>(null);

	// ── The blue dot on changed assets (#lib/assets/assetNews) ───────────────────────
	// The viewer's unseen asset changes, read from the server on every
	// (re)connect, on return to the window, and shortly after any event that
	// changes an asset. They light a retinue's chip (here), and its shut cards'
	// marks and the open card's lines (RetinueView), never a picker's card.
	const assetNews = new AssetNewsState(
		() => gameID,
		() => table.game?.phase,
	);
	const newByPlayer = $derived(chipDots(assetNews.visible, table.assets, assetNews.retinueSeen));
	// An open retinue clears its chip, and keeps it clear as changes land while
	// it is open (the sheet is over the chip, and its cards show them).
	$effect(() => {
		const owner = retinueOpenForPlayer;
		if (owner == null) return;
		void assetNews.visible;
		const held = table.assets;
		// It writes the chip markers it reads, so only the news, the board and the
		// open sheet re-run it.
		untrack(() => assetNews.markRetinue(owner, held));
	});
	// The Tones sheet and the player's writes from it (#lib/tones/toneSheet).
	const toneSheet = createToneSheet({
		gameID: () => gameID,
		topics: () => table.toneTopics,
		setTopics: (next) => (table.toneTopics = next),
		noteWritten: (topicID, rev) => dots.noteOwnToneWrite(topicID, rev),
	});

	// ── Lobby push soft-ask ──────────────────────────────────────────────────
	// Whether this device is on waits for the server's own answer, not one from an earlier screen
	// (lib/notifications/pushDevices.ts).
	pushDevices.screenOpened();
	const blockingPlayerID = $derived.by(() => {
		if (!table.game) return null;
		if (table.game.phase === 'main_event') return table.game.focus_player_id;
		return null;
	});

	// True while PrologueView draws a copy of another player's screen: the step heading fades with it.
	let prologueCopy = $state(false);
	// The open round while the Prologue's claims are open, for the retinue: its "+" on a card asset keeps
	// room for the takes still possible (prologue/marginaliaCap.ts). It is the round store's `titleRound`, the one
	// round the title bar reads too, so the title and the cap can never disagree. Null outside the choosing:
	// before the table is read, at round 0 and once the ranking step has begun.
	const prologueChoosingRound = $derived(
		table.game?.phase === 'prologue' && !table.game.prologue_ranking_step && prologue.rounds.titleRound >= 1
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
	// Who the game is waiting on, and what follows from it (#lib/table/waiting). Made here, so its
	// effects keep their place among the page's.
	const waiting = createWaiting({
		game: () => table.game,
		players: () => table.players,
		viewerID: () => table.currentPlayerID,
		activity: () => table.playerActivity,
		setActivity: (next) => (table.playerActivity = next),
	});
	const tonesLocked = $derived(
		table.game != null &&
			(table.game.phase === 'main_event' || table.game.phase === 'shake_up' || table.game.phase === 'ended'),
	);
	// Topics the table has actually taken a position on — the lobby's "N set"
	// chip. 'default' is the untouched state, so it doesn't count.
	const tonesSetCount = $derived(table.toneTopics.filter((t) => t.status !== 'default').length);
	// ── Panes ─────────────────────────────────────────────────────────────────
	// Which pane and record tab are on screen, and the columns (#lib/table/tablePanes).
	const panes = createTablePanes();
	// The columns, for sheets to cover (lib/sheets/sheetHost).
	provideSheetHost(() => panes.sheetHost);

	// ── Marks on the tabs and column names ────────────────────────────────────
	// Two marks with one meaning each, both on the label's corner. The red badge
	// on Play means it is YOUR move (the clocks on the player row already say whose
	// move it is for everyone else); the blue dot means something new since you
	// last had that pane on screen. Neither carries a count.
	const hasUnreadChat = $derived(countUnread(chatFeed.posts, chatFeed.lastReadPostID, table.currentPlayerID) > 0);
	// An unread message that pings me turns the Chat dot red (hasUnreadMention).
	const hasUnreadChatMention = $derived(
		hasUnreadMention(chatFeed.posts, chatFeed.lastReadPostID, table.currentPlayerID),
	);
	// A message of yours that stopped trying, or was refused: only acting on it clears it (Marks).
	const outbox = useChatOutbox(() =>
		table.game && table.currentPlayerID != null ? { gameID: table.game.id, playerID: table.currentPlayerID } : null,
	);
	const hasUnsentChat = $derived(outbox.messages.some((m) => m.state !== 'waiting'));

	// ── The roll's sheet ──────────────────────────────────────────────────────
	// Which roll's dice the player is owed, shown over Play, which is covered until they have fallen
	// (#lib/roll/rollSheet; DECISIONS "The roll's sheet").
	const typing = createTypingInPlay(() => panes.playColumn);
	const rollSheet = createRollSheet({
		seen: rollsSeen,
		viewerID: () => table.currentPlayerID,
		closed: closedRolls,
		planType: (planID) => table.plans.find((p) => p.id === planID)?.plan_type,
		watching: () => motion.gate.watching(),
		playShown: () => panes.shown.play,
		sheetOverPlay: () => sheetOver(panes.playColumn),
		typingOnPlay: () => typing.typing || typing.now(),
		fetchRoll: getRoll,
		closeOtherSheets: () => {
			closeListedSheets();
			closePeek();
		},
		holdClocks: waiting.holdClocks,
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
		if (table.game && table.game.phase !== 'main_event' && rollSheet.state) untrack(() => rollSheet.drop());
	});

	// The dots for Laws, Rumors, the podium and the Tones row, and the re-read on the way back
	// (#lib/table/seenDots). Made here, so its effects keep their place among the page's.
	const dots = createSeenDots({
		gameID: () => gameID,
		game: () => table.game,
		viewerID: () => table.currentPlayerID,
		laws: () => table.laws,
		treaties: () => table.treaties,
		rumors: () => table.rumors,
		truths: () => table.truths,
		toneTopics: () => table.toneTopics,
		setToneTopics: (next) => (table.toneTopics = next),
		tonesOpen: () => toneSheet.open,
		recordShown: () => panes.shown.record,
		recordTab: () => panes.recordTab,
		chatShown: () => panes.shown.chat,
		chatFeed,
		hasUnreadChat: () => hasUnreadChat,
	});
	const paneMarks = $derived<PaneMarkState>(
		paneMarksFor({
			lawsNew: dots.lawsNew,
			rumorsNew: dots.rumorsNew,
			yourMove: waiting.yourMove,
			unreadChat: hasUnreadChat,
			unreadMention: hasUnreadChatMention,
			unsent: hasUnsentChat,
		}),
	);

	// The Rankings sheet, opened by the podium or by the Prologue's "Rankings ›" row. Either way it asks
	// for a fresh board as it opens, so one that missed an event (a dropped socket) is current by the
	// time anyone reads it. In the Prologue the board is the view's own, re-read by its reconciling
	// loader (so a read that loses a race to a newer claim cannot roll it back); the projected board
	// is the Main Event's and the Prologue's sheet never draws it.
	let rankingsOpen = $state(false);
	function openRankingsSheet() {
		if (table.game?.phase === 'prologue') prologue.board.refresh();
		else refreshProjectedRankings(link.ctx);
	}
	// Drop the saved text of steps the table has left (and anything long abandoned). Only for
	// the table actually loaded: moving between tables keeps this page, and for a moment the
	// old table's row would be read against the new one's saved text.
	$effect(() => {
		if (!table.game || !textOwner || table.game.id !== textOwner.gameID) return;
		const progress: TableProgress = {
			owner: textOwner,
			phase: table.game.phase,
			currentRow: table.game.current_row,
			plans: table.plans,
		};
		untrack(() => pruneSaved(progress));
	});
	// Player name map passed to MainEventView for attribution.
	const playerNameMap = $derived(new Map(table.players.map((p) => [p.id, p.display_name])));

	// Publish the per-viewer "known secret" lookup to the asset-card seams
	// (CardPicker, scene + dice panels) via context, so they don't each thread
	// the visible-secrets array. The asset's public secret_count minus this is
	// the hidden ("struck eye") remainder. Backed by the live `secrets` state.
	provideSecretCounts(() => table.secrets);

	// What a peek opens (an asset's name, or the "Laws, rumors and tones" link): everything below
	// this page reads from here, and the page draws the card for those that are not in a sheet.
	provideAssetPeek({
		assets: () => table.assets,
		players: () => table.players,
		plans: () => table.plans,
		secrets: () => table.secrets,
		laws: () => table.laws,
		treaties: () => table.treaties,
		rumors: () => table.rumors,
		truths: () => table.truths,
		toneTopics: () => table.toneTopics,
		tonesLocked: () => tonesLocked,
	});
	const peekLayer = provideAssetPeekLayer();

	// Publish the line-of-succession crown lookup to the same asset-card + retinue
	// surfaces (ADR-007, Phase D). Crown role is a whole-game computation over all
	// live title marginalia, so the surfaces can't derive it from their own props.
	provideSuccession(
		() => table.assets,
		() => table.game?.throne_established ?? false,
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
	const atRiskByPlayer = $derived(atRiskForPhase(table.game?.phase, table.assets));

	// Public Record → Chat, and the play area's way into the chat (#lib/record/recordJumps).
	const jumps = createRecordJumps({
		feed: chatFeed,
		phone: () => panes.mode === 'phone',
		showChat: () => panes.show('chat'),
	});

	// Filled by the Main Event's view with what a row state needs read before it is drawn (the wars of a
	// war's hold), for the hand-off's gate and for the page's own resync.
	const readAhead = provideReadAhead();
	// The socket's side of the data (./wsContext.svelte).
	const link = createTableLink({
		gameID: () => gameID,
		table,
		live,
		chatFeed,
		prologue,
		projectedGuard,
		rollSheet,
		toneSheet,
		readAhead,
		applied: (msg) => {
			if (ASSET_NEWS_EVENTS.has(msg.type)) assetNews.scheduleRefresh();
		},
	});
	provideLandRead(link.handOff.read, link.handOff.idle);

	// The loads, the socket and what only they set (./tableLoad.svelte).
	const load = createTableLoad({
		gameID: () => gameID,
		table,
		link,
		chatFeed,
		prologue,
		projectedGuard,
		rollSheet,
		rollsSeen,
		motion: motion.gate,
		assetNews,
		muteMarks: waiting.muteMarks,
		dots,
		// Each is awaited, so the page is still loading until it is left.
		signIn: () => leaveWithin(goto(resolve(`/?next=/table/${gameID}`))),
		noSeat: () => leaveWithin(goto(resolve('/profile'))),
	});

	// The table's one title ("Row 6 · Seek Answers", "Row 6 · Scene"). The row's
	// step and its plan come from the row state, which the server decides once,
	// so this and the profile page's row for this table cannot disagree.
	const titleRow = $derived(table.rowState?.title_step ? table.rowState : load.firstRowState);
	const title = $derived(
		table.game
			? tableTitle({
					phase: table.game.phase,
					current_row: table.game.current_row,
					title_step: titleRow?.title_step,
					plan_type: titleRow?.title_plan_type ?? null,
					outer_plan_type: titleRow?.title_outer_plan_type,
					prologue_round: prologue.rounds.titleRound,
					prologue_ranking_step: table.game.prologue_ranking_step,
					shake_up_category: table.game.shake_up_category,
				})
			: '',
	);

	onMount(() => load.listenForUse());

	// What someone typing on Play is read from (#lib/roll/typingInPlay).
	onMount(() => typing.listen());

	// The window hidden, for chat's divider (#lib/table/seenDots).
	onMount(() => dots.listenHidden());

	onMount(() => void load.start());

	// The endgame-mode interrupt modal used to live here — a facilitator-only
	// scrim triggered by the `uneasy:endgame_choice_required` window event, with
	// a Cancel button that dropped the table into limbo. Retired with the row
	// 7 → 8 table vote (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §7): the mode is
	// settled by everyone, one row before it can matter, in
	// EndgameVotePanel.svelte. The 409 that drove it is now an ordinary error.

	onDestroy(() => {
		dots.destroy();
		load.disconnect();
		stopReadRetries(link.ctx);
		stopCatchUp(chatFeed);
		load.stopUse();
		link.handOff.destroy();
		clearConnection();
		link.typingTimeouts.forEach(clearTimeout);
		assetNews.destroy();
		rollsSeen.destroy();
		rollSheet.destroy();
		motion.destroy();
	});

	// A move failed in a way that leaves this page perhaps behind (#lib/api/tableBehind), and nothing may be
	// coming to say what is true: load the table.
	useWindowEvents(['table_behind'], () => link.resync());
</script>

<div class="table-page" data-layout={panes.mode}>
	<TableTitleBar
		{title}
		gameId={gameID}
		route={page.url.pathname}
		phase={table.game?.phase}
		game={table.game}
		players={table.players}
		rankings={table.rankings}
		projected={table.projectedRankings}
		currentPlayerID={table.currentPlayerID}
		onRankingsOpen={openRankingsSheet}
		bind:rankingsOpen
		prologueBoard={table.game?.phase === 'prologue' ? prologue.board : null}
		rankingsNew={dots.rankingsNew}
		latestRankingUpdate={dots.latestUpdate}
		onRankingsSeen={dots.reportRankingsSeen}
	/>

	<PlayerRow
		players={table.players}
		currentPlayerID={table.currentPlayerID}
		waitingPlayerIDs={waiting.shown}
		mutedPlayerIDs={waiting.mutedPlayerIDs}
		{atRiskByPlayer}
		{newByPlayer}
		settled={load.tableSettled}
		onSelect={(playerID) => (retinueOpenForPlayer = playerID)}
	/>

	{#if load.loadError}
		<ErrorText message={load.loadError} extra="error" />
	{/if}

	<!--
		The three panes, left to right: Public Record, Play, Chat. Wide windows show
		them as columns and narrow ones swap them with tabs, but all three stay
		mounted either way (a pane that isn't showing is only hidden), so the chat
		keeps its place in the feed while you are on Play. `data-layout` is how the
		stylesheet below knows which; it comes from lib/table/tableLayout, the one place
		the breakpoints are read.
	-->
	<div class="panes" data-layout={panes.mode}>
		<!-- Public Record ───────────────────────────────────────────────────────
		     Events, Laws or Rumors, chosen by the chips at its foot. Shown in
		     every phase: in the Prologue Events is the thirteen blank rows while
		     Laws and Rumors fill up, and the lobby gets no special treatment. -->
		<ShellColumn
			pane="record"
			label="Public Record"
			shown={panes.shown.record}
			bind:el={panes.recordColumn}
			head={panes.nameColumns ? recordHead : undefined}
			foot={recordFoot}
		>
			{#if !load.loading && table.game}
				{#if panes.recordTab === 'events'}
					<PublicRecord
						rows={table.recordRows}
						currentRow={table.game.current_row}
						phase={table.game.phase}
						shakeUpCategory={table.game.shake_up_category}
						prologueRound={prologueChoosingRound}
						prologueClosing={!!table.game.prologue_ranking_step}
						playerNames={playerNameMap}
						players={table.players}
						onPlanJump={jumps.toPlan}
						onSceneJump={jumps.toScene}
						onArrivalJump={jumps.toArrival}
						onRoundJump={jumps.toRound}
						onActJump={jumps.toAct}
						waiting={jumps.record.waiting}
					/>
				{:else}
					<div class="record-list">
						<LawsRumors
							kind={panes.recordTab}
							laws={table.laws}
							treaties={table.treaties}
							rumors={table.rumors}
							truths={table.truths}
							plans={table.plans}
							players={table.players}
							playerNames={playerNameMap}
							assets={table.assets}
							seenLaws={dots.lawsSeenRev}
							seenRumors={dots.rumorsSeenRev}
							editable={table.recordEditable}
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
			shown={panes.shown.play}
			bind:el={panes.playColumn}
			head={panes.nameColumns ? playHead : undefined}
			foot={playFoot}
		>
			<!-- play-steps: a button that makes or declines a move is centred (shared/actionButton.css). -->
			<div
				class={['phase-column play-steps', { covered: rollSheet.covered }]}
				inert={rollSheet.covered}
				{@attach fromAction(copyPresence, () => (now) => {
					copy = now;
				})}
				{@attach fromAction(copyDim, () => () => ownMove.active() && motion.gate.watching())}
			>
				<!-- The first line of the play area: for a viewer looking at a copy on a device that won't get
				     a push, one row to fix it. Outside every copy, so it is never faded (WatcherPingRow). -->
				{#if pingRowVisible({ copy, yourMove: waiting.heading?.yours ?? false, pushState: push.current })}
					<WatcherPingRow inset={table.game?.phase === 'main_event' ? 'main_event' : 'phase'} />
				{/if}
				{#if !load.loading && table.game}
					<!-- The main event draws the open step's heading itself, at the top of
					     the step. The other phases haven't moved onto steps yet, so until
					     each does the page states the same ask above it. -->
					{#if table.game.phase !== 'main_event' && waiting.heading}
						<!-- The heading is part of a phase's copy and fades only while that view is drawing one
						     (`prologueCopy`, `shakeUpCopy`: each view publishes it). `waiting.heading.watching` is
						     also true for a Prologue player who is done but can still undo it, while their own
						     claim is still landing (the modal is open or its reply is being applied), and for a
						     Shake-Up reactor who has picked; all of those keep their own screen and so their own
						     gold heading. -->
						<div class="phase-heading">
							<div
								data-watching={(table.game.phase === 'shake_up' && shakeUpCopy) ||
									(table.game.phase === 'prologue' && prologueCopy)}
							>
								<StepHeading heading={waiting.heading} />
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
						const where = `table phase view (${table.game?.phase ?? 'no game'})`;
						logBoundaryError(where, error);
						reportRenderCrash(where, error, table.game?.id);
					}}
				>
					{#if load.loading}
						<div class="center-message" data-page-loading={load.loadError ? undefined : ''}>Loading…</div>

						<!-- ── Lobby ──────────────────────────────────────────────────────────── -->
					{:else if table.game?.phase === 'lobby'}
						<LobbyView
							{gameID}
							game={table.game}
							players={table.players}
							members={table.members}
							currentPlayerID={table.currentPlayerID}
							waitingPlayerIDs={waiting.playerIDs}
							{isFacilitator}
							vapidPublicKey={load.vapidPublicKey}
							bind:accountOn={load.accountNotificationsOn}
							{tonesSetCount}
							onOpenTones={toneSheet.show}
							onOpenHelp={() => openHelp()}
						/>

						<!-- ── Prologue ───────────────────────────────────────────────────────── -->
					{:else if table.game?.phase === 'prologue'}
						<PrologueView
							{gameID}
							game={table.game}
							bind:players={table.players}
							bind:rankings={table.rankings}
							bind:assets={table.assets}
							currentPlayerID={table.currentPlayerID}
							bind:waitingOn={waiting.on}
							bind:watchingCopy={prologueCopy}
							laws={table.laws}
							rumors={table.rumors}
							{tonesSetCount}
							onResync={() => link.resync()}
							{prologue}
							onOpenTones={toneSheet.show}
							onOpenRankings={() => (rankingsOpen = true)}
							onOpenRetinue={(playerID) => (retinueOpenForPlayer = playerID ?? table.currentPlayerID)}
							onOpenLaws={() => panes.showRecordTab('laws')}
							onOpenRumors={() => panes.showRecordTab('rumors')}
						/>

						<!-- ── Main Event ─────────────────────────────────────────────────────── -->
					{:else if table.game?.phase === 'main_event'}
						<MainEventView
							game={table.game}
							players={table.players}
							rankings={table.rankings}
							assets={table.assets}
							currentPlayerID={table.currentPlayerID}
							bind:recordRows={table.recordRows}
							rowState={table.rowState}
							bind:activeRoll={table.activeRoll}
							bind:activeRollDice={table.activeRollDice}
							bind:activeRollVotes={table.activeRollVotes}
							bind:activeRollParticipants={table.activeRollParticipants}
							bind:bankedDice={
								() => table.bankedDice,
								(v) => {
									// The dice panel's own write after a spend: a read sent before it must not bring the die back.
									tableReads(link.ctx).bankedDice.wrote(table.bankedDice, v);
									table.bankedDice = v;
								}
							}
							plans={table.plans}
							planTokens={table.planTokens}
							onPlansChanged={link.refreshPlans}
							onRollCast={(roll) => castRollAnswer(link.ctx, roll)}
							activeScene={table.activeScene}
							activeScenePeers={table.activeScenePeers}
							sceneSetupDraft={shownSceneDraft}
							preparePlanDraft={shownPlanDraft}
							newSteps={link.newSteps}
							onSceneRefresh={link.refreshActiveScene}
							onOpenChat={jumps.openChat}
							bind:waitingOn={waiting.on}
						/>

						<!-- ── Shake-Up ───────────────────────────────────────────────────────── -->
					{:else if table.game?.phase === 'shake_up'}
						<ShakeUpView
							{gameID}
							game={table.game}
							players={table.players}
							assets={table.assets}
							rankings={table.rankings}
							currentPlayerID={table.currentPlayerID}
							bind:activeRoll={table.activeRoll}
							bind:activeRollDice={table.activeRollDice}
							bind:activeRollParticipants={table.activeRollParticipants}
							bind:waitingOn={waiting.on}
							bind:watchingCopy={shakeUpCopy}
						/>

						<!-- ── Ended ──────────────────────────────────────────────────────────── -->
					{:else if table.game?.phase === 'ended'}
						<EndedView
							rankings={table.rankings}
							players={table.players}
							assets={table.assets}
							laws={table.laws}
							rumors={table.rumors}
							currentPlayerID={table.currentPlayerID}
							onOpenRetinue={(playerID) => (retinueOpenForPlayer = playerID)}
							onOpenLaws={() => panes.showRecordTab('laws')}
							onOpenRumors={() => panes.showRecordTab('rumors')}
						/>
					{:else if table.game}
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
		<ShellColumn pane="chat" label="Chat" shown={panes.shown.chat} bind:el={panes.chatColumn} foot={chatFoot}>
			{#if !load.loading && table.currentPlayerID != null && table.game}
				<ChatPanel
					{gameID}
					feed={chatFeed}
					chatWindow={chatWindowOf(table.game.phase, table.game.current_row)}
					players={table.players}
					currentPlayerID={table.currentPlayerID}
					{typingLabel}
					activeScene={table.activeScene}
					activeScenePeers={table.activeScenePeers}
					assets={table.assets}
					plans={table.plans}
					{rollsSeen}
					openRoll={rollSheet.open}
					holdAfter={rollSheet.chatAfter}
					onReleaseHold={rollSheet.releaseChat}
					jumpRequest={jumps.request}
					composeRequest={jumps.composeRequest}
					visible={panes.shown.chat}
					showName={panes.mode !== 'phone'}
					{tonesSetCount}
					tonesNew={dots.tonesNew}
					onOpenTones={toneSheet.show}
				/>
			{/if}

			<TonesSheet
				open={toneSheet.open}
				onClose={toneSheet.close}
				topics={table.toneTopics}
				locked={tonesLocked}
				error={toneSheet.error}
				onCycle={toneSheet.cycle}
				blocked={toneSheet.blocked}
				onAdd={toneSheet.add}
			/>
		</ShellColumn>
	</div>

	<PeekLayer layer={peekLayer} />

	<RollSheet
		sheet={rollSheet}
		gameID={table.game?.id}
		plans={table.plans}
		players={table.players}
		assets={table.assets}
		rankings={table.rankings}
		viewerID={table.currentPlayerID}
		step={waiting.heading
			? {
					label: waiting.heading.label,
					yours: waiting.heading.yours,
					planID: table.rowState?.plan_id ?? null,
					spendingIn:
						table.game?.phase === 'shake_up' && table.game.shake_up_step === 2 ? table.game.shake_up_category : null,
				}
			: null}
		onGo={() => panes.show('play')}
	/>

	<RetinueSheet open={retinueOpenForPlayer !== null} onClose={() => (retinueOpenForPlayer = null)}>
		{#if retinueOpenForPlayer !== null}
			<RetinueView
				playerId={retinueOpenForPlayer}
				players={table.players}
				members={table.members}
				playerActivity={table.playerActivity}
				assets={table.assets}
				secrets={table.secrets}
				rankings={table.rankings}
				viewerPlayerId={table.currentPlayerID}
				focusPlayerId={blockingPlayerID}
				isWaitedOn={waiting.shown.has(retinueOpenForPlayer)}
				rowState={table.rowState}
				assetNews={assetNews.visible}
				onCardSeen={(assetID) => assetNews.markCard(assetID)}
				prologueRound={prologueChoosingRound}
				phase={table.game?.phase ?? null}
				revisableUntil={table.secretRevisableUntil}
				onSecretsChanged={() => refetchSecrets(link.ctx)}
				onMarginaliaAdded={(assetID, marginalia) => applyMarginaliaAdded(link.ctx, assetID, marginalia)}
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
	{#if panes.shown.record}
		<!-- Pinned over the chips, so it shows wherever the list is scrolled to. -->
		{#if panes.recordTab === 'events' && jumps.record.error}
			<ErrorText message={jumps.record.error} extra="error" />
		{/if}
		<RecordTabs
			current={panes.recordTab}
			lawsNew={dots.lawsNew}
			rumorsNew={dots.rumorsNew}
			onSelect={(tab) => (panes.recordTab = tab)}
		/>
		{#if panes.tabs.length > 0}
			<PaneTabs panes={panes.tabs} current={panes.currentTab} marks={paneMarks} onSelect={panes.select} />
		{/if}
	{/if}
{/snippet}

{#snippet playFoot()}
	{#if panes.shown.play && panes.tabs.length > 0}
		<PaneTabs panes={panes.tabs} current={panes.currentTab} marks={paneMarks} onSelect={panes.select} />
	{/if}
{/snippet}

<!-- Chat has a tab bar only on a phone: from two columns up it is docked. -->
{#snippet chatFoot()}
	{#if panes.shown.chat && panes.mode === 'phone'}
		<PaneTabs panes={panes.tabs} current={panes.currentTab} marks={paneMarks} onSelect={panes.select} />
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

	/* In two columns the loading title (app.html) sits across that line at some widths, so
	   the line goes clear while the title is up, on the same terms as the page's "Loading…". */
	:global(body:not(:has(.update-banner, .connection-notice)))
		.panes[data-layout='two']:has([data-page-loading])
		> :global(.shell-column[data-pane='chat'])::before {
		background: transparent;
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
