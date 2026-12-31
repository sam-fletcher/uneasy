<!-- MainEventView.svelte
  Main event phase: the play surface. It reads as the steps of whatever is
  happening, in order — finished steps as one line each, then the one open step
  under its heading (the current ask: "Your move" / "Waiting on otto").
  The heading is drawn wherever the open step lives: inside a plan's card or the
  roll step (PlanPanel and DiceRollPanel draw it), over a scene or a takeover
  (here). Owns its local UI state (refresh-asset selection).
  Chat lives in the page-level ChatPanel; this view owns no posts.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/modalShell.css';
	import '#lib/components/shared/statusText.css';
	import { fromAction } from 'svelte/attachments';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { useLandRead, useReadAhead } from '#lib/sync/handOffContext.js';
	import { loadPanel, loadedPanel } from '#lib/components/plans/registry.js';
	import { inSendOrder } from '#lib/sync/handOff.js';
	import { TABLE_RESYNCED, WAR_EVENTS } from '#lib/sync/ws.js';
	import { retryOnce } from '#lib/sync/retryOnce.js';
	import {
		activeWarPlans,
		dedupeWars,
		nameWarInTakeover,
		peaceVoteLabel,
		warGateActive,
		warGatePlans,
		warsDraw,
		choosesElsewhere,
	} from '#lib/war/warGate.js';
	// Both panels go through LazyPlanPanel rather than being imported directly:
	// they are two of the heaviest in the app and render only in narrow
	// situations (the simultaneous delay reveal, and a war's panel), yet a
	// static import here pulled them — and the shared plan code they drag
	// along — into the table route's eager bundle for every phase.
	import LazyPlanPanel from '#lib/components/plans/LazyPlanPanel.svelte';
	import WarBands from '#lib/components/plans/war/WarBands.svelte';
	import WarName from '#lib/components/plans/war/WarName.svelte';
	import type { PlanContext } from '#lib/components/plans/types.js';
	import { copyContext } from '#lib/plans/copyContext.js';
	import { sceneFormRow, sceneTurnKey } from '#lib/plans/turnDraft.js';
	import {
		activeDemandAgainst,
		demandWinnersFromPlan,
		heldRollDecisions,
		DEMAND_FORM_LABELS,
	} from '#lib/components/plans/shared.js';
	import { playerSlot } from '#lib/slotText.js';
	import { refreshAssets, listWars } from '#lib/api/index.js';
	import type {
		Game,
		Player,
		Asset,
		Ranking,
		RecordRow,
		DiceRoll,
		DiceRollDie,
		VoteView,
		RollParticipant,
		BankedDie,
		Plan,
		PlanToken,
		Scene,
		ScenePeerView,
		SceneSetupDraft,
		PreparePlanDraft,
		WarStateResponse,
		RowState,
	} from '#lib/api/index.js';
	import DiceRollPanel from '#lib/components/DiceRollPanel.svelte';
	import PlanPanel from '#lib/components/PlanPanel.svelte';
	import SceneSetupForm from '#lib/components/SceneSetupForm.svelte';
	import SceneDetailsPanel from '#lib/components/SceneDetailsPanel.svelte';
	import CardPicker from '#lib/components/plans/CardPicker.svelte';
	import MainCharacterChoicePanel from '#lib/components/MainCharacterChoicePanel.svelte';
	import LateArrivalStep from '#lib/components/LateArrivalStep.svelte';
	import FinishedStep from '#lib/components/plans/shared/FinishedStep.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import EndgameVotePanel from '#lib/components/EndgameVotePanel.svelte';
	import { mainEventWaitingOn, type WaitingOnState } from '#lib/table/waitingOn.js';
	import { rollCopyOf } from '#lib/roll/rollFooter.js';
	import { onDestroy, untrack } from 'svelte';
	import { stepHeading } from '#lib/table/stepHeading.js';
	import { copyGuard } from '#lib/plans/copyGuard.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { provideHeadingSlot } from '#lib/components/plans/shared/headingSlot.js';
	import { provideStepRise, riseIn } from '#lib/motion/stepRise.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	interface Props {
		game: Game;
		players: Player[];
		rankings: Ranking[];
		assets: Asset[];
		currentPlayerID: number | null;
		recordRows: RecordRow[];
		/** Authoritative row-state from the server. Null briefly during the
		 * first snapshot fetch; treated as a "still loading" state by the
		 * render chain below. See model/row_state.go for the type. */
		rowState: RowState | null;
		/** Active (unresolved) dice roll, or null if none. */
		activeRoll: DiceRoll | null;
		activeRollDice: DiceRollDie[];
		activeRollVotes: VoteView[];
		activeRollParticipants: RollParticipant[];
		bankedDice: BankedDie[];
		/** All plans for this game — owned and fetched by the parent; read-only here. */
		plans: Plan[];
		/** Plan tokens (one per plan_type/player), owned by the parent. Forwarded
		 *  to PlanPanel to render the prep-grid pips for every viewer. */
		planTokens: PlanToken[];
		/**
		 * Called after any plan mutation so the parent can re-fetch and push updated
		 * plans back down. The parent owns plan state; this component never writes it.
		 */
		onPlansChanged: () => void;
		/** Shows the chat, from a scene's "Reply in chat" or "Claim a character". */
		onOpenChat?: (claim: boolean) => void;
		/** The answer to a plan's cast, carrying the roll it opened: the parent puts it on screen, or
		 *  drops it when the socket has already brought that roll. */
		onRollCast: (roll: DiceRoll) => void;
		/**
		 * Active scene + present peers, owned and refreshed by the parent.
		 * Null between scenes; null while not in main_event.
		 */
		activeScene?: Scene | null;
		activeScenePeers?: ScenePeerView[];
		/**
		 * Ephemeral mirror of the focus player's in-flight scene-setup
		 * selections. Non-focus players render the setup form from this
		 * so they can see what's being filled in. Null until the focus
		 * player makes their first change (late joiners see a blank form).
		 */
		sceneSetupDraft?: SceneSetupDraft | null;
		/**
		 * Ephemeral mirror of the focus player's currently-highlighted plan
		 * card during the post-scene prep step. Forwarded to PlanPanel so
		 * non-focus viewers can see which card is being considered.
		 */
		preparePlanDraft?: PreparePlanDraft | null;
		/** Goes up each time one step has handed over to the next (lib/sync/handOff.ts). */
		newSteps?: number;
		/** Called after a scene mutation so the parent can re-fetch. */
		onSceneRefresh?: () => void;
		/** Bound by the parent; this view publishes its waiting-on derivation here. */
		waitingOn: WaitingOnState;
	}

	let {
		game,
		players,
		rankings,
		assets,
		currentPlayerID,
		recordRows = $bindable(),
		rowState,
		activeRoll = $bindable(),
		activeRollDice = $bindable(),
		activeRollVotes = $bindable(),
		activeRollParticipants = $bindable(),
		bankedDice = $bindable(),
		plans,
		planTokens,
		onPlansChanged,
		onRollCast,
		activeScene = null,
		activeScenePeers = [],
		sceneSetupDraft = null,
		preparePlanDraft = null,
		newSteps = 0,
		onSceneRefresh = () => {},
		onOpenChat = () => {},
		waitingOn = $bindable(),
	}: Props = $props();

	// A new step opens at its top, wherever the last one was scrolled to. The effect runs once the
	// new step is in the page and before it is painted.
	let scenePanel = $state<HTMLElement | null>(null);
	$effect(() => {
		void newSteps;
		untrack(() => {
			if (scenePanel) scenePanel.scrollTop = 0;
		});
	});

	// ── War cost-of-battle gate ───────────────────────────────────────────────
	// Track active wars game-wide (plus an ended war that still holds an open
	// surrender claim, which keeps the row gated) so the row header can warn when row advance
	// is blocked on unpaid battle costs or open surrender claims (the server
	// returns a 409/`advance_blocked` field; we surface the same up-front).
	// The last list that loaded: a read that fails lands nothing (below), so this is never emptied by one. The
	// band, its sheet and the war's panel in the play area are all drawn from it.
	let wars = $state<WarStateResponse[]>([]);
	const warReads = inSendOrder(useLandRead());
	// Every read of the list that fails lands nothing and is asked again once, a moment later (lib/sync/retryOnce),
	// counted from the last success or the last outside reason to read. A phone that wakes is when a read is
	// likeliest to fail, and the band was drawn from a list that was right a moment ago: a band emptied by a
	// failed read would also close its sheet. The same rule as the page's other lists ("a failed read assigns
	// nothing, never []"). The retry is owed until the newest read sent has succeeded, as in lib/sync/refresher
	// (latestOnly): an older read may still land its list, but its answer neither settles the debt nor adds
	// to it, since the newest read's outcome is the one that says whether the page has the war as it stands.
	const retry = retryOnce(() => void refreshWars(true), 3000);
	onDestroy(() => retry.destroy());
	let readsSent = 0;
	async function refreshWars(isRetry = false) {
		if (!isRetry) retry.fresh();
		const mine = ++readsSent;
		const landRead = warReads();
		const data = await listWars(game.id).catch(() => null);
		if (!data) {
			// Not landed: a place in the hand-off's send order would make an older read that answers after it
			// (the row's, held up) a stale answer and drop it.
			if (mine === readsSent) retry.failed();
			return;
		}
		if (mine === readsSent) retry.succeeded();
		const next = dedupeWars(data.wars);
		// The list drops a war that has ended with nothing left to take: its panel goes with it,
		// which may have to wait for the row state (lib/sync/handOff).
		const gone = wars.filter((w) => !next.some((n) => n.war_id === w.war_id));
		const holding = gone.find(
			(w) => w.war_id === rowState?.war_id || w.open_claims.some((c) => c.id === rowState?.claim_id),
		);
		landRead({
			war: true,
			endsWar: holding,
			dropsClaims: gone.flatMap((w) => w.open_claims.map((c) => c.id)),
			keepsPlace: choosesElsewhere(gone, next, currentPlayerID),
			apply: () => (wars = next),
		});
	}
	// A row state that opens a war's step comes with a move the list on the page was read before: the hand-off
	// gate holds the move's frame until this has read the wars (and the panel's chunk, which a first war panel
	// would otherwise fetch on screen, under "Loading…"), and puts them on the page in the same frame. A cost
	// or a claim is read for when its frame says a war changed, or the list doesn't draw it, and on every
	// resync (no `frame`), which may have missed any move; a delay vote, as it opens (a Liaise's needs only
	// its panel). A read that fails lets the gate go, and the step is drawn from the list as it is.
	let warsReadAhead = $state(0);
	useReadAhead((next, frame) => {
		const held = warGateActive(next);
		const opening =
			next.kind === 'await_delay_reveal' && !(rowState?.kind === next.kind && rowState.plan_id === next.plan_id);
		// The plan whose vote is opening is new to the page: it is in the frame.
		const voting = opening
			? (frame?.map((m) => m.payload.plan as Plan | undefined).find((p) => p?.id === next.plan_id) ??
				plans.find((p) => p.id === next.plan_id))
			: undefined;
		if (!held && !voting) return null;
		const type = voting?.plan_type ?? 'make_war';
		const needsWars = held
			? !frame || frame.some((m) => m.type.startsWith('war.')) || !warsDraw(next, wars)
			: type === 'make_war';
		const needsPanel = loadedPanel(type) === undefined;
		if (!needsWars && !needsPanel) return null;
		const landRead = warReads();
		const panel = needsPanel ? loadPanel(type).catch(() => null) : null;
		const read = needsWars ? listWars(game.id) : null;
		return Promise.all([read, panel]).then(
			([data]) => {
				if (!data) return null;
				const list = dedupeWars(data.wars);
				return (late?: boolean) =>
					landRead({
						apply: () => {
							wars = list;
							// A late one is older than the read a war's panel has sent since: only the page's list takes it.
							if (!late) warsReadAhead++;
						},
					});
			},
			() => null,
		);
	});
	function onWarEvent() {
		void refreshWars(); /* catches its own errors */
	}
	useWindowEvents(WAR_EVENTS, onWarEvent);
	// The page's resync too: a war's proposal, join or surrender made while the socket was away was never
	// broadcast to this phone, and nothing else here reads the wars again when the row has not moved. Through
	// the same read as the events, so it keeps to the hand-off's rules (`inSendOrder`, `endsWar`) next to the
	// page's own read-ahead on the same resync.
	useWindowEvents([TABLE_RESYNCED], () => {
		void refreshWars(); /* catches its own errors */
	});
	// Refresh when the row changes — outstanding-cost computation is per-row.
	// This effect also covers the initial mount, so there is no onMount fetch
	// beside it; having both meant every table load fetched /wars twice.
	//
	// Guarded on the row *value* rather than just re-running: `game` is
	// reassigned wholesale on every resync (see the table page's loadGameState),
	// so an unguarded effect refetches on every reconnect — including the one a
	// phone fires each time it wakes — even when the row never moved. So a reconnect
	// does not read the wars here: the war events do, and so does the page's resync
	// (TABLE_RESYNCED above), which is what finds a change made while the socket was away.
	let lastWarsRow = -1;
	$effect(() => {
		// Both reads stay outside the early returns so the effect's dependencies
		// don't change shape between runs.
		const phase = game.phase;
		const row = game.current_row;
		if (phase !== 'main_event') return;
		if (row === lastWarsRow) return;
		lastWarsRow = row;
		void refreshWars(); // catches its own errors
	});

	// Waiting-on derivation. The pure logic lives in #lib/table/waitingOn (unit-tested
	// there); this view just feeds it the reactive inputs and publishes the
	// result. The server's RowState is authoritative for who must act for
	// every kind, including scenes/post-scene and an open dice roll — there is
	// no client-side preparer/focus/roll-participant proxy here anymore.
	const waitingOnState = $derived.by<WaitingOnState>(() => {
		const state = mainEventWaitingOn({
			rowState,
			activeRoll,
			maxRefresh,
			plans,
			currentPlayerID,
		});
		// A peace vote is the same row state as a payment, so it carries the same
		// label; say what is actually being asked (lib/war/warGate.ts).
		const peace = peaceVoteLabel(rowState, wars);
		return peace ? { ...state, stepLabel: peace } : state;
	});
	$effect(() => {
		waitingOn = waitingOnState;
	});

	// The open step's heading: the current ask, in words. Drawn by whichever
	// surface holds the open step (see the template); null when nothing is asked.
	const heading = $derived(stepHeading(waitingOnState, currentPlayerID, players));

	// Local error string for non-chat actions (refresh, pass focus).
	// Chat errors live inside ChatPanel now.
	let error = $state('');

	// ── Focus-player action bar ───────────────────────────────────────────────

	const isFocusPlayer = $derived(currentPlayerID != null && game.focus_player_id === currentPlayerID);

	// Scene setup, as a copy: the viewer isn't among the waitees the heading's who-line
	// names (stepHeading.watching), so they see the focus player's form faded (app.css,
	// [data-watching]) and inert (copyGuard). Only while setting a scene: other states' headings stay as they are.
	const sceneCopy = $derived(rowState?.kind === 'scene_setting' && (heading ? heading.watching : !isFocusPlayer));
	// A turn scene's buttons (DECISIONS, "Who the scene waits on"). Null while something else holds
	// the row, such as a roll.
	const sceneTurn = $derived(
		rowState?.scene_turn && rowState.scene_id === activeScene?.id ? rowState.scene_turn : null,
	);
	// A scene in play, as a copy: the focus player's screen, faded and inert, for those who only
	// watch. A player with a character, or with one free to claim, keeps their own live screen
	// whoever the scene waits on.
	const playCopy = $derived(
		activeScene?.kind === 'turn' &&
			!isFocusPlayer &&
			(sceneTurn
				? currentPlayerID == null || (!sceneTurn.cast.includes(currentPlayerID) && !sceneTurn.character_free)
				: heading
					? heading.watching
					: true),
	);
	// The scene form's row, and the turn one form is mounted for (lib/plans/turnDraft.ts).
	const sceneRow = $derived(sceneFormRow(game));
	const sceneFormKey = $derived(sceneTurnKey(game, plans));
	// The player the setup form is drawn AS (copyContext's `currentPlayerID`): the focus player, who
	// alone sets the scene, on their own screen and on every copy of it. The form decides what the
	// real viewer alone may do (read the draft, emit one, submit) from `readOnly`.
	const sceneScreenPlayer = $derived(sceneCopy ? (heading?.copyOf ?? game.focus_player_id) : currentPlayerID);

	// A lost main character, as a copy: the first player who owes a replacement choice has their own
	// screen (their words, their peers, the button) and everyone else sees it grey and still, the
	// words naming them where they say whose something is. The panel is drawn as them (`heading.copyOf`, the first of the server's acting ids).
	const mcCopy = $derived(rowState?.kind === 'await_main_character_choice' && !!heading?.watching);

	// Refresh-assets sub-step: which leveraged assets the focus player has
	// selected. Keyed on focus_player_id (not currentPlayerID) so the
	// derived `maxRefresh` count is meaningful for every observer — the
	// picker itself is still gated behind `isFocusPlayer` below.
	let refreshable = $derived(
		assets.filter((a) => a.owner_id === game.focus_player_id && a.is_leveraged && !a.is_destroyed),
	);
	let selectedRefreshIDs = $state<number[]>([]);
	// Refresh cap: smaller of the current row number (per rules) and how many
	// leveraged assets the focus player actually has.
	let maxRefresh = $derived(Math.min(game.current_row, refreshable.length));
	// Button label: how many assets the click would refresh right now.
	// Refreshing none is a valid choice (the rules-mandated alternative to
	// preparing a plan) so this is never coerced up to maxRefresh.
	let refreshButtonCount = $derived(selectedRefreshIDs.length);

	// Reset selections when assets or step changes.
	$effect(() => {
		if (rowState?.kind !== 'post_scene_action') selectedRefreshIDs = [];
	});

	let actionBusy = $state(false);

	async function onRefreshAssets() {
		if (actionBusy) return;
		actionBusy = true;
		error = '';
		try {
			await refreshAssets(game.id, selectedRefreshIDs);
			selectedRefreshIDs = [];
			// Assets update via asset.refreshed; the server auto-passes the
			// focus marker (focus.changed) so no local state change is needed.
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not refresh assets.';
		} finally {
			actionBusy = false;
		}
	}

	// ── Plan state ────────────────────────────────────────────────────────────

	/** True when an in-flight roll hasn't resolved yet. */
	const rollActive = $derived(activeRoll != null && activeRoll.outcome == null);

	// ── Endgame-vote takeover ────────────────────────────────────────────────
	// Row 7 is over and its advance is paused while the whole table votes on
	// how the game ends (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md). Nothing else can
	// be in flight underneath it — the vote only opens once every other
	// row-advance block is clear — so it sits at the head of the chain and
	// hides the normal scene/plan surface for everyone.
	const endgameVoteActive = $derived(rowState?.kind === 'await_endgame_vote');

	// ── Replacement main-character takeover ──────────────────────────────────
	// A player lost their main character (taken/traded/destroyed). The whole
	// table pauses until every such player picks a replacement. This takeover
	// hides the normal scene/plan surface for everyone while it's open.
	const mcChoiceActive = $derived(rowState?.kind === 'await_main_character_choice');
	const mcActingIDs = $derived(rowState?.acting_player_ids ?? []);

	// ── Delay-reveal play area takeover ──────────────────────────────────────
	// While kind='await_delay_reveal', a single plan (Make War or
	// Clandestinely Liaise) is blocking the row until all participants
	// submit a hidden die. The play area shows the appropriate panel for
	// every player; inputs are gated per-panel by participant identity.
	const delayRevealPlan = $derived(
		rowState?.kind === 'await_delay_reveal' && rowState.plan_id != null
			? (plans.find((p) => p.id === rowState.plan_id) ?? null)
			: null,
	);
	const delayRevealActive = $derived(delayRevealPlan != null);

	// ── A delayed newcomer's arrival ─────────────────────────────────────────
	// Someone Make Introductions delayed is due on this row, which waits on their player before its
	// plans or its turn begin (handler/late_arrivals.go). Who they are comes with the row state.
	const lateArrival = $derived(rowState?.kind === 'await_late_arrival' ? (rowState.late_arrival ?? null) : null);
	/** The row they were delayed on: the introduction's. */
	const delayedOnRow = $derived(plans.find((p) => p.id === lateArrival?.origin_plan_id)?.row_number ?? null);

	// ── War-gate play area takeover ──────────────────────────────────────────
	// An unpaid cost of battle (or an unredeemed surrender claim) blocks the
	// row above plan resolution — rulebook step 1 — and falls on every row
	// AFTER the war's own, when the Make War plan has long since resolved and
	// the registry no longer renders it. Without this the player who owes the
	// payment was shown an empty play area and left to find the header chip.
	// The derivation is unit-tested in #lib/war/warGate.
	const warGate = $derived(warGateActive(rowState));
	const warGateWarPlans = $derived(warGatePlans(rowState, wars, plans));
	const warGateTakeover = $derived(warGate && warGateWarPlans.length > 0);
	const takeoverPlanIDs = $derived(warGateWarPlans.map((p) => p.id));

	// A war's cost of battle or claim, a delay reveal and a delayed newcomer are the page's own takeovers
	// outside any plan's card: the same copy, drawn as the same first waiting player (`takeoverCtx`, below).
	const takeoverCopy = $derived((delayRevealActive || warGateTakeover || lateArrival != null) && !!heading?.watching);
	const stepCopy = $derived(sceneCopy || mcCopy || takeoverCopy);

	// ── The next step's panel rising in ──────────────────────────────────────
	// Each panel below that takes another's place rises as it mounts (the `riseIn` action, and a plan's card
	// in its StepCell). Whether the step on screen is the viewer's is noted here as their move goes
	// out: a turn scene answers with its own copy rule, everything else with the heading's.
	const stepRise = provideStepRise(() => (activeScene?.kind === 'turn' ? playCopy : !!heading?.watching));

	// ── Who draws the heading ─────────────────────────────────────────────────
	// The heading belongs at the top of the open step. This view draws it at the
	// top of the play surface BY DEFAULT, so no state is ever left without one (a
	// plan that is pending, a scene that has not loaded, Make War's own panel, a
	// plan panel still loading). A surface that draws it at the top of its own open
	// step (a plan's card, the preparation step, an open roll) CLAIMS it while it
	// does, and the default steps aside (plans/shared/headingSlot.ts).
	//
	// The takeovers (endgame vote, replacement main character, a war's cost, a
	// delay reveal, a delayed newcomer) and the scene panels keep the heading at the top: PlanPanel
	// and the roll are handed none while one is up (`headingHere`), so a card
	// somewhere below them never takes it from them.
	//
	// The count is kept in a plain variable and copied into the $state. Svelte 5.58.1
	// made a teardown read state as it was before the batch that is destroying it, so
	// `headingClaims -= 1` in a release function worked from a stale number: when a
	// roll opened, the preparation step's release and the roll's claim land in one
	// batch, and the release wrote back the old count minus one, wiping the new claim
	// (two headings on screen) or, the other way round, leaking one (none).
	let claimCount = 0;
	let headingClaims = $state(0);
	provideHeadingSlot({
		claim: () => {
			// untrack: this runs inside the claimer's effect, and writing the count
			// there must not make the effect depend on it.
			untrack(() => {
				headingClaims = ++claimCount;
			});
			return () =>
				untrack(() => {
					headingClaims = --claimCount;
				});
		},
	});
	const headingHere = $derived(
		endgameVoteActive ||
			mcChoiceActive ||
			warGateTakeover ||
			delayRevealActive ||
			lateArrival != null ||
			(activeScene != null && activeScene.kind === 'turn') ||
			(rowState?.kind === 'scene_setting' && game.focus_player_id != null),
	);
	const planHeading = $derived(headingHere ? null : heading);

	// The roll, as a copy for a participant who is readied with no dice left: whose screen, and why,
	// is lib/roll/rollFooter.ts's `rollCopyOf`. (DECISIONS, Screen anatomy, "Done, but you can still change it".)
	const rollCopyOfID = $derived(
		rollCopyOf({
			roll: activeRoll,
			rowKind: rowState?.kind,
			heading: planHeading,
			participants: activeRollParticipants,
			viewerID: currentPlayerID,
			assets,
			bankedDice,
		}),
	);
	const rollCopy = $derived(rollCopyOfID != null);

	// The roll is one of the plan's steps, so while a plan is on screen its card
	// draws it, between the finished steps and the open one. A plan's card says so
	// through `rollClaimed`; with no card on screen it is drawn below.
	let rollClaimed = $state(false);
	// Open until it resolves; after that it is a finished line.
	const rollOpen = $derived(activeRoll != null && activeRoll.stage !== 'resolved');

	// Block the actor's own leverage if a Make Demands `control_leverage`
	// winner has authority over this roll's plan. Backend would 403 anyway;
	// hiding the button avoids confusing UI.
	const actorLeverageBlocked = $derived.by(() => {
		const planID = activeRoll?.plan_id;
		if (planID == null) return false;
		const targetPlan = plans.find((p) => p.id === planID);
		if (!targetPlan) return false;
		const demand = activeDemandAgainst(targetPlan, plans);
		if (!demand) return false;
		return demandWinnersFromPlan(demand).control_leverage != null;
	});

	// A Make Demands winner holding this roll owes a decision before it can resolve
	// (the server refuses their Ready until then). Said in words for the roll panel,
	// which swaps its Ready button for the reminder [RULINGS, Make Demands].
	// Worked out for the player the screen is drawn as: a copy of a Make Demands winner's screen shows their
	// reminder in place of Ready, as their own screen does, so it must be read for THEM, not the viewer. The
	// plans and demand winners are public, so there is nothing to leak.
	const heldDecisionsFor = (playerID: number | null): string[] => {
		const planID = activeRoll?.plan_id;
		if (planID == null || activeRoll?.outcome != null) return [];
		const targetPlan = plans.find((p) => p.id === planID);
		if (!targetPlan) return [];
		// Slot text: the roll panel draws the name in the player's colour (lib/slotText.ts).
		const preparer = playerSlot(targetPlan.preparer_id);
		return heldRollDecisions(targetPlan, plans, playerID).map((option) =>
			option === 'control_leverage'
				? `how many of ${preparer}’s assets go onto the roll`
				: 'keep or change who the plan is aimed at',
		);
	};
	const heldDecisions = $derived(heldDecisionsFor(rollCopyOfID ?? currentPlayerID));
	// The form each held decision is made in, by the sub-heading the form opens with.
	const heldForms = $derived.by(() => {
		const planID = activeRoll?.plan_id;
		const targetPlan = planID == null ? null : plans.find((p) => p.id === planID);
		if (!targetPlan || activeRoll?.outcome != null) return [];
		return heldRollDecisions(targetPlan, plans, rollCopyOfID ?? currentPlayerID).map(
			(option) => DEMAND_FORM_LABELS[option as keyof typeof DEMAND_FORM_LABELS],
		);
	});

	/**
	 * The make/mar outcome of a plan-linked roll, once resolved.
	 * Only set when the active roll is tied to a plan: no other roll drives
	 * the plan resolution flow.
	 */
	const rollOutcome = $derived(
		activeRoll?.plan_id != null && activeRoll.outcome != null ? (activeRoll.outcome as 'make' | 'mar') : null,
	);

	/** Called by PlanPanel when it creates a plan-linked dice roll, with the roll as the request's answer
	 *  announced it. The page decides what the answer is worth against the socket's own word on the
	 *  roll (`castRollAnswer`, in ws/rollReads.ts). */
	function onPlanRollCreated(roll: DiceRoll) {
		onRollCast(roll);
	}

	/**
	 * Called by PlanPanel when the focus player prepares a plan. The server
	 * auto-passes the focus marker after preparation succeeds; the resulting
	 * focus.changed event drives the UI transition. We only need to refresh
	 * the parent's plan list here.
	 */
	function onPlanPrepared() {
		onPlansChanged();
	}

	// ── Wars at the top of Play ───────────────────────────────────────────────
	// A war that is planned (its plan still 'pending' on a future row) or under way
	// (the plan resolved, the war row still 'active') gets a band at the top of
	// Play, and the band opens its panel as a sheet. The war has no panel among the
	// plan's own steps once it is placed. While it owes a cost or a claim this row,
	// the takeover above draws the panel in the play area instead.
	//
	// A plan still in its delay reveal has no row and so no band; the takeover
	// already shows its sides and the way in.
	const warPlans = $derived(activeWarPlans(plans, wars));
	// The wars a band already names, so the takeover only names the rest.
	const bandPlanIDs = $derived(new Set(warPlans.map((p) => p.id)));

	const warCtx = $derived<PlanContext>({
		gameID: game.id,
		currentRow: game.current_row,
		endingMode: game.ending_mode,
		plans,
		wars,
		warsReadAhead,
		assets,
		players,
		rankings,
		currentPlayerID,
		focusPlayerID: game.focus_player_id,
		isFocusPlayer,
		rollActive,
		rollOutcome,
		activeRoll,
		onRollCreated: onPlanRollCreated,
		onPlansChanged,
		onPlanPrepared,
		// Only resolve-mode panels (delay reveal, a war's panel) use this
		// context; prep-draft mirroring doesn't apply.
		readOnly: false,
		prepDraft: null,
		emitPrepDraft: () => {},
	});
	// The war bands and sheets keep the viewer's own context (`warCtx`). The two takeovers draw as the
	// first waiting player while the viewer isn't among those the game waits on (round 16: every
	// player sees one screen). What the viewer may not see (a delay ballot's faces before the
	// reveal) is read from the viewer's own payload inside the panels, never from the context's
	// `currentPlayerID`.
	const takeoverCopyOf = $derived(takeoverCopy ? (heading?.copyOf ?? null) : null);
	const takeoverCtx = $derived(copyContext(warCtx, takeoverCopyOf));
</script>

<!-- The roll, as a step. One definition, drawn in one of two places (see below). -->
{#snippet rollStep()}
	{#if activeRoll}
		<!-- A grey, inert copy while the viewer is done with nothing to add (rollCopyOfID); adds no box. -->
		<div data-watching={rollCopy} {@attach fromAction(copyGuard, () => rollCopy)}>
			<DiceRollPanel
				bind:roll={activeRoll}
				bind:dice={activeRollDice}
				bind:votes={activeRollVotes}
				bind:participants={activeRollParticipants}
				bind:bankedDice
				{assets}
				currentPlayerID={rollCopyOfID ?? currentPlayerID}
				copy={rollCopy}
				{players}
				{actorLeverageBlocked}
				{heldDecisions}
				{heldForms}
				heading={planHeading}
			/>
		</div>
	{/if}
{/snippet}

<div class="main-event-view">
	{#if error}
		<ErrorText message={error} extra="local-error" />
	{/if}

	<!-- Play surface — single column. PublicRecord lives at the page level
	     now (sibling to ChatPanel) so it can sit in its own grid column on
	     wide desktop layouts. -->
	<div class="play-surface">
		<div class="scene-panel" bind:this={scenePanel}>
			<!-- A band for each live war, above the open step's heading. -->
			<WarBands plans={warPlans} {wars} {players} ctx={warCtx} {takeoverPlanIDs} />

			<!-- Where a delayed newcomer comes from: the finished line above their step, outside the copy as
			     every finished line is, so it never fades. -->
			{#if lateArrival && delayedOnRow != null}
				<FinishedStep>
					{#snippet mark()}<AssetTypeIcon type="peer" />{/snippet}
					<PlayerName {players} id={lateArrival.player_id} /> introduced <AssetName name={lateArrival.name} />, delayed
					on row {delayedOnRow}
				</FinishedStep>
			{/if}

			<!-- The open step's heading, unless a card, the preparation step or an open roll
			     has claimed it (see `headingClaims`). -->
			{#if headingClaims === 0}
				<!-- Scene setup's heading is part of its copy: faded with it (sceneCopy). -->
				<div data-watching={stepCopy}><StepHeading {heading} /></div>
			{/if}

			<!-- ── Scene structure ────────────────────────────────────────────
				Two states:
				  1. Active turn-scene → SceneDetailsPanel (everyone; controls vary)
				  2. No scene, focus player, no pending plans → SceneSetupForm
				While a plan is resolving / pending, neither panel renders —
				PlanPanel takes over. This includes a plan-scene (kind='plan'):
				it has no location/time/End-Scene button to show here — only
				the persona picker and chat container react to it (ChatPanel).
				The open step's heading (above) carries the "who/what we're
				waiting on" copy.
			-->
			<!-- ── Delay-reveal play-area takeover ──────────────────────────
				While a Make War or Clandestinely Liaise plan is awaiting its
				simultaneous reveal, every player sees the same panel for the
				blocking plan. Inputs inside each panel are gated by participant
				identity; non-participants watch.
			-->
			{#if endgameVoteActive}
				<div class="step-arrives" {@attach fromAction(riseIn, () => stepRise.due)}>
					<EndgameVotePanel gameID={game.id} {players} {currentPlayerID} facilitatorID={game.facilitator_id} />
				</div>
			{:else if mcChoiceActive}
				<div data-watching={mcCopy} {@attach fromAction(copyGuard, () => mcCopy)}>
					<div class="step-arrives" {@attach fromAction(riseIn, () => stepRise.due)}>
						<MainCharacterChoicePanel
							gameID={game.id}
							{assets}
							{players}
							currentPlayerID={mcCopy ? (heading?.copyOf ?? currentPlayerID) : currentPlayerID}
							actingPlayerIDs={mcActingIDs}
							copy={mcCopy}
						/>
					</div>
				</div>
			{:else if warGateTakeover}
				<!-- ── War-gate takeover ─────────────────────────────────────
					The row is blocked on a cost of battle, or on spoils of war still to be taken.
					Everyone sees the war, whose turn it is to pay, and what is
					outstanding; the payer sees their picker. Server precedence
					puts this above plan resolution and the scene, so it is the
					whole play area, not a card under one.
				-->
				<div data-watching={takeoverCopy} {@attach fromAction(copyGuard, () => takeoverCopy)}>
					<div class="step-arrives" {@attach fromAction(riseIn, () => stepRise.due)}>
						<!-- Not keyed on whose copy it is: when the first payer pays and the copy moves to the next, the
					     panel draws its copy fresh itself and leaves the viewer's own move (the Join pick) alone
					     (MakeWarPanel's copyOfKey). -->
						{#each warGateWarPlans as p (p.id)}
							<div class="war-area">
								<!-- One band above one panel already names the war. Name it here
							     when two owe at once, or when its band is gone (a war that
							     has just ended and left a surrender claim). -->
								{#if nameWarInTakeover(p.id, takeoverPlanIDs, bandPlanIDs)}
									<WarName plan={p} {players} />
								{/if}
								<LazyPlanPanel planType="make_war" ctx={takeoverCtx} plan={p} mode="resolve" />
							</div>
						{/each}
					</div>
				</div>
			{:else if delayRevealActive && delayRevealPlan}
				<div data-watching={takeoverCopy} {@attach fromAction(copyGuard, () => takeoverCopy)}>
					<div class="step-arrives" {@attach fromAction(riseIn, () => stepRise.due)}>
						{#if delayRevealPlan.plan_type === 'make_war'}
							<!-- Not keyed: the war's panel draws its copy fresh itself and leaves the viewer's own move
							     (the Join pick) alone when whose copy it is changes (MakeWarPanel's copyOfKey). -->
							<div class="war-area">
								<!-- No band yet: the war has no row until this vote closes. -->
								<WarName plan={delayRevealPlan} {players} />
								<LazyPlanPanel planType="make_war" ctx={takeoverCtx} plan={delayRevealPlan} mode="delayReveal" />
							</div>
						{:else if delayRevealPlan.plan_type === 'clandestinely_liaise'}
							<!-- Keyed on whose copy it is, so when the first voter votes and the copy moves to the next,
							     the step is drawn fresh (as ResolvingCard does). -->
							{#key takeoverCopyOf}
								<LazyPlanPanel
									planType="clandestinely_liaise"
									ctx={takeoverCtx}
									plan={delayRevealPlan}
									mode="delayReveal"
								/>
							{/key}
						{/if}
					</div>
				</div>
			{:else if lateArrival}
				<div data-watching={takeoverCopy} {@attach fromAction(copyGuard, () => takeoverCopy)}>
					<!-- Keyed: two can be due on one row, and the second is another player's step. -->
					{#key lateArrival.id}
						<div class="step-arrives" {@attach fromAction(riseIn, () => stepRise.due)}>
							<LateArrivalStep
								gameID={game.id}
								row={game.current_row}
								arrival={lateArrival}
								{plans}
								{players}
								copy={takeoverCopy}
							/>
						</div>
					{/key}
				</div>
			{:else if activeScene && activeScene.kind === 'turn'}
				<div data-watching={playCopy} {@attach fromAction(copyGuard, () => playCopy)}>
					<div class="step-arrives" {@attach fromAction(riseIn, () => stepRise.due)}>
						<SceneDetailsPanel
							gameID={game.id}
							scene={activeScene}
							peers={activeScenePeers}
							{assets}
							{players}
							{currentPlayerID}
							{isFocusPlayer}
							copy={playCopy}
							turn={sceneTurn}
							actingIDs={rowState?.acting_player_ids ?? []}
							{onOpenChat}
							onSceneEnded={onSceneRefresh}
						/>
					</div>
				</div>
			{:else if rowState?.kind === 'scene_setting' && game.focus_player_id != null}
				{#key sceneFormKey}
					<div data-watching={sceneCopy} {@attach fromAction(copyGuard, () => sceneCopy)}>
						<div class="step-arrives" {@attach fromAction(riseIn, () => stepRise.due)}>
							<SceneSetupForm
								gameID={game.id}
								{assets}
								{players}
								currentPlayerID={sceneScreenPlayer}
								onSceneStarted={onSceneRefresh}
								readOnly={!isFocusPlayer}
								draft={sceneSetupDraft}
								isFirstScene={sceneRow === 1}
								row={sceneRow}
							/>
						</div>
					</div>
				{/key}
			{/if}

			<!-- ── Plan panel ───────────────────────────────────────────────── -->
			<!--
				Shown in two situations:
				1. A plan is currently resolving or pending on this row (visible to all).
				2. The focus player is in their post-scene action step (prep enabled).
			-->
			{#if !mcChoiceActive && !endgameVoteActive}
				<PlanPanel
					gameID={game.id}
					currentRow={game.current_row}
					endingMode={game.ending_mode}
					{plans}
					{planTokens}
					{assets}
					{players}
					{rankings}
					{currentPlayerID}
					{isFocusPlayer}
					focusPlayerID={game.focus_player_id}
					prepEnabled={rowState?.kind === 'post_scene_action'}
					sentEligibility={rowState?.plan_eligibility ?? null}
					suppressPrep={delayRevealActive}
					{rollActive}
					{rollOutcome}
					{activeRoll}
					onRollCreated={onPlanRollCreated}
					{onPlansChanged}
					{onPlanPrepared}
					{preparePlanDraft}
					heading={planHeading}
					roll={activeRoll ? rollStep : null}
					{rollOpen}
					bind:rollClaimed
					refresh={{
						count: refreshButtonCount,
						max: maxRefresh,
						busy: actionBusy,
						onRefresh: onRefreshAssets,
						picker: refreshPicker,
					}}
				/>
			{/if}

			<!-- ── Dice roll step ───────────────────────────────────────────────
			     Inside the plan's card when one is on screen (it claims the roll);
			     here only when none is. -->
			{#if activeRoll && !rollClaimed}
				{@render rollStep()}
			{/if}
		</div>
	</div>
</div>

<!-- The Refresh row's body (the picker for the leveraged assets to refresh), drawn
     inside PlanPanel's Refresh row: the selection and the request stay here. -->
{#snippet refreshPicker()}
	{#if refreshable.length > 0}
		<CardPicker
			label="Refresh leveraged assets"
			items={refreshable}
			{players}
			multi
			max={maxRefresh}
			selectedMulti={selectedRefreshIDs}
			onSelectMulti={(ids) => (selectedRefreshIDs = ids)}
		/>
	{/if}
{/snippet}

<style>
	.main-event-view {
		flex: 1;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		min-height: 0;
	}

	/* :global — see ChatPanel; the element belongs to ErrorText now. */
	.main-event-view :global(.local-error) {
		padding: var(--space-2) 0;
		flex-shrink: 0;
	}

	/* ── Play surface ────────────────────────────────────────────────────────── */
	/* Single column. PublicRecord lives at the page level. */

	.play-surface {
		flex: 1;
		display: flex;
		flex-direction: column;
		min-height: 0;
		overflow: hidden;
	}

	/* ── Scene panel ─────────────────────────────────────────────────────────── */
	/* The play column is a phone-width column at every viewport, so this padding
	   is the only padding. The steps stack in it with the step gap (16px) between
	   the finished steps and the open one; each step spaces its own insides. */

	.scene-panel {
		/* Every scrolling box in a pane is positioned. Text hidden for screen readers is
		   `position: absolute`, and in a box that isn't, it is neither scrolled nor clipped by
		   it: it sticks out below and makes the page taller than the screen, which an
		   iPhone's keyboard then pans into (tests/e2e/table_page_height.spec.ts). */
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
		padding: var(--space-2) var(--layout-gutter) 0;
		/* Scrollable so a tall PlanPanel doesn't push its Refresh row out of
		   reach. The parent .table-body
		   already reserves padding-bottom for the mobile chat strip, so the
		   bottom of this scroll viewport sits above the strip. */
		overflow-y: auto;
		min-height: 0;
		flex: 1;
	}

	/* A war's name over its panel, where no band names it. */
	.war-area {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
</style>
