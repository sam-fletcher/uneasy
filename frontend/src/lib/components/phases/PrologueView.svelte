<!-- PrologueView.svelte
  Structured prologue (Phase 4b). Modes driven by game.prologue_ranking_step:

    null               →  choosing: pick boxes from the three sheets, in three rounds; each
                          card makes, takes or brings no asset
    closing            →  get ready for the Main Event: name your main character,
                          ≤3p create an extra peer, then ready up. All-ready
                          auto-advances to the main event.

  The rankings are worked out by points when the last claim lands, and the game goes straight to the
  closing: there is no step where anyone declares or spends anything (RULINGS, "Points replace the
  ANY bidding"). The board shows every player's number on every track, live.

  ONE HEADING PER SCREEN. This view draws none of its own for the step. (Under a watcher's copy the
  viewer's own marginalia move gets the "While you wait" heading below the copy, as every optional move
  does: a StepHeading, drawn by the shared component, not a heading element here.) The table page draws the who-line
  and the step heading above every phase, from the `waitingOn` state this view
  writes (prologueWaitingOn below): "Choose a tile",
  "Get ready for the Main Event". The title
  bar names the stage ("Prologue · Round 2"), so nothing in here says the
  stage or whose move it is again. Each screen is ordered by its decision: in
  choosing, the status line, the rules (a shut disclosure) and the Rankings row,
  then the categories, which are the choice
  (docs/style/components/prologue.md, "The Prologue").
-->
<script lang="ts">
	import { fromAction } from 'svelte/attachments';
	import InControl from '#lib/components/shared/InControl.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/trackCode.css';
	import '#lib/components/shared/choicePip.css';
	import { getPrologueSheets, getPrologueCards, listAssets, getPrologueClosingState } from '#lib/api/index.js';
	import type {
		Game,
		Player,
		Asset,
		Ranking,
		PrologueSheet,
		PrologueClaim,
		PlayerCardRow,
		PrologueStanding,
		PrologueSheetType,
		PrologueScore,
		ExtraPeer,
		ClosingReady,
		Law,
		Rumor,
	} from '#lib/api/index.js';
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import ClaimChoiceModal from './ClaimChoiceModal.svelte';
	import type { LiveBoard } from './prologue/TrackBoard.svelte';
	import ClosingStage from './prologue/ClosingStage.svelte';
	import TileSlot from './prologue/TileSlot.svelte';
	import ChoiceStatus from './prologue/ChoiceStatus.svelte';
	import { SHEET_DESCRIPTIONS } from '#lib/prologue/sheetDescriptions.js';
	import { prologueCopyOf } from '#lib/prologue/claimGate.js';
	import RankingsRow from './prologue/RankingsRow.svelte';
	import PrologueHelp from './prologue/PrologueHelp.svelte';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import MarginaliaRow from './prologue/MarginaliaRow.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import '#lib/components/shared/tapRow.css';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import {
		cardHoldStates,
		cardHolders,
		sheetTrackProfile,
		spentByCategory,
		stealPreview,
		trackCode,
		trackLabel,
		assetTypeLabel,
		assetTypeFor,
		type SlotOutcome,
	} from '#lib/prologue/choosing.js';
	import { ownAssetOf, ownAssetRow, sealedPeers, slotPoints, slotTrackWord } from '#lib/prologue/points.js';
	import { emptyStanding, newerStanding, rankedTracks, totalsByPlayer } from '#lib/prologue/standing.js';
	import { notReadyPlayerIDs } from '#lib/prologue/closing.js';
	import {
		applyCards,
		applyClaim,
		hasRoundState,
		isApplicableClaim,
		type PrologueClaimOutcome,
	} from '#lib/prologue/claimApply.js';
	import type { PrologueEvents } from '#lib/prologue/channel.js';
	import { mergeRevealedTracks, takeClaimReply, takeSheetsRead } from '#lib/prologue/sheetsRead.js';
	import { boardToPublish } from '#lib/prologue/boardStore.svelte.js';
	import { createPrologueTable, type PrologueTable } from '#lib/prologue/table.svelte.js';
	import { isNeedlesslyAtRisk } from '#lib/assets/assetRisk.js';
	import type { WaitingOnState, Waitee } from '#lib/table/waitingOn.js';
	import { stepHeading, whileYouWaitHeading } from '#lib/table/stepHeading.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { MARGINALIA_STEP_LABEL } from '#lib/prologue/ownMove.js';
	import { copyGuard } from '#lib/plans/copyGuard.js';
	import CrownGlyph from '../CrownGlyph.svelte';
	import type { CrownMark } from '#lib/assets/succession.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { ownMove } from '#lib/motion/ownMove.js';
	import { useTableMotion } from '#lib/motion/tableMotion.js';

	/** What reload() fetches, as one object: the seed a test passes (see `snapshot`). */
	interface PrologueSnapshot {
		sheets: PrologueSheet[];
		claims: PrologueClaim[];
		cards: PlayerCardRow[];
		/** The board as the server computed it: every player's points and the order they rank in. */
		standing?: PrologueStanding;
		/** The players with no claim yet in the open round (the choosing is three rounds, everyone
		 *  claiming at once). Empty once the choosing is over. */
		claimantIDs: number[];
		/** The open round, 1–3. Defaults to 1; 0 when the choosing is over. */
		round?: number;
		extraPeers?: ExtraPeer[];
		closingReady?: ClosingReady[];
		/** What each player scored on each track (the closing's board). */
		scores?: PrologueScore[];
	}

	interface Props {
		gameID: string;
		game: Game;
		players: Player[];
		assets: Asset[];
		rankings: Ranking[];
		currentPlayerID: number | null;
		waitingOn: WaitingOnState;
		/** True while this view draws a faded copy of another player's screen (the choosing, once the
		 *  viewer has claimed in the open round: the copy follows a player still to claim). The table
		 *  page fades the step heading with it, so the
		 *  heading and the copy always switch together. Never true for the closing: there a player who
		 *  is ready keeps their own screen. */
		watchingCopy?: boolean;
		/** Reference data to draw from at once, as if reload() had already returned it. The table never
		 *  passes one (it fetches on mount); it lets a test render each step on the server, where
		 *  onMount doesn't run. */
		snapshot?: PrologueSnapshot;
		laws?: Law[];
		rumors?: Rumor[];
		/** Tone topics the table has taken a position on — the closing stage's
		 *  tones row wears the count, exactly as the lobby's does. */
		tonesSetCount?: number;
		onResync?: () => void;
		/** The table's Prologue state: the one round store and the live-event channel (see
		 *  #lib/prologue/table.svelte). The page makes it, so the title bar reads the same round;
		 *  a test that renders the view alone gets a private one. */
		prologue?: PrologueTable;
		onOpenTones?: () => void;
		/** Open the Rankings sheet in the title bar (the Play pane's "Rankings ›" row). */
		onOpenRankings?: () => void;
		onOpenRetinue?: (playerID?: number) => void;
		onOpenLaws?: () => void;
		onOpenRumors?: () => void;
	}

	let {
		gameID,
		game,
		players = $bindable(),
		assets = $bindable(),
		rankings = $bindable(),
		currentPlayerID,
		waitingOn = $bindable(),
		watchingCopy = $bindable(false),
		snapshot,
		laws,
		rumors,
		tonesSetCount = 0,
		onResync,
		prologue = createPrologueTable(),
		onOpenTones,
		onOpenRankings,
		onOpenRetinue,
		onOpenLaws,
		onOpenRumors,
	}: Props = $props();

	// ── Loaded reference data ────────────────────────────────────────────────
	let sheets = $state<PrologueSheet[]>([]);
	let claims = $state<PrologueClaim[]>([]);
	let cards = $state<PlayerCardRow[]>([]);
	// The board, as the server last sent it (standing.ts). Null until the first read; the board then
	// draws everyone at nothing, as the server does before anyone has claimed.
	let standing = $state<PrologueStanding | null>(null);
	// The choosing is three rounds in which everyone claims at once: `claimant_ids` are the players
	// with no claim yet in the open round (a player who has claimed waits, as a watcher, until the
	// last one has), `round` is that round. It lives in the table's round store, which the page's
	// title bar reads too and which drops a stale snapshot whole; this only reads it.
	const roundState = $derived(prologue.rounds.state);
	let extraPeers = $state<ExtraPeer[]>([]);
	let closingReady = $state<ClosingReady[]>([]);
	let scores = $state<PrologueScore[]>([]);
	// Two error slots, two lifetimes (adr/ERROR_HANDLING_PLAN.md). loadError
	// explains stale or missing prologue data and is owned by reload();
	// actionError explains one control the player just used. They shared a
	// variable until now, and since reload() runs on every WS event but never
	// cleared it, a single transient failure stuck to the view permanently —
	// the only things that could clear it were the action handlers' own entry
	// clears, i.e. taking an unrelated action.
	let loadError = $state('');
	let actionError = $state('');
	let loading = $state(true);

	// A snapshot is drawn from at once (a test's seam, see Props): the state a first reload() would
	// have set, with the load already done.
	untrack(() => {
		if (!snapshot) return;
		sheets = snapshot.sheets;
		claims = snapshot.claims;
		cards = snapshot.cards;
		standing = snapshot.standing ?? null;
		prologue.rounds.seed({
			round: snapshot.round ?? (snapshot.claimantIDs.length > 0 ? 1 : 0),
			claimant_ids: snapshot.claimantIDs,
			claims_made: snapshot.claims.length,
		});
		extraPeers = snapshot.extraPeers ?? [];
		closingReady = snapshot.closingReady ?? [];
		scores = snapshot.scores ?? [];
		loading = false;
	});

	async function reload() {
		try {
			const [s, c, st] = await Promise.all([
				getPrologueSheets(gameID),
				getPrologueCards(gameID),
				getPrologueClosingState(gameID),
			]);
			sheets = s.sheets;
			// The claims, the round state and the hands are one picture of the table at the moment the
			// server answered, and a response that lands after a newer claim event must not roll any of
			// them back. The same comparison (claims_made, which only grows) gates all three, against
			// the claims this view holds (see sheetsRead.ts), so they never disagree about how many
			// claims there are. An equal count is taken: the same moment.
			if (takeSheetsRead(prologue.rounds, claims.length, s)) {
				claims = s.claims;
				cards = c.cards;
			} else {
				// An older read is dropped whole, but a track a round's end revealed is true now.
				cards = mergeRevealedTracks(cards, c.cards);
			}
			// The standing carries its own count of the claims it covers, so a read that lost the race to a
			// newer claim event is told apart by it, whatever happened to the cards above.
			standing = newerStanding(standing, c.standing);
			extraPeers = st.extra_peers;
			closingReady = st.closing_ready;
			scores = st.scores;
			// Every field this function owns has just been replaced, so a
			// previous complaint about them is moot. Clearing on success (not
			// on entry) keeps a *failed* reload showing the last message
			// instead of blanking it mid-flight.
			loadError = '';
		} catch (e) {
			loadError = e instanceof Error ? e.message : 'Could not load prologue data.';
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		if (!snapshot) void reload();
	});

	// ── WebSocket-driven refresh ─────────────────────────────────────────────
	function onClaimEvent() {
		void reload(); /* catches its own errors */
	}
	function onStepChanged() {
		void reload(); /* catches its own errors */
	}

	/**
	 * A claim, applied in place instead of refetched — for every client.
	 *
	 * The payload (and the POST reply, which shares its shape) carries the
	 * claim row and the hand rows for the choice's cards after the claim; the
	 * assets it made or took arrive on their own asset.* events, which the
	 * table page already folds into `assets`. Returns false when the payload
	 * predates `cards`, and the caller falls back to reload().
	 *
	 * Re-application is harmless: the claimer sees this twice (socket echo,
	 * then HTTP reply, in either order) and both helpers upsert.
	 */
	function applyClaimOutcome(d: unknown): boolean {
		if (!isApplicableClaim(d)) return false;
		claims = applyClaim(claims, {
			id: d.claim_id,
			sheet_type: d.sheet_type,
			tile_id: d.tile_id,
			player_id: d.player_id,
			turn_number: d.turn_number,
		});
		cards = applyCards(cards, d.cards);
		standing = newerStanding(standing, d.standing);
		takeClaimReply(prologue.rounds, d);
		return true;
	}

	function onChoiceClaimed(d: PrologueClaimOutcome) {
		if (!applyClaimOutcome(d)) void reload(); // catches its own errors
	}

	// The page's socket handler has already given the round store the state this event carries;
	// a server that predates it sends none, and the sheets say where the round stands.
	function onTurnAdvanced(d: PrologueEvents['prologue.turn_advanced']) {
		if (!hasRoundState(d)) void reload(); // catches its own errors
	}

	// Subscribed on mount and released on unmount, so a view that goes (the phase moves on) stops
	// hearing the table's events.
	let unsubscribe: Array<() => void> = [];
	onMount(() => {
		const ev = prologue.events;
		unsubscribe = [
			ev.on('prologue.choice_claimed', onChoiceClaimed),
			ev.on('prologue.turn_advanced', onTurnAdvanced),
			ev.on('prologue.ranking_step_changed', onStepChanged),
			ev.on('prologue.extra_peer_created', onClaimEvent),
			ev.on('prologue.closing_ready_changed', onClaimEvent),
			// The table page re-read the game after a reconnect: claims made while the socket was
			// away left no event here, so read them again (not gated on the round changing).
			ev.onResync(() => {
				if (!snapshot) void reload(); // catches its own errors
			}),
		];
	});
	onDestroy(() => {
		for (const off of unsubscribe) off();
		unsubscribe = [];
	});

	// The title bar's Rankings sheet draws this view's board (boardStore.svelte.ts): published as it
	// changes, so a claim's broadcast, a round's end and a read that wins a race all reach the sheet
	// through the one reconciliation above, and re-read when the sheet opens. The viewer's own reads,
	// whoever's copy this pane draws. Gone with the view: the phase has moved on.
	onMount(() =>
		prologue.board.attach(() => {
			if (!snapshot) void reload(); // catches its own errors
		}),
	);

	// A round's end reveals the tracks its peers serve on. The broadcast never carries one (the cards
	// read is the one place a track is redacted, per viewer), so a client learns them by reading the
	// cards again when the round moves on: for every player, the one whose claim ended the round
	// included. Plain `let`, not `$state`: the effect writes it, and the first value is a baseline
	// (the load already reads the cards), not a change.
	let lastRound: number | undefined;
	$effect(() => {
		const now = roundState.round;
		const was = lastRound;
		lastRound = now;
		if (was !== undefined && now !== was && !snapshot) void reload(); // catches its own errors
	});

	// ── Derived: claim lookup ────────────────────────────────────────────────
	const claimMap = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const m = new Map<string, PrologueClaim>();
		for (const c of claims) m.set(`${c.sheet_type}::${c.tile_id}`, c);
		return m;
	});

	// Prologue picker crown (ADR-007 §8; deliberate picker-only deviation, Round
	// 2 of PROLOGUE_CHOOSING_REDESIGN_PLAN.md). Both the Monarch box and the
	// heir boxes always show their crown from the start of choosing, unconditionally
	// — a picker crown just advertises that the role exists and is contestable,
	// not the live succession order (no ordinals here; picks are still
	// happening). This is a deliberate departure from ADR-007 §8's
	// throne_established gate: the LIVE succession UI elsewhere (succession.ts's
	// computeCrowns, used once play begins) still gates on throne_established,
	// as documented there. The General is deliberately never marked here —
	// narratively it is not in the official line of succession.
	const PROLOGUE_HEIR_TITLES = new Set(['true_heir', 'favored_heir', 'claimant', 'consort']);
	function prologueCrown(id: string | undefined): CrownMark | null {
		if (id === 'monarch') return { role: 'monarch' };
		if (id && PROLOGUE_HEIR_TITLES.has(id)) return { role: 'successor' };
		return null;
	}

	// Where the viewer's three choices have gone: the remainder draws the status
	// line's solid pips, the per-sheet counts draw the pips that moved down to
	// the category headers. One walk, so the two homes always add to three.
	// Both are the SCREEN player's (see "Whose screen", below): the viewer's own while they act or
	// when nothing is a copy, the first waiting player's on a copy.
	const spent = $derived.by(() => spentByCategory(claims, screenPlayerID));
	// The screen player may claim now: they have no claim yet in the open round. On a copy that is
	// the copied player, who is always one of the claimants (the copy is of the first of them).
	const isScreenTurn = $derived.by(() => screenPlayerID != null && roundState.claimant_ids.includes(screenPlayerID));

	// The off-turn marginalia row's count. Same rule as the player row's at-risk
	// mark (assetRisk.ts), so the row gives that mark a destination rather than
	// restating it.
	const myAtRiskCount = $derived(
		currentPlayerID == null ? 0 : assets.filter((a) => a.owner_id === currentPlayerID && isNeedlesslyAtRisk(a)).length,
	);
	function playerName(id: number | null): string {
		if (id == null) return 'Dummy';
		return players.find((p) => p.id === id)?.display_name ?? '?';
	}

	// (No suitColor any more: suits have left the game UI entirely — Round 2
	// decision 1 for the choosing view. Nothing anywhere draws a card face now;
	// SuitGlyph and cardGlyph.css are deleted.)

	// ── The standing ─────────────────────────────────────────────────────────
	// Every player's points on every track and the order they rank in come from the server, the same for
	// everyone (standing.ts): each claim counts the moment its broadcast lands, and the claimer's own
	// reply carries it too. The server counts a peer from the end of the round it was gained in, when its
	// track becomes public; until then it is a sealed peer, shown beside the board, which needs the
	// viewer's own card rows and so is the one part drawn here.
	const boardStanding = $derived(standing ?? emptyStanding(players.map((p) => p.id)));
	const liveBoard = $derived<LiveBoard>({
		ranked: rankedTracks(boardStanding),
		points: totalsByPlayer(boardStanding),
		sealed: sealedPeers(cards, roundState.round, players.length),
	});

	// ── Choosing accordion (PROLOGUE_CHOOSING_REDESIGN_PLAN.md S1) ───────────
	// The category lines are in lib/prologue/sheetDescriptions.ts, keyed by the stable sheet type rather
	// than the presentational display_name.

	// Empty on first load (all three panels collapsed); plain component state
	// so it survives the WS-triggered reload() calls, which only replace data.
	let openSheets = $state<Set<PrologueSheetType>>(new Set());

	// (The prose that used to open the page — two paragraphs of lede, three of
	// explanation and a 163px legend, all above the first tappable control —
	// lives behind shared/HelpDisclosure now (Round 2 §1d). Kept on the page
	// rather than moved into the global Help menu, owner ruling decision 9.
	// The open flag lives in the disclosure: each step's help is a different
	// body, so carrying one flag across a mode change would open a panel the
	// player has never seen.)

	async function toggleSheetPanel(type: PrologueSheetType, header: HTMLButtonElement) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a copy, reassigned to the $state: the update is immutable, so a plain Set already re-renders
		const next = new Set(openSheets);
		const opening = !next.has(type);
		if (opening) next.add(type);
		else next.delete(type);
		openSheets = next;
		if (opening) {
			// Wait for the panel body to render before scrolling, so a tall
			// panel doesn't strand the header above the viewport.
			await tick();
			header.scrollIntoView({ block: 'nearest' });
		} else if (expandedBox?.startsWith(`${type}::`)) {
			// Expansion is scoped to its panel — collapsing the panel closes it.
			expandedBox = null;
		}
	}

	// What each held card would do for the screen player (the viewer's own, or the copy's) in the open
	// round: make, take or no asset (choosing.ts, slotOutcome). A card the screen player already holds,
	// or that was made or moved this round, brings no asset, and the tile says so at a glance rather
	// than only inside the expansion.
	const cardStates = $derived.by(() => cardHoldStates(cards, screenPlayerID, roundState.round));
	function stateOf(suit: string, value: string): SlotOutcome {
		return cardStates.get(`${suit}::${value}`) ?? 'make';
	}

	// What one slot scores on its track for the screen player in the open round (points.ts). Drawn
	// only in an opened tile's rows, where the claim is still on offer.
	function pointsFor(suit: string, value: string, outcome: SlotOutcome): number | null {
		return slotPoints({
			suit,
			value,
			outcome,
			held: cards.find((c) => c.card_suit === suit && c.card_value === value),
			viewerID: screenPlayerID,
			round: roundState.round,
			players: players.length,
		});
	}

	// Whose asset a take would come out of — the take slot draws that player's
	// shape, so "from whom" survives the scan without the name (which is in the
	// expansion). Absent for a fresh card.
	const holders = $derived(cardHolders(cards));
	function holderOf(suit: string, value: string): number | undefined {
		return holders.get(`${suit}::${value}`);
	}

	// The tile grid's column count: .tile-grid reads it as --tile-cols. Needed in
	// script so the contiguous expansion (Round 2) can work out which tile ends
	// a visual row. Two at every width (owner, 2026-12-07): the 3-up grid at the
	// 440 cap wrapped half the names and stacked the slots, so its tiles ran
	// 64–147px tall and the grid came out no shorter than two columns.
	const TILE_COLS = 2;

	// ── Tap-to-explore expansion (PROLOGUE_CHOOSING_REDESIGN_PLAN.md S2) ─────
	// Exploring a box is open to every player at all times; only a player still to claim in
	// the round additionally sees a "Claim this box" action inside it. Keyed by
	// a string (not an index) so it survives the WS-triggered reload() calls
	// and, if the viewed box gets claimed mid-view, updates in place instead
	// of vanishing (claims/cards data changes, but expandedBox does not).
	let expandedBox = $state<string | null>(null);

	function toggleExpand(key: string) {
		expandedBox = expandedBox === key ? null : key;
	}

	// (suit → asset type now comes from choosing.ts's SUIT_MEANINGS, the same
	// table that drives the legend and the sheet-header track profiles.)

	// ── Choose a box ─────────────────────────────────────────────────────────
	let activeClaim = $state<{ sheet: PrologueSheet; choice: PrologueSheet['choices'][number] } | null>(null);

	function openClaimModal(sheet: PrologueSheet, choice: PrologueSheet['choices'][number]) {
		// A copy claims nothing, whatever it shows (the belt over copyGuard).
		if (copy || activeClaim) return;
		activeClaim = { sheet, choice };
	}

	// ── After your own claim ─────────────────────────────────────────────────
	// There is no hold on your own screen. Once your claim lands you have claimed in the open round,
	// and the next screen you see is the faded copy of a player still to claim (owner, 2026-12-08,
	// "Watching and handing off"): that switch is the "your part is done" moment, and chat says what
	// the claim did.
	let viewEl = $state<HTMLDivElement | null>(null);
	/** True from the moment the claim modal's POST returns until its reply is applied: the refetch
	 *  path awaits in between. The modal (`activeClaim`) covers the POST before it. Together they keep
	 *  the claimer's own screen across the socket echo, which can land before the HTTP reply and has
	 *  already counted the claim, so the copy starts once, when the claim has landed and the round
	 *  has counted it, and never flashes up under the open modal. */
	let claimLanding = $state(false);
	/** The tile the viewer's own claim has just landed on: their name fades in there. Cleared by a
	 *  timer, not by the animation's end: a tile in a closed category never animates, and would
	 *  still be marked, to play when the category is opened. */
	let landedOn = $state<string | null>(null);
	const LANDED_FOR_MS = 400;
	const motion = useTableMotion();

	async function onClaimSubmitted(outcome: PrologueClaimOutcome) {
		claimLanding = true;
		activeClaim = null;
		actionError = '';
		if (motion?.watching() && ownMove.active()) landedOn = `${outcome.sheet_type}::${outcome.tile_id}`;
		try {
			// The reply carries the claim; apply it and fetch nothing. (One tap used
			// to cost the POST plus three GETs here plus two more reloads for the
			// socket echoes — ten requests, each ~400ms in production.) Assets came
			// in on asset.* events before the reply did. Only a server that
			// predates `cards` in the reply sends us down the old refetch path.
			if (!applyClaimOutcome(outcome)) {
				try {
					const [, assetData] = await Promise.all([reload(), listAssets(gameID)]);
					assets = assetData.assets;
				} catch (e) {
					// actionError, not loadError, for two reasons. The claim itself
					// already succeeded — this is only the follow-up refresh — so the
					// message belongs with the action. And reload() runs concurrently
					// here and clears loadError on its own success, which could land
					// after this line and silently erase it.
					actionError = e instanceof Error ? e.message : 'Your claim went through, but the screen may be out of date.';
				}
			}
		} finally {
			claimLanding = false;
			const landed = landedOn;
			if (landed) setTimeout(() => landedOn === landed && (landedOn = null), LANDED_FOR_MS);
		}
	}

	// ── Phase classification ─────────────────────────────────────────────────
	type Mode = 'choosing' | 'closing';
	const mode = $derived<Mode>(game.prologue_ranking_step ? 'closing' : 'choosing');

	// The closing is a new step, and opens at its top wherever the choosing was scrolled to. The effect
	// runs once the new mode is in the page and before it is painted.
	let drawnMode = untrack(() => mode);
	$effect(() => {
		const next = mode;
		untrack(() => {
			if (next !== drawnMode && viewEl) viewEl.scrollTop = 0;
			drawnMode = next;
		});
	});

	// The live board is the server's once a read has landed: not while loading, and not after a failed first
	// read (loadError), when `standing` is still null and the board drawn here is the all-100 stand-in.
	const boardReady = $derived(!loading && !loadError && standing !== null);
	$effect(() => {
		const board = boardToPublish({ mode, ready: boardReady, live: liveBoard, scores });
		prologue.board.publish(board.live, board.scores);
	});

	// ── Waiting-on derivation ────────────────────────────────────────────────
	// Mode → who's blocking + what they're doing. Returns empty waitees when
	// everyone has finished the current step (the prologue view falls back to
	// its own "everyone finished" copy in that case).
	// The viewer's own claim is between the tap and the screen: the modal is open (`activeClaim`) or its
	// reply is being applied (`claimLanding`). The socket's echo can count it first, so until then they
	// are still waited on: the clock leaves their chip in the moment the screen dims (owner, 2026-12-27,
	// DECISIONS "Motion", "Right after your own move"), not under the open modal.
	const claimPending = $derived(activeClaim != null || claimLanding);
	const claimants = $derived(
		claimPending && currentPlayerID != null && !roundState.claimant_ids.includes(currentPlayerID)
			? [...roundState.claimant_ids, currentPlayerID]
			: roundState.claimant_ids,
	);
	const prologueWaitingOn = $derived.by<WaitingOnState>(() => {
		if (loading) return { waitees: [] };
		if (mode === 'choosing') {
			if (claimants.length === 0) return { waitees: [] };
			// The step alone: the page's heading capitalises it. The round is the title bar's
			// ("Prologue · Round 2"), and the status line states the ask and nothing else.
			return {
				// Everyone with no claim yet in the open round, in join order. Named one by one even
				// when it is the whole table: the copy follows the first of them, and a viewer who is
				// none of them (a spectator) is not told it is their move.
				waitees: claimants.map<Waitee>((id) => ({ kind: 'player', playerID: id })),
				stepLabel: 'choose a tile',
			};
		}
		// closing
		const notReadyIDs = notReadyPlayerIDs(players, closingReady);
		if (notReadyIDs.length === 0) return { waitees: [] };
		const waitees: Waitee[] =
			notReadyIDs.length === players.length
				? [{ kind: 'everyone' }]
				: notReadyIDs.map<Waitee>((id) => ({ kind: 'player', playerID: id }));
		return { waitees, stepLabel: 'get ready for the Main Event' };
	});
	$effect(() => {
		waitingOn = prologueWaitingOn;
	});

	// ── Whose screen (round 16, "The Prologue gets the copy too") ─────────────
	// A round's claims are made at the same moment, in any order: every player who has not yet claimed
	// in it sees their own live screen. A player who has claimed (and a spectator) sees a grey, inert
	// copy of the first one still to claim, drawn AS them: their pips, their hand's hold states, their instructions, their gold button,
	// all greyed out. `currentPlayerID` is only the real viewer from here on: their own optional
	// move under the copy, and anything that sends a request.
	//
	// The closing is not a copy step: every player has their own screen there, and can ready up or undo it.
	//
	// The copy starts the moment the viewer's own claim has counted: no hold on their own
	// screen (owner, 2026-12-08). The one exception is while the claim is still landing (`claimPending`):
	// the socket echo that counts the claim can arrive first, so without it the claimer's screen would
	// flash grey under their own modal, then gold. With it the copy starts exactly once, whichever of
	// the echo and the reply arrives first.
	const heading = $derived(stepHeading(prologueWaitingOn, currentPlayerID, players));
	const copyStep = $derived(mode === 'choosing');
	const copyOf = $derived(prologueCopyOf({ copyStep, claimOpen: activeClaim != null, claimLanding, heading }));
	const copy = $derived(copyOf != null);
	const screenPlayerID = $derived(copyOf ?? currentPlayerID);
	// Whose choices a category's pips are, for a screen reader: a watcher's copy names them
	// (design principle 10).
	const spentWhose = $derived(copy ? `${players.find((p) => p.id === screenPlayerID)?.display_name ?? '?'}'s` : 'your');
	$effect(() => {
		watchingCopy = copy;
	});
</script>

<!-- One slot per card (TileSlot), on an unclaimed tile only: a claimed tile shows
     who claimed it in the slots' place. -->
{#snippet cardChip(card: { suit: string; value: string })}
	{const hold = $derived(stateOf(card.suit, card.value))}
	{const holderID = $derived(holderOf(card.suit, card.value))}
	<TileSlot
		suit={card.suit}
		state={hold}
		holder={hold === 'take' && holderID != null ? players.find((p) => p.id === holderID) : null}
	/>
{/snippet}

<!-- The viewer's own optional move, BELOW the whole copy under "While you wait", live and in normal
     colours (round 16, "The Prologue gets the copy too"): filling marginalia is the right thing to do
     while another player acts, so the screen points at it, which also gives the player row's at-risk
     mark a destination. Not part of the copy: the actor's own screen never has it, so a 1:1 copy can't.
     Drawn only under a copy and only with a count, so there is never an empty "While you wait". The
     count is the VIEWER's, not the screen player's. It opens the retinue, so it takes the arrow. Same
     rule as the header's at-risk mark (assetRisk.ts). The heading is "While you wait" and then the
     move's own step heading, as Host Festivity and Make War draw theirs (owner, 2026-12-03 and
     2026-12-08). -->
{#snippet whileYouWait()}
	{#if copy && myAtRiskCount > 0}
		<div data-watching="off" class="while-you-wait">
			<StepHeading heading={whileYouWaitHeading(MARGINALIA_STEP_LABEL)} />
			<div class="row-list">
				<MarginaliaRow count={myAtRiskCount} onOpen={() => onOpenRetinue?.()} />
			</div>
		</div>
	{/if}
{/snippet}

<div class="prologue-view" bind:this={viewEl}>
	<!-- Load errors sit at the top of the view: they explain the content
	     below being stale or missing. Action errors render beside the control
	     that raised them, further down in each mode's branch. -->
	{#if loadError}
		<ErrorText message={loadError} />
	{/if}

	{#if loading}
		<p class="muted-text">Loading prologue…</p>
	{:else if mode === 'choosing'}
		<!-- Ordered by the decision (a choice of tile): the status (the ask and your
		     pips), then the rules (a shut disclosure) and the Rankings row, then the
		     three categories, which are the choice. -->
		<div data-watching={copy} {@attach fromAction(copyGuard, () => copy)}>
			<div class="choosing-stack">
				<ChoiceStatus isMyTurn={isScreenTurn} unspent={screenPlayerID == null ? null : 3 - spent.total} />

				<!-- The choosing mode's one action path is the claim modal, which
			     closes before its follow-up refresh can fail — so this sits above
			     the tiles the player just came back to. -->
				{#if actionError}
					<ErrorText message={actionError} />
				{/if}

				<div class="row-list">
					<HelpDisclosure title="How the Prologue works" id="prologue-help-body">
						<PrologueHelp you={players.find((p) => p.id === currentPlayerID) ?? null} />
					</HelpDisclosure>

					<RankingsRow onOpen={onOpenRankings} />
				</div>

				<div class="sheet-accordion">
					{#each sheets as sheet (sheet.type)}
						{const isOpen = $derived(openSheets.has(sheet.type))}
						{const profile = $derived(sheetTrackProfile(sheet))}

						{const spentHere = $derived(spent.bySheet.get(sheet.type) ?? 0)}
						<section class={['sheet-panel disclosure', { open: isOpen, 'has-body': isOpen }]}>
							<button
								type="button"
								class="tap-row sheet-header"
								aria-expanded={isOpen}
								aria-controls={isOpen ? `sheet-body-${sheet.type}` : undefined}
								onclick={(e: MouseEvent) => toggleSheetPanel(sheet.type, e.currentTarget as HTMLButtonElement)}
							>
								<span class="sheet-heading">
									<span class="sheet-name">{sheet.display_name}</span>
								</span>
								<!-- Which tracks this category feeds, as plain codes: "POW · KNO".
							     Every sheet supplies exactly two of the three, so picking a
							     category is already a ranking decision — and since all three
							     panels start collapsed, these headers are the whole first
							     screen. Only the ranked tracks: every sheet carries wilds and
							     the absent track is implied by the two named. -->
								<span class="sheet-tracks">
									{#each profile.tracks as s, ti (s)}
										{#if ti > 0}<span class="track-sep" aria-hidden="true">·</span>{/if}
										<span class="track-code">{trackCode(s)}</span>
									{/each}
								</span>
								<!-- Only when non-zero: an always-present slot leaves a stray gap
							     on the two categories you haven't spent on, and the absence
							     is the message on those. -->
								{#if spentHere > 0}
									<span
										class="sheet-pips"
										role="img"
										aria-label={`${spentHere} of ${spentWhose} three choices spent on ${sheet.display_name}`}
									>
										{#each Array(spentHere) as _, i (i)}
											<span class="choice-pip"></span>
										{/each}
									</span>
								{/if}
								<span class="sheet-caret"><RowMark kind="caret" open={isOpen} /></span>
								<span class="sheet-desc">{SHEET_DESCRIPTIONS[sheet.type]}</span>
							</button>
							{#if isOpen}
								{const expandedIndex = $derived(
									sheet.choices.findIndex((c) => `${sheet.type}::${c.id}` === expandedBox),
								)}
								{const rowEnd = $derived(
									expandedIndex === -1
										? -1
										: Math.min(
												Math.floor(expandedIndex / TILE_COLS) * TILE_COLS + TILE_COLS - 1,
												sheet.choices.length - 1,
											),
								)}
								<div
									class="sheet-body disclosure-body"
									id={`sheet-body-${sheet.type}`}
									role="region"
									aria-label={sheet.display_name}
								>
									<div class="tile-grid" style:--tile-cols={TILE_COLS}>
										{#each sheet.choices as choice, i (choice.id)}
											{const existingClaim = $derived(claimMap.get(`${sheet.type}::${choice.id}`))}
											{const boxKey = $derived(`${sheet.type}::${choice.id}`)}
											{const isExpanded = $derived(expandedBox === boxKey)}
											{const tileID = $derived(`choice-${sheet.type}-${choice.id}`)}
											<button
												type="button"
												id={tileID}
												data-tile-key={boxKey}
												class={['choice-btn', { claimed: !!existingClaim, expanded: isExpanded }]}
												aria-expanded={isExpanded}
												aria-controls={isExpanded ? `${tileID}-detail` : undefined}
												aria-label={existingClaim
													? `${choice.name}, claimed by ${playerName(existingClaim.player_id)}`
													: undefined}
												onclick={() => toggleExpand(boxKey)}
											>
												<span class="choice-name">
													{choice.name}
													{#if sheet.type === 'titles'}
														{const crown = $derived(prologueCrown(choice.id))}
														{#if crown}<CrownGlyph mark={crown} size={13} />{/if}
													{/if}
												</span>
												{#if existingClaim}
													<!-- Claimed wins this slot outright, and takes the slots' line
												     rather than adding one under it, so a claimed tile stays the
												     height of the rest (owner, 2026-12-07). Nobody can claim it
												     again, so what it would give no longer bears on the choice;
												     opening the tile still lists its cards. A claimed tile is
												     often one whose cards you hold — claiming it is what put them
												     in your hand — and "Both already yours" there reads as the
												     *reason* the tile can't be picked, which is wrong: it can't be
												     picked because it's taken. The claimer's shape and name say
												     who, so the tile needs no left-edge colour. -->
													<span class={['choice-note', { landing: landedOn === boxKey }]}>
														Claimed by <PlayerName {players} id={existingClaim.player_id} label size={12} />
													</span>
												{:else}
													<span class="choice-cards">
														{#each choice.cards as card, ci (ci)}
															<span class="slot-cell"><InControl>{@render cardChip(card)}</InControl></span>
														{/each}
													</span>
												{/if}
											</button>
											{#if i === rowEnd}
												{const expChoice = $derived(sheet.choices[expandedIndex])}
												{const expClaim = $derived(claimMap.get(`${sheet.type}::${expChoice.id}`))}
												{const expTileID = $derived(`choice-${sheet.type}-${expChoice.id}`)}
												{const ownRow = $derived(ownAssetRow(profile, expClaim != null))}
												<div class="choice-detail" id={`${expTileID}-detail`} role="region" aria-labelledby={expTileID}>
													{#if expChoice.description}
														<p class="detail-desc">{expChoice.description}</p>
													{/if}
													{#if expClaim}
														<p class="detail-claimed">Claimed by <PlayerName {players} id={expClaim.player_id} />.</p>
													{/if}
													<div class="detail-cards">
														<!-- The asset every tile in this category makes, as a row like the card rows
													     below it (owner, 2026-12-11; DECISIONS, "Prologue score updates"): it was a "+7"
													     beside the category's name, where it read as what the category does and was the
													     most prominent number on the screen. The same number on every tile, so it is
													     said here once per tile, on the one track the category's codes leave out. A
													     claimed tile keeps the track word and no number, as its card rows do. -->
														{#if ownRow}
															{const made = $derived(
																expClaim ? ownAssetOf(expClaim, claims, assets, ownRow.assetType) : null,
															)}
															<div class="detail-card-row">
																<AssetTypeIcon type={ownRow.assetType} size={13} />
																<span class="detail-card-text">
																	{#if expClaim}
																		<!-- The asset the claim made, and who owns it: an owned asset can no longer change
																		     hands, a held one (the card rows) still can, hence "owned", not "held". -->
																		{#if made}<AssetName
																				name={made.name}
																				id={made.id}
																			/>{:else}{ownRow.fallbackName}{/if} — owned by
																		{#if !copy && (made?.ownerID ?? expClaim.player_id) === screenPlayerID}you{:else}<PlayerName
																				{players}
																				id={made?.ownerID ?? expClaim.player_id}
																			/>{/if}
																	{:else}
																		{ownRow.unclaimedText}
																	{/if}
																</span>
																<span class="detail-podium" aria-hidden="true"><LogMark family="ranking" /></span>
																<span class="detail-track">
																	{#if ownRow.points != null}<span class="detail-points">
																			+{ownRow.points}
																		</span>{' '}{/if}{ownRow.trackWord}
																</span>
															</div>
														{/if}
														{#each expChoice.cards as c (`${c.suit}${c.value}`)}
															{const preview = $derived(stealPreview(c.suit, c.value, cards, assets, players))}
															{const state = $derived(stateOf(c.suit, c.value))}
															{const track = $derived(trackLabel(c.suit))}
															<!-- Both state markings are about what claiming would do,
														     so a claimed tile shows neither — its rows say where the
														     card sits now instead. -->
															<div class={['detail-card-row', { take: !expClaim && state === 'take' }]}>
																{#if expClaim || state !== 'any'}
																	<AssetTypeIcon type={assetTypeFor(c.suit)} size={13} />
																{:else}
																	<NoAssetGlyph size={13} />
																{/if}
																<span class="detail-card-text">
																	{#if !preview}
																		Make a new {assetTypeLabel(c.suit)}
																	{:else if expClaim}
																		<!-- Claimed tiles can never be claimed again, so describe
																	     where the card sits now instead of previewing a take
																	     that will never happen. -->
																		{#if preview.assetName}
																			<AssetName name={preview.assetName} id={preview.assetID} /> — held by
																			{#if !copy && preview.ownerID === screenPlayerID}you{:else}<PlayerName
																					{players}
																					id={preview.ownerID}
																					name={preview.ownerID == null ? 'Dummy' : undefined}
																				/>{/if}
																		{:else}
																			Held by
																			{#if !copy && preview.ownerID === screenPlayerID}you{:else}<PlayerName
																					{players}
																					id={preview.ownerID}
																					name={preview.ownerID == null ? 'Dummy' : undefined}
																				/>{/if}
																		{/if}
																	{:else if state === 'any'}
																		<!-- A card you hold, or one made or moved this round, can neither be
																	     made nor taken, so the asset side says why and that there is nothing
																	     to take. What the slot gives instead (points on every track) is the
																	     ranking side's to say (owner, 2026-12-10; house
																	     rule, DECISIONS "Simultaneous Prologue rounds"). Who holds the card picks the
																	     sentence, and `copy` picks only how it names them: a copy that fell through to
																	     "new this round" would say it of a card held for rounds. -->
																		{#if preview.ownerID === screenPlayerID}
																			{#if copy}<PlayerName {players} id={preview.ownerID} name={preview.ownerName} /> already
																				holds{:else}You already hold{/if}
																			{#if preview.assetName}<AssetName
																					name={preview.assetName}
																					id={preview.assetID}
																				/>{:else}this card{/if}
																		{:else}
																			<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />’s
																			{#if preview.assetName}<AssetName
																					name={preview.assetName}
																					id={preview.assetID}
																				/>{:else}card{/if}
																			is new this round
																		{/if}
																		— nothing to take
																	{:else if preview.assetName}
																		Takes <AssetName name={preview.assetName} id={preview.assetID} /> from
																		<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />
																	{:else}
																		Already held by
																		<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />
																	{/if}
																</span>
																<!-- The podium says what this side of the row is about: the ranking. -->
																<span class="detail-podium" aria-hidden="true"><LogMark family="ranking" /></span>
																<!-- The number is what this slot alone scores on its track (points.ts), so the
															     claim adds it: the plus says so, and the board shows the totals. No ordinal,
															     and no arrow: a sealed track makes a projection unreliable. A claimed tile
															     keeps its track word and no number, since its claim is no longer on offer. -->
																<span class="detail-track">
																	{#if expClaim}
																		{track || 'ANY TRACK'}
																	{:else}
																		{const points = $derived(pointsFor(c.suit, c.value, state))}
																		{#if points != null}<span class="detail-points">
																				+{points}
																			</span>{' '}{/if}{slotTrackWord(c.suit, state)}
																	{/if}
																</span>
															</div>
														{/each}
													</div>
													{#if !expClaim && isScreenTurn}
														<button
															type="button"
															class="action-btn primary"
															onclick={() => openClaimModal(sheet, expChoice)}
														>
															Claim this tile
														</button>
													{/if}
												</div>
											{/if}
										{/each}
									</div>
								</div>
							{/if}
						</section>
					{/each}
				</div>
			</div>
		</div>
		{@render whileYouWait()}
	{:else if mode === 'closing'}
		<ClosingStage
			{gameID}
			{scores}
			{players}
			bind:assets
			{currentPlayerID}
			{closingReady}
			{extraPeers}
			{sheets}
			{claims}
			{rankings}
			{laws}
			{rumors}
			{tonesSetCount}
			onReload={reload}
			{onResync}
			{onOpenTones}
			{onOpenRetinue}
			{onOpenLaws}
			{onOpenRumors}
		/>
	{/if}
</div>

{#if activeClaim}
	<ClaimChoiceModal
		{gameID}
		sheet={activeClaim.sheet}
		choice={activeClaim.choice}
		{cards}
		{assets}
		{players}
		{currentPlayerID}
		round={roundState.round}
		tileClaimedBy={claimMap.get(`${activeClaim.sheet.type}::${activeClaim.choice.id}`)?.player_id ?? null}
		onClose={() => (activeClaim = null)}
		onStale={reload}
		onSubmitted={onClaimSubmitted}
	/>
{/if}

<style>
	.prologue-view {
		position: relative;
		flex: 1;
		display: flex;
		flex-direction: column;
		/* The step heading above sits at the same 8px gutter from the sides and 12px
		   from this; the gap under it is the screen's own. */
		padding: var(--space-3) var(--layout-gutter) var(--space-4);
		gap: var(--space-5);
		overflow-y: auto;
		min-height: 0;
	}

	/* One screen is a few groups, and the space between them is the grouping: 24px
	   between a board, its rules and its choice, with the tighter gaps inside each
	   group. No group is boxed (a box marks a thing you can touch). */
	.choosing-stack {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		min-width: 0;
	}
	/* The status line sits close to the first list. */
	.choosing-stack > :global(.choice-status) {
		margin-bottom: calc(-1 * var(--space-2));
	}

	/* The viewer's own move below a copy: the heading, then the row, with a step's own gap. */
	.while-you-wait {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	/* A run of tappable rows (the rules, your standing; the marginalia nudge below a copy): each
	   draws its own line, so the list needs no frame. */
	.row-list {
		display: flex;
		flex-direction: column;
	}

	/* The three category rows are a list: a hairline between them, no gap. */
	.sheet-accordion {
		display: flex;
		flex-direction: column;
	}

	.sheet-panel {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	/* Title row (name · tracks · count · caret), then the description across the
	   full width beneath it. */
	.sheet-header {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto auto;
		grid-template-areas:
			'name tracks pips caret'
			'desc desc   desc desc';
		align-items: center;
		gap: var(--space-1) var(--space-2);
		/* A disclosure row (tapRow.css): no box or fill, and the line under it
		   moves under the open tiles. Taller than the shared floor: it carries a
		   description. */
		padding-block: var(--space-3);
	}
	/* The name and the category's own-asset value share the name column: the name keeps its place, and
	   the value sits beside it, small and secondary. */
	.sheet-heading {
		grid-area: name;
		display: flex;
		align-items: baseline;
		flex-wrap: nowrap;
		gap: var(--space-2);
		min-width: 0;
	}
	/* One line at 320: "Laws & Rumors" and its own-asset value fit the name column with 8px to spare. A wrapped
	   name would push the codes and the caret onto a second row. */
	.sheet-name {
		white-space: nowrap;
		color: var(--color-text-gold);
		font-size: var(--text-heading);
	}
	.sheet-desc {
		grid-area: desc;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.4;
	}
	/* Which tracks this category feeds: plain small capitals, "POW · KNO". */
	.sheet-tracks {
		grid-area: tracks;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		color: var(--color-text-secondary);
	}
	.track-sep {
		color: var(--color-text-secondary);
	}
	/* The choices you have spent on this category: the pips that have moved down
	   out of the status line. */
	.sheet-pips {
		grid-area: pips;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.sheet-caret {
		grid-area: caret;
		display: inline-flex;
	}

	/* The tiles are game pieces and keep their boxes; the panel around them is
	   not one (tapRow.css .disclosure-body: a line under it, nothing else).
	   Two columns at every width, set from TILE_COLS in the script (owner,
	   2026-12-07). From 360 to 440 every name and both slots fit on one line,
	   so every tile is one height; a third column left a tile 105px inside,
	   which wrapped half the names and stacked the slots. */
	.tile-grid {
		display: grid;
		grid-template-columns: repeat(var(--tile-cols), minmax(0, 1fr));
		gap: var(--space-2);
	}
	.choice-btn {
		text-align: left;
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border-piece);
		border-radius: var(--radius-piece);
		/* 8px all round, not 12 at the sides. At 360 a tile is 168px (the grid is the
		   344px content box, with the 8px screen gutter at each side), so 150px is left
		   inside at 8px (142 at 12px). Two POW take slots, 65px each with the holder's
		   shape, need 131px: 8px leaves 19px to spare where 12px would leave 11. 8px is
		   also what keeps "The Favored Heir" and its crown on one line at 360: 7px to
		   spare in Linux Chromium (the CI runner, which lays the name out about 1.4px
		   wider than macOS), where at 12px it would wrap. */
		padding: var(--space-2);
		font-size: var(--text-body);
		min-height: 64px;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		cursor: pointer;
		min-width: 0;
	}

	/* A claimed tile's name goes faint and says who has it: the claimer's shape and
	   name are in the note, so the tile needs no dimming and no edge bar. */
	.choice-btn.claimed .choice-name {
		color: var(--color-text-faint);
	}

	/* The tile you opened: the selected state, a 2px bright-gold border and no
	   fill. (Drawn as the 1px border plus a 1px inset ring, so the tile doesn't
	   change size when it opens.) */
	.choice-btn.expanded {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}
	.choice-btn:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	.choice-name {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		color: var(--color-text-gold);
		line-height: 1.2;
		word-break: break-word;
	}
	/* The two slots sit in two equal halves, so the second always starts at the
	   tile's middle and the codes line up in columns down the grid: a narrow code
	   (EST) changes nothing. No gap between the halves: they are 75px at 360, and
	   the widest slot, a POW you would take with its holder's shape, is 65px.
	   An ordinary slot is under 50px, so the space left in its half is the gap. A
	   cell never shrinks below its slot, so if a slot ever outgrows its half the
	   pair wraps instead of overflowing: `wrap` is the safety net, not the plan. */
	.choice-cards {
		display: flex;
		flex-wrap: wrap;
		row-gap: var(--space-1);
	}
	.slot-cell {
		display: flex;
		flex: 0 0 50%;
		min-width: max-content;
	}
	/* One line, always: "Claimed by" with a long claimer (a username can run to
	   20 characters, about 120px) would otherwise wrap and make the tile taller
	   than its row. The name ends in "…" instead (owner, 2026-12-07); the tile's
	   accessible name and its expansion still say it in full. */
	.choice-note {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
		white-space: nowrap;
		color: var(--color-text-faint);
		font-size: var(--text-label);
		line-height: 1.2;
	}
	/* Only the name's text is cut, as the table roster does; the name keeps its
	   look from inlineText.css. */
	.choice-note :global(.player-name-text) {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* The viewer's own name, as their claim lands (DECISIONS, "Motion", "Right after your own
	   move"). A fade, so reduced motion keeps it, at the reduced pace. */
	.choice-note.landing {
		animation: name-lands 200ms ease-out backwards;
	}
	@keyframes name-lands {
		from {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.choice-note.landing {
			animation-duration: 120ms;
		}
	}

	/* Tap-to-explore expansion. Spans the full row width and holds what claiming
	   the tile would do. It is a group, so it has no box: space, and a line under
	   it like a disclosure's body. */
	.choice-detail {
		grid-column: 1 / -1;
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding: var(--space-2) 0 var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}
	.detail-desc {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}
	.detail-claimed {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	.detail-cards {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	/* One row per card slot: type icon · what it does on the asset side · the podium and the
	   track on the ranking side. A take wears the take blue on its words, not a tinted box; a
	   slot with no asset draws the short dash in place of the icon. */
	.detail-card-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-1) 0;
		color: var(--color-text-secondary);
	}
	.detail-card-row.take .detail-card-text {
		color: var(--color-highlight);
	}
	.detail-card-text {
		flex: 1;
		min-width: 0;
		font-size: var(--text-small);
		line-height: 1.4;
		color: var(--color-text);
	}
	/* The track word, quiet and small — the row's subject is the asset, and the
	   track is the consequence. */
	.detail-podium {
		display: block;
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-text-secondary);
	}
	.detail-track {
		flex: none;
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
</style>
