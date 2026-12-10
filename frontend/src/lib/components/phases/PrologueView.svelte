<!-- PrologueView.svelte
  Structured prologue (Phase 4b). Modes driven by game.prologue_ranking_step:

    null               →  choosing: pick boxes from the three sheets; cards
                          make-or-take
    declare_X          →  ANY-card declaration for the current track (the server
                          still spells the step "declare_" + track, and the API
                          still calls the cards hearts — see HandStrip)
    place_set_asides_X →  the top-ranked player orders the players who put no
                          cards on the track (the server's step name; the screen
                          says "order the unranked players")
    closing            →  get ready for the Main Event: name your main character,
                          ≤3p create an extra peer, then ready up. All-ready
                          auto-advances to the main event.

  ONE HEADING PER SCREEN. This view draws none of its own for the step. (Under a watcher's copy the
  viewer's own marginalia move gets the "While you wait" heading below the copy, as every optional move
  does: a StepHeading, drawn by the shared component, not a heading element here.) The table page draws the who-line
  and the step heading above every phase, from the `waitingOn` state this view
  writes (prologueWaitingOn below): "Choose a tile", "Spend ANY cards on Power",
  "Order the unranked players on Power", "Get ready for the Main Event". The title
  bar names the stage ("Prologue · Power ranking"), so nothing in here says the
  stage or whose move it is again. Each screen is ordered by its decision: the
  board and the rules (as shut disclosures) first, then the choice and its main
  button (docs/STYLE_GUIDE.md, "The Prologue").
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/doneButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/trackCode.css';
	import '#lib/components/shared/choicePip.css';
	import '#lib/components/shared/jumpPulse.css';
	import {
		getPrologueSheets,
		getPrologueCards,
		placePrologueSetAsides,
		listAssets,
		getPrologueRankingState,
		commitTrackHearts,
		setPrologueDone,
	} from '#lib/api/index.js';
	import type {
		Game,
		Player,
		Asset,
		Ranking,
		RankingCategory,
		PrologueSheet,
		PrologueClaim,
		PlayerCardRow,
		PrologueSheetType,
		CommittedHeart,
		TrackDone,
		PrologueTrack,
		ExtraPeer,
		ClosingReady,
		Law,
		Rumor,
	} from '#lib/api/index.js';
	import { onMount, onDestroy, tick, untrack } from 'svelte';
	import ClaimChoiceModal from './ClaimChoiceModal.svelte';
	import TrackBoard from './prologue/TrackBoard.svelte';
	import HandStrip from './prologue/HandStrip.svelte';
	import SetAsidePlacer from './prologue/SetAsidePlacer.svelte';
	import ClosingStage from './prologue/ClosingStage.svelte';
	import TileSlot from './prologue/TileSlot.svelte';
	import ChoiceStatus from './prologue/ChoiceStatus.svelte';
	import { prologueCopyOf } from '#lib/prologue/claimGate.js';
	import StandingStrip from './prologue/StandingStrip.svelte';
	import PrologueHelp from './prologue/PrologueHelp.svelte';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import MarginaliaRow from './prologue/MarginaliaRow.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import '#lib/components/shared/tapRow.css';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import WeightMeter from '#lib/components/shared/WeightMeter.svelte';
	import {
		computeBrightHearts,
		computeFinalSlots,
		placeableHeartCount,
		resolvedTracksAt,
	} from '#lib/prologue/refund.js';
	import {
		cardHoldStates,
		cardHolders,
		anySlotCount,
		labelForTrack,
		sheetTrackProfile,
		spentByCategory,
		stealPreview,
		trackCode,
		trackLabel,
		assetTypeLabel,
		assetTypeFor,
		type SlotOutcome,
	} from '#lib/prologue/choosing.js';
	import { notReadyPlayerIDs } from '#lib/prologue/closing.js';
	import { reseedOrdering, type OrderingDraft } from '#lib/prologue/ordering.js';
	import {
		applyCards,
		applyClaim,
		hasRoundState,
		isApplicableClaim,
		newerRoundState,
		type PrologueClaimOutcome,
		type PrologueRoundState,
	} from '#lib/prologue/claimApply.js';
	import { isNeedlesslyAtRisk } from '#lib/assetRisk.js';
	import type { WaitingOnState, Waitee } from '#lib/waitingOn.js';
	import { stepHeading, whileYouWaitHeading } from '#lib/stepHeading.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import { MARGINALIA_STEP_LABEL } from '#lib/prologue/ownMove.js';
	import { copyGuard } from '#lib/copyGuard.js';
	import CrownGlyph from '../CrownGlyph.svelte';
	import type { CrownMark } from '#lib/succession.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	/** What reload() fetches, as one object: the seed a test passes (see `snapshot`). */
	interface PrologueSnapshot {
		sheets: PrologueSheet[];
		claims: PrologueClaim[];
		cards: PlayerCardRow[];
		/** The players with no claim yet in the open round (the choosing is three rounds, everyone
		 *  claiming at once). Empty once the choosing is over. */
		claimantIDs: number[];
		/** The open round, 1–3. Defaults to 1; 0 when the choosing is over. */
		round?: number;
		committed?: CommittedHeart[];
		done?: TrackDone[];
		extraPeers?: ExtraPeer[];
		closingReady?: ClosingReady[];
	}

	interface Props {
		gameID: string;
		game: Game;
		players: Player[];
		assets: Asset[];
		rankings: Ranking[];
		currentPlayerID: number | null;
		waitingOn: WaitingOnState;
		/** True while this view draws a faded copy of another player's screen (choosing and ordering,
		 *  the two steps the game waits on one player for). The table page fades the step heading with
		 *  it, so the heading and the copy always switch together. Never true for declare or closing:
		 *  there a player who is done keeps their own screen. */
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
		/** The round state a claim's own reply carries, for the page's title bar: the claimer's
		 *  screen has it before the socket echo does, and a dropped socket would lose the echo. */
		onRoundState?: (state: PrologueRoundState) => void;
		onOpenTones?: () => void;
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
		onRoundState,
		onOpenTones,
		onOpenRetinue,
		onOpenLaws,
		onOpenRumors,
	}: Props = $props();

	// ── Loaded reference data ────────────────────────────────────────────────
	let sheets = $state<PrologueSheet[]>([]);
	let claims = $state<PrologueClaim[]>([]);
	let cards = $state<PlayerCardRow[]>([]);
	// The choosing is three rounds in which everyone claims at once: `claimant_ids` are the players
	// with no claim yet in the open round (a player who has claimed waits, as a watcher, until the
	// last one has), `round` is that round. Held as one value so a stale snapshot is dropped whole.
	let roundState = $state<PrologueRoundState>({ round: 0, claimant_ids: [], claims_made: 0 });
	let committed = $state<CommittedHeart[]>([]);
	let doneFlags = $state<TrackDone[]>([]);
	let extraPeers = $state<ExtraPeer[]>([]);
	let closingReady = $state<ClosingReady[]>([]);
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
		roundState = {
			round: snapshot.round ?? (snapshot.claimantIDs.length > 0 ? 1 : 0),
			claimant_ids: snapshot.claimantIDs,
			claims_made: snapshot.claims.length,
		};
		committed = snapshot.committed ?? [];
		doneFlags = snapshot.done ?? [];
		extraPeers = snapshot.extraPeers ?? [];
		closingReady = snapshot.closingReady ?? [];
		loading = false;
	});

	async function reload() {
		try {
			const [s, c, st] = await Promise.all([
				getPrologueSheets(gameID),
				getPrologueCards(gameID),
				getPrologueRankingState(gameID),
			]);
			sheets = s.sheets;
			// The claims, the round state and the hands are one picture of the table at the moment the
			// server answered, and a response that lands after a newer claim event must not roll any of
			// them back. The same comparison (claims_made, which only grows) gates all three, so they
			// never disagree about how many claims there are. An equal count is taken: the same moment.
			if (s.claims_made >= roundState.claims_made) {
				claims = s.claims;
				roundState = { round: s.round, claimant_ids: s.claimant_ids, claims_made: s.claims_made };
				cards = c.cards;
			}
			committed = st.committed;
			doneFlags = st.done;
			extraPeers = st.extra_peers;
			closingReady = st.closing_ready;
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
			sheet_type: d.sheet_type,
			tile_id: d.tile_id,
			player_id: d.player_id,
			turn_number: d.turn_number,
		});
		cards = applyCards(cards, d.cards);
		if (hasRoundState(d)) {
			roundState = newerRoundState(roundState, d);
			onRoundState?.({ round: d.round, claimant_ids: d.claimant_ids, claims_made: d.claims_made });
		}
		return true;
	}

	function onChoiceClaimed(e: Event) {
		if (!applyClaimOutcome((e as CustomEvent<unknown>).detail)) void reload(); // catches its own errors
	}

	function onTurnAdvanced(e: Event) {
		const d = (e as CustomEvent<unknown>).detail;
		if (!hasRoundState(d)) {
			void reload(); // catches its own errors
			return;
		}
		roundState = newerRoundState(roundState, d);
	}

	/**
	 * Rebuild the CommittedHeart rows for one player+track from a card-id list.
	 *
	 * The WS payload carries ids only, but every player's cards are already on
	 * this client (getPrologueCards returns the whole table), so value and suit
	 * are a local lookup rather than a fetch. Returns null if any id is
	 * unknown — the caller then falls back to reload(), so a card we somehow
	 * haven't seen degrades to the old behaviour instead of silently dropping
	 * a commitment out of the projection.
	 */
	function heartsFrom(playerID: number, track: PrologueTrack, cardIDs: number[]): CommittedHeart[] | null {
		const out: CommittedHeart[] = [];
		for (const id of cardIDs) {
			const c = cards.find((x) => x.id === id);
			if (!c) return null;
			out.push({
				player_id: playerID,
				track,
				card_id: id,
				value: c.card_value,
				suit: 'H',
			});
		}
		return out;
	}

	/** Replace one player's committed set for one track. The server's payload
	 *  is a full replacement for exactly that slice, so this is a whole-slice
	 *  swap rather than a merge — no duplicate-row risk. */
	function applyCommitted(playerID: number, track: PrologueTrack, cardIDs: number[]): boolean {
		const rows = heartsFrom(playerID, track, cardIDs);
		if (!rows) return false;
		committed = [...committed.filter((h) => !(h.player_id === playerID && h.track === track)), ...rows];
		return true;
	}

	function setDoneFlag(playerID: number, track: PrologueTrack, done: boolean) {
		doneFlags = [
			...doneFlags.filter((d) => !(d.player_id === playerID && d.track === track)),
			{ player_id: playerID, track, done },
		];
	}

	/**
	 * The two events a tap produces, applied in place instead of refetched.
	 *
	 * One tap used to cost SEVEN requests: the POST, then a reload() for
	 * `committed_hearts_changed` and another for the `done_changed` the same
	 * handler emits — three GETs each. Nothing about the hand changed until the
	 * last of them landed, which on localhost is invisible and in production
	 * (~105ms RTT, ~25ms per DB hop) is most of half a second of a card sitting
	 * there looking untapped.
	 *
	 * Both payloads are complete for the slice they describe
	 * (PrologueCommittedHeartsChangedPayload documents CardIDs as "the player's
	 * full committed-card list for the given track after the change"), so
	 * neither needs the server asked again. This is the saving for EVERY
	 * connected client, not just the one who tapped.
	 */
	function onCommittedHeartsChanged(e: Event) {
		const d = (e as CustomEvent<{ player_id: number; track: PrologueTrack; card_ids: number[] }>).detail;
		if (!d || !applyCommitted(d.player_id, d.track, d.card_ids ?? [])) void reload(); // catches its own errors
	}

	function onDoneChanged(e: Event) {
		const d = (e as CustomEvent<{ player_id: number; track: PrologueTrack; done: boolean }>).detail;
		if (!d) {
			void reload(); // catches its own errors
			return;
		}
		setDoneFlag(d.player_id, d.track, d.done);
	}

	onMount(() => {
		window.addEventListener('uneasy:prologue.choice_claimed', onChoiceClaimed);
		window.addEventListener('uneasy:prologue.turn_advanced', onTurnAdvanced);
		window.addEventListener('uneasy:prologue.ranking_step_changed', onStepChanged);
		window.addEventListener('uneasy:prologue.track_ranked', onStepChanged);
		window.addEventListener('uneasy:prologue.set_asides_placed', onStepChanged);
		window.addEventListener('uneasy:prologue.committed_hearts_changed', onCommittedHeartsChanged);
		window.addEventListener('uneasy:prologue.done_changed', onDoneChanged);
		window.addEventListener('uneasy:prologue.extra_peer_created', onClaimEvent);
		window.addEventListener('uneasy:prologue.closing_ready_changed', onClaimEvent);
	});
	onDestroy(() => {
		window.removeEventListener('uneasy:prologue.choice_claimed', onChoiceClaimed);
		window.removeEventListener('uneasy:prologue.turn_advanced', onTurnAdvanced);
		window.removeEventListener('uneasy:prologue.ranking_step_changed', onStepChanged);
		window.removeEventListener('uneasy:prologue.track_ranked', onStepChanged);
		window.removeEventListener('uneasy:prologue.set_asides_placed', onStepChanged);
		window.removeEventListener('uneasy:prologue.committed_hearts_changed', onCommittedHeartsChanged);
		window.removeEventListener('uneasy:prologue.done_changed', onDoneChanged);
		window.removeEventListener('uneasy:prologue.extra_peer_created', onClaimEvent);
		window.removeEventListener('uneasy:prologue.closing_ready_changed', onClaimEvent);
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

	// ── My hand ──────────────────────────────────────────────────────────────
	// The screen player's hand: the viewer's own, or the copy's (declare draws a copy for a viewer with no ANY card).
	const myCards = $derived.by(() => cards.filter((c) => c.player_id === screenPlayerID));

	// (No suitColor any more: suits have left the game UI entirely — Round 2
	// decision 1 for the choosing view, and the owner's Session 3 ruling on the
	// open question for the ranking and the declare step. Nothing anywhere
	// draws a card face now; SuitGlyph and cardGlyph.css are deleted.)

	// (The per-player "Hands" grid is gone, Round 2 §1f: it duplicated the
	// TrackBoard, which already shows every player's cards by track. The one
	// thing it added was heart visibility, which the standing strip's
	// "ANY n in hand" line now carries for the viewer.)

	// ── Choosing accordion (PROLOGUE_CHOOSING_REDESIGN_PLAN.md S1) ───────────
	// Character-facing panel copy, keyed by the stable sheet type rather than
	// the presentational display_name.
	const SHEET_DESCRIPTIONS: Record<PrologueSheetType, string> = {
		titles:
			'Who are you at court? Claim a station and gain an artifact of office. The title goes on your main character.',
		hailing_from: 'Where do you come from? Describe your homeland and gain a holding there.',
		laws_rumors:
			'What do people whisper, or decree? Put a law or rumor on the public record and gain the resource it grants you.',
	};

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
	// round: make, take or ANY (choosing.ts, slotOutcome). A card the screen player already holds, or
	// that was made or moved this round, is an ANY, and the tile says so at a glance rather than only
	// inside the expansion.
	const cardStates = $derived.by(() => cardHoldStates(cards, screenPlayerID, roundState.round));
	function stateOf(suit: string, value: string): SlotOutcome {
		return cardStates.get(`${suit}::${value}`) ?? 'make';
	}

	// Whose asset a take would come out of — the take chip's corner dot wears
	// that player's own colour, so "from whom" survives the scan without the
	// name (which is in the expansion). Absent for a fresh card.
	const holders = $derived(cardHolders(cards));
	function holderOf(suit: string, value: string): number | undefined {
		return holders.get(`${suit}::${value}`);
	}

	// (The weight meter is shared/WeightMeter.svelte since Session 3a — the
	// TrackBoard draws the identical object for every card on a track now that
	// suits have left the ranking too.)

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
	// There is no hold on your own screen. The claim passes the turn, and the next screen you see is
	// the faded copy of the next player's (owner, 2026-12-08, "Watching and handing off"): that switch
	// is the "your part is done" moment, and chat says what the claim did.
	let viewEl = $state<HTMLDivElement | null>(null);
	/** True from the moment the claim modal's POST returns until its reply is applied: the refetch
	 *  path awaits in between. The modal (`activeClaim`) covers the POST before it. Together they keep
	 *  the claimer's own screen across the socket echo, which can land before the HTTP reply and has
	 *  already passed the turn on, so the copy starts once, when the claim has landed and the turn has
	 *  passed, and never flashes up under the open modal. */
	let claimLanding = $state(false);

	async function onClaimSubmitted(outcome: PrologueClaimOutcome) {
		claimLanding = true;
		activeClaim = null;
		actionError = '';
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
		}
	}

	// ── Hearts declaration (max-commitment model) ────────────────────────────
	// (No `savingHearts`: card taps apply locally and sync behind the user, so
	// there is no in-flight state for the hand to render. `savingDone` stays —
	// the last Done press resolves the whole track server-side, which is not a
	// local computation, so that button does still wait.)
	let savingDone = $state(false);

	// The next four read the SCREEN player (the viewer's own, or the copy's): what the declare screen draws.
	const myCommittedOnTrack = $derived.by(() => {
		const t = currentTrack;
		if (!t || screenPlayerID == null) return [] as number[];
		return committed.filter((h) => h.player_id === screenPlayerID && h.track === t).map((h) => h.card_id);
	});

	const allPlayerIDs = $derived(players.map((p) => p.id));

	const brightForViewer = $derived.by(() => {
		const t = currentTrack;
		if (!t || screenPlayerID == null) return new Set<number>();
		const all = computeBrightHearts(t as PrologueTrack, allPlayerIDs, cards, committed);
		return all.get(screenPlayerID) ?? new Set<number>();
	});

	// Tracks already finalized — anything before the current declare/place
	// step is locked. Hearts committed there cannot be retracted. Derived
	// through refund.ts so it shares one rule with placeableHeartCount and
	// with the server's gamepkg.TrackResolved.
	const resolvedTracks = $derived(resolvedTracksAt(game.prologue_ranking_step ?? ''));

	const myDoneOnTrack = $derived.by(() => {
		const t = currentTrack;
		if (!t || screenPlayerID == null) return false;
		return doneFlags.some((d) => d.player_id === screenPlayerID && d.track === t && d.done);
	});

	/** ANY cards the viewer could still put on the live track — held, and not
	 *  already locked into a track that has resolved. Mirrors HandStrip's own
	 *  availability rule; both read the same `committed` rows. Zero means the
	 *  step holds no move for them at all, and the server stops waiting on
	 *  them (see placeableHeartCount / game.PlaceableHeartCount). */
	const myPlaceableCount = $derived.by(() => {
		const t = currentTrack;
		if (!t || screenPlayerID == null) return 0;
		return placeableHeartCount(screenPlayerID, t as PrologueTrack, game.prologue_ranking_step ?? '', cards, committed);
	});
	/** The same count for the VIEWER, whoever's screen is drawn: what decides whether declare is a copy for them. */
	const viewerPlaceableCount = $derived.by(() => {
		const t = currentTrack;
		if (!t || currentPlayerID == null) return 0;
		return placeableHeartCount(currentPlayerID, t as PrologueTrack, game.prologue_ranking_step ?? '', cards, committed);
	});

	/**
	 * Whether "I'm done" is the action this screen is about, and so earns the
	 * gold fill. True once the viewer has a card on this track: they've made
	 * their declaration and the button is how they submit it. False while
	 * there are untouched cards in hand — see the button's own comment.
	 *
	 * (No `myPlaceableCount === 0` arm any more. It used to make the button
	 * primary for a player with nothing to spend, on the grounds that Done was
	 * then their only move; it isn't a move at all now — that player gets a
	 * status line instead and the button doesn't render.)
	 */
	const doneIsThePoint = $derived(myCommittedOnTrack.length > 0 || myDoneOnTrack);

	/**
	 * Done flags as the SERVER acts on them: a player with no ANY card left to
	 * place has nothing to commit and nothing to retract, so the server counts
	 * them done without a tap (allPlayersDoneForTrack) and never waits on them.
	 * Everything that displays done state or derives who's blocking must read
	 * this rather than the raw rows, or an auto-done player shows up as the one
	 * holding the table up.
	 *
	 * Synthesized only during a declare step: elsewhere the flags are either
	 * meaningless (resolution clears them) or nobody's turn to spend.
	 */
	const effectiveDoneFlags = $derived.by<TrackDone[]>(() => {
		const t = currentTrack;
		const step = game.prologue_ranking_step ?? '';
		if (!t || !step.startsWith('declare_')) return doneFlags;
		const auto = players
			.filter(
				(p) =>
					placeableHeartCount(p.id, t as PrologueTrack, step, cards, committed) === 0 &&
					!doneFlags.some((d) => d.player_id === p.id && d.track === t && d.done),
			)
			.map<TrackDone>((p) => ({ player_id: p.id, track: t as PrologueTrack, done: true }));
		return auto.length === 0 ? doneFlags : [...doneFlags, ...auto];
	});

	/**
	 * The viewer's projected slot on the live track. The declare step's one
	 * consequence: a tap here can move you past another player, and until now
	 * that showed up as two board rows silently swapping while your eye was on
	 * the hand. Watched rather than returned from the commit call, so the beat
	 * also fires when someone ELSE's commitment moves you — which is the case
	 * you most need to notice in async play.
	 */
	const myActiveSlot = $derived.by(() => {
		const t = currentTrack;
		if (!t || currentPlayerID == null) return null;
		return computeFinalSlots(t as PrologueTrack, allPlayerIDs, cards, committed).get(currentPlayerID) ?? null;
	});

	/** Plain `let`, not `$state`: the effect below writes it, and a reactive
	 *  write would re-run the effect that just wrote it. `undefined` means "no
	 *  baseline yet", which is why it isn't merely `null`. */
	let lastPulsedSlot: number | null | undefined = undefined;

	/** Flash the viewer's own row where it now sits. No scroll — the board is
	 *  directly above the hand, and yanking the page on another player's action
	 *  would be hostile. jumpPulse.css no-ops under `prefers-reduced-motion`. */
	function pulseTrackRow(track: RankingCategory, playerID: number) {
		const el = viewEl?.querySelector<HTMLElement>(`[data-track-row="${track}:${playerID}"]`);
		if (!el) return;
		// Removed then re-applied after a forced reflow, so two moves in quick
		// succession restart the animation instead of the second being ignored.
		el.classList.remove('jump-pulse');
		void el.offsetWidth;
		el.classList.add('jump-pulse');
		setTimeout(() => el.classList.remove('jump-pulse'), 800);
	}

	$effect(() => {
		const t = currentTrack;
		const slot = myActiveSlot;
		if (t == null || currentPlayerID == null) {
			// Between tracks: drop the baseline so arriving on the next track
			// doesn't read its opening slot as a move.
			lastPulsedSlot = undefined;
			return;
		}
		if (lastPulsedSlot === undefined) {
			lastPulsedSlot = slot;
			return;
		}
		if (slot === lastPulsedSlot) return;
		lastPulsedSlot = slot;
		if (slot != null) pulseTrackRow(t, currentPlayerID);
	});

	/**
	 * Push the viewer's current committed set for a track to the server.
	 *
	 * Coalescing, not serialising. The endpoint is a full replace, and the
	 * desired state is always "whatever `committed` says right now" — so a
	 * second tap never has to wait for the first request to land, it just marks
	 * the track dirty again and the loop below picks up the newer state on its
	 * next pass. That is what lets the busy gate come off the hand: the old
	 * code took `savingHearts` as a lock and dropped any tap that arrived
	 * during the round trip, which in production was most of half a second per
	 * card.
	 *
	 * Failure recovery is a reload rather than a rollback to a snapshot: with
	 * coalescing there is no single "before" to go back to, and the server is
	 * authoritative anyway.
	 */
	let dirtyTrack: PrologueTrack | null = null;
	let flushingHearts = false;

	async function flushCommittedHearts() {
		if (flushingHearts) return;
		flushingHearts = true;
		try {
			while (dirtyTrack != null) {
				const track = dirtyTrack;
				dirtyTrack = null;
				const next = committed
					.filter((h) => h.player_id === currentPlayerID && h.track === track)
					.map((h) => h.card_id);
				await commitTrackHearts(gameID, track, next);
			}
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Could not update your cards.';
			dirtyTrack = null;
			// Server rejected — our view of the step may be stale. Pull fresh
			// state so the UI catches up.
			onResync?.();
			void reload(); // catches its own errors
		} finally {
			flushingHearts = false;
		}
	}

	/**
	 * Tap handler. Applies the change locally FIRST, then syncs.
	 *
	 * The card used to change only once the POST, a WebSocket round trip and
	 * three follow-up GETs had all completed — seven requests deep. Every fact
	 * the tap changes (which cards sit on the track, which of them are doing
	 * work, where that puts you on the board) is computed client-side from
	 * `committed` by refund.ts, which the server runs the same way at
	 * resolution. So the tap can land at frame rate and the network can catch
	 * up behind it; this is what PROLOGUE_RANKING_UI_PLAN.md meant by "computed
	 * client-side for instant visual feedback ... and validated server-side on
	 * every WS broadcast so all clients agree". Only the wiring was missing.
	 */
	function commitOrRetract(cardID: number, retract: boolean) {
		// A copy commits nothing, whatever it shows (the belt over copyGuard).
		if (copy || !currentTrack || currentPlayerID == null) return;
		const track = currentTrack as PrologueTrack;
		const card = cards.find((c) => c.id === cardID);
		if (!card) return;
		actionError = '';

		committed = retract
			? committed.filter((h) => !(h.card_id === cardID && h.player_id === currentPlayerID))
			: [
					...committed.filter((h) => !(h.card_id === cardID && h.player_id === currentPlayerID)),
					{
						player_id: currentPlayerID,
						track,
						card_id: cardID,
						value: card.card_value,
						suit: 'H',
					},
				];
		// The server clears your done flag on any commit (it broadcasts
		// done_changed:false alongside). Mirror it locally so the button below
		// doesn't sit on "Done ✓" for a round trip after you've changed your mind.
		setDoneFlag(currentPlayerID, track, false);

		dirtyTrack = track;
		void flushCommittedHearts();
	}

	/** Same optimistic treatment as a card tap, for the same reason — the
	 *  button's own label is driven by `myDoneOnTrack`, so waiting on the round
	 *  trip left it reading "I'm done" after you had pressed it. The last
	 *  player's press also resolves the track server-side, and THAT arrives as
	 *  track_ranked / ranking_step_changed, which still reload() — a resolution
	 *  rewrites rankings, refunds and the step, none of which is derivable
	 *  here. */
	async function toggleDone() {
		if (copy || savingDone || !currentTrack || currentPlayerID == null) return;
		const track = currentTrack as PrologueTrack;
		const next = !myDoneOnTrack;
		savingDone = true;
		actionError = '';
		setDoneFlag(currentPlayerID, track, next);
		try {
			await setPrologueDone(gameID, track, next);
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Could not update done.';
			onResync?.();
			void reload(); // catches its own errors
		} finally {
			savingDone = false;
		}
	}

	// ── Place set-asides ─────────────────────────────────────────────────────
	const currentTrack = $derived.by(() => {
		const step = game.prologue_ranking_step;
		if (!step) return null;
		if (step.includes('power')) return 'power' as RankingCategory;
		if (step.includes('knowledge')) return 'knowledge' as RankingCategory;
		if (step.includes('esteem')) return 'esteem' as RankingCategory;
		return null;
	});

	const setAsidePlayers = $derived.by(() => {
		const t = currentTrack;
		if (!t) return [];
		const ranked = new Set(rankings.filter((r) => r.category === t && r.player_id != null).map((r) => r.player_id));
		return players.filter((p) => !ranked.has(p.id)).map((p) => p.id);
	});

	// The player at the top of the current track: the highest-status *real*
	// player, i.e. the lowest-numbered rank with a non-dummy player. Can't assume
	// rank 1 — in 2–3 player games dummy tokens occupy rank 1, so the top player
	// sits at rank 2. Mirrors the backend's PlaceSetAsides auth check.
	const topTrackPlayerID = $derived.by(() => {
		const t = currentTrack;
		if (!t) return null;
		const real = rankings.filter((r) => r.category === t && r.player_id != null);
		if (real.length === 0) return null;
		return real.reduce((top, r) => (r.rank < top.rank ? r : top)).player_id ?? null;
	});

	const isScreenTurnForSetAsides = $derived.by(() => topTrackPlayerID != null && topTrackPlayerID === screenPlayerID);

	// The top player's draft order. Seeded again only when the track or the set of
	// players being ordered changes (prologue/ordering.ts), never because `players`
	// or `rankings` was reassigned by a resync: that reset the draft mid-move and
	// the board's dashed outlines snapped back.
	// Seeded here as well as by the effect, so the first paint already draws the list (a server
	// render runs no effects, and a screen that arrives mid-step shouldn't flash without it).
	let orderingDraft: OrderingDraft | null = untrack(() => reseedOrdering(null, currentTrack, setAsidePlayers));
	let setAsideOrdering = $state<number[]>(untrack(() => [...orderingDraft!.order]));
	$effect(() => {
		const next = reseedOrdering(orderingDraft, currentTrack, setAsidePlayers);
		if (next === orderingDraft) return;
		orderingDraft = next;
		setAsideOrdering = [...next.order];
	});

	const setAsideOpenRanks = $derived.by(() => {
		const t = currentTrack;
		if (!t) return [];
		const taken = new Set(rankings.filter((r) => r.category === t).map((r) => r.rank));
		const dummies = (() => {
			switch (players.length) {
				case 4:
					return new Set([3]);
				case 3:
					return new Set([1, 5]);
				case 2:
					return new Set([1, 3, 5]);
				default:
					return new Set<number>();
			}
		})();
		const out: number[] = [];
		for (let r = 1; r <= 5; r++) {
			if (!taken.has(r) && !dummies.has(r)) out.push(r);
		}
		return out;
	});

	let placing = $state(false);
	async function submitSetAsides() {
		// A copy confirms nothing, whatever it shows (the belt over copyGuard).
		if (copy || placing) return;
		placing = true;
		actionError = '';
		try {
			await placePrologueSetAsides(gameID, setAsideOrdering);
		} catch {
			// The owner's wording, whatever the cause. The server's own message is
			// not shown because it uses the retired noun ("set-aside"), which would
			// bring it back onto the screen.
			actionError = "Couldn't save the order.";
		} finally {
			placing = false;
		}
	}

	// ── Phase classification ─────────────────────────────────────────────────
	type Mode = 'choosing' | 'declare' | 'place' | 'closing';
	const mode = $derived.by<Mode>(() => {
		const step = game.prologue_ranking_step;
		if (!step) return 'choosing';
		if (step.startsWith('declare_')) return 'declare';
		if (step.startsWith('place_set_asides_')) return 'place';
		return 'closing';
	});

	// ── Waiting-on derivation ────────────────────────────────────────────────
	// Mode → who's blocking + what they're doing. Returns empty waitees when
	// everyone has finished the current step (the prologue view falls back to
	// its own "everyone finished" copy in that case).
	const prologueWaitingOn = $derived.by<WaitingOnState>(() => {
		if (loading) return { waitees: [] };
		if (mode === 'choosing') {
			if (roundState.claimant_ids.length === 0) return { waitees: [] };
			// The step alone: the page's heading capitalises it. The round is the title bar's
			// ("Prologue · Round 2"), and the status line states the ask and nothing else.
			return {
				// Everyone with no claim yet in the open round, in join order. Named one by one even
				// when it is the whole table: the copy follows the first of them, and a viewer who is
				// none of them (a spectator) is not told it is their move.
				waitees: roundState.claimant_ids.map<Waitee>((id) => ({ kind: 'player', playerID: id })),
				stepLabel: 'choose a tile',
			};
		}
		if (mode === 'declare') {
			const t = currentTrack;
			if (!t) return { waitees: [] };
			// effectiveDoneFlags, not the raw rows: a player with no ANY card
			// left to place is not being waited on — the server won't wait for
			// their tap either.
			const notDone = players
				.filter((p) => !effectiveDoneFlags.some((d) => d.player_id === p.id && d.track === t && d.done))
				.map<Waitee>((p) => ({ kind: 'player', playerID: p.id }));
			if (notDone.length === 0) return { waitees: [] };
			const waitees: Waitee[] = notDone.length === players.length ? [{ kind: 'everyone' }] : notDone;
			// The verb and the track, each track in turn. (The stage is the title
			// bar's: "Prologue · Power ranking".)
			return {
				waitees,
				stepLabel: `spend ANY cards on ${labelForTrack(t as PrologueTrack)}`,
			};
		}
		if (mode === 'place') {
			if (topTrackPlayerID == null) return { waitees: [] };
			return {
				waitees: [{ kind: 'player', playerID: topTrackPlayerID }],
				// "Order", not "rank": their ranks are already fixed at the foot of
				// the track, and "rank" is the noun on the board beside it.
				stepLabel: `order the unranked players on ${currentTrack ? labelForTrack(currentTrack as PrologueTrack) : 'the track'}`,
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
	// Choosing a tile and ordering the unranked players each wait on ONE player. That player sees
	// their own live screen; everyone else, spectators included, sees a grey, inert copy of it,
	// drawn AS them: their pips, their hand's hold states, their "you" words, their gold button,
	// all greyed out. `currentPlayerID` is only the real viewer from here on: their own optional
	// move under the copy, and anything that sends a request.
	//
	// Declare and closing are not copy steps. A player whose done toggle can still be undone keeps
	// their own live screen (round 16: "done but still changeable"), so every player there has one.
	//
	// The copy starts the moment the viewer's own claim has passed the turn: no hold on their own
	// screen (owner, 2026-12-08). The one exception is while the claim is still landing: the modal is
	// open (`activeClaim`) or its reply is being applied (`claimLanding`), and the socket echo that
	// passes the turn on can arrive first, so without these the claimer's screen would flash grey
	// under their own modal, then gold. With them the copy starts exactly once, whichever of the echo
	// and the reply arrives first.
	const heading = $derived(stepHeading(prologueWaitingOn, currentPlayerID, players));
	// Declare is a copy only for a viewer with nothing to do on this track: no ANY card to place, so the server
	// counts them done without a tap and the hand's own sentence says there is no move (owner, 2026-12-08). They
	// see the first player still owing, drawn as them. A player who tapped "Done" keeps their own screen: they
	// can still undo it. Keyed on the card count and not on the done flag, or that player would get the copy.
	const copyStep = $derived(
		mode === 'choosing' || mode === 'place' || (mode === 'declare' && viewerPlaceableCount === 0),
	);
	const copyOf = $derived(prologueCopyOf({ copyStep, claimOpen: activeClaim != null, claimLanding, heading }));
	const copy = $derived(copyOf != null);
	const screenPlayerID = $derived(copyOf ?? currentPlayerID);
	$effect(() => {
		watchingCopy = copy;
	});
</script>

<!-- One slot per card (TileSlot), on an unclaimed tile only: a claimed tile shows
     who claimed it in the slots' place. -->
{#snippet cardChip(card: { suit: string; value: string })}
	{@const hold = stateOf(card.suit, card.value)}
	{@const holderID = holderOf(card.suit, card.value)}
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
		<!-- Ordered by the decision (a choice of tile): the status (how many tiles
		     are claimed, how many choices you hold), then what you need in order to
		     choose — the rules and where you stand, as disclosures — then the three
		     categories, which are the choice. -->
		<div data-watching={copy} use:copyGuard={copy}>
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
						<PrologueHelp variant="choosing" />
					</HelpDisclosure>

					<StandingStrip
						{players}
						{cards}
						{rankings}
						{committed}
						doneFlags={effectiveDoneFlags}
						currentPlayerID={screenPlayerID}
					/>
				</div>

				<div class="sheet-accordion">
					{#each sheets as sheet (sheet.type)}
						{@const isOpen = openSheets.has(sheet.type)}
						{@const profile = sheetTrackProfile(sheet)}
						{@const spentHere = spent.bySheet.get(sheet.type) ?? 0}
						<section class="sheet-panel disclosure" class:open={isOpen} class:has-body={isOpen}>
							<button
								type="button"
								class="tap-row sheet-header"
								aria-expanded={isOpen}
								aria-controls={isOpen ? `sheet-body-${sheet.type}` : undefined}
								onclick={(e: MouseEvent) => toggleSheetPanel(sheet.type, e.currentTarget as HTMLButtonElement)}
							>
								<span class="sheet-name">{sheet.display_name}</span>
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
										aria-label={`${spentHere} of your three choices spent on ${sheet.display_name}`}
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
								{@const expandedIndex = sheet.choices.findIndex((c) => `${sheet.type}::${c.id}` === expandedBox)}
								{@const rowEnd =
									expandedIndex === -1
										? -1
										: Math.min(
												Math.floor(expandedIndex / TILE_COLS) * TILE_COLS + TILE_COLS - 1,
												sheet.choices.length - 1,
											)}
								<div
									class="sheet-body disclosure-body"
									id={`sheet-body-${sheet.type}`}
									role="region"
									aria-label={sheet.display_name}
								>
									<div class="tile-grid" style:--tile-cols={TILE_COLS}>
										{#each sheet.choices as choice, i (choice.id)}
											{@const existingClaim = claimMap.get(`${sheet.type}::${choice.id}`)}
											{@const boxKey = `${sheet.type}::${choice.id}`}
											{@const isExpanded = expandedBox === boxKey}
											{@const tileID = `choice-${sheet.type}-${choice.id}`}
											{@const anySlots = anySlotCount(choice, cardStates)}
											<button
												type="button"
												id={tileID}
												data-tile-key={boxKey}
												class="choice-btn"
												class:claimed={!!existingClaim}
												class:expanded={isExpanded}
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
														{@const crown = prologueCrown(choice.id)}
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
													<span class="choice-note">
														Claimed by <PlayerName {players} id={existingClaim.player_id} label size={12} />
													</span>
												{:else}
													<span class="choice-cards">
														{#each choice.cards as card, ci (ci)}
															<span class="slot-cell">{@render cardChip(card)}</span>
														{/each}
													</span>
												{/if}
												{#if !existingClaim && anySlots === 2}
													<!-- Both slots are ANYs for this viewer (cards they hold, or that were made or moved
												     this round), so the tile grants them the sheet asset and no card assets. Worth saying in
												     words: two ANY slots are easy to miss while scanning 36 boxes, and the tile is still
												     perfectly claimable, so it can't be dimmed the way a claimed tile is. It keeps its own
												     line under the slots, the one tile allowed to stand taller than its row (owner,
												     2026-12-07: this note was "Both already yours" while an own card was a dead slot; an
												     ANY is a wild rank, so the wording is now Both ANY and is the designer's to settle). -->
													<span class="choice-note">Both ANY</span>
												{/if}
											</button>
											{#if i === rowEnd}
												{@const expChoice = sheet.choices[expandedIndex]}
												{@const expClaim = claimMap.get(`${sheet.type}::${expChoice.id}`)}
												{@const expTileID = `choice-${sheet.type}-${expChoice.id}`}
												<div class="choice-detail" id={`${expTileID}-detail`} role="region" aria-labelledby={expTileID}>
													{#if expChoice.description}
														<p class="detail-desc">{expChoice.description}</p>
													{/if}
													{#if expClaim}
														<p class="detail-claimed">Claimed by <PlayerName {players} id={expClaim.player_id} />.</p>
													{/if}
													<div class="detail-cards">
														{#each expChoice.cards as c (`${c.suit}${c.value}`)}
															{@const preview = stealPreview(c.suit, c.value, cards, assets, players)}
															{@const state = stateOf(c.suit, c.value)}
															{@const track = trackLabel(c.suit)}
															<!-- Both state markings are about what claiming would do,
														     so a claimed tile shows neither — its rows say where the
														     card sits now instead. -->
															<div class="detail-card-row" class:take={!expClaim && state === 'take'}>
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
																			<AssetName name={preview.assetName} /> — now held by
																			{#if preview.ownerID === screenPlayerID}you{:else}<PlayerName
																					{players}
																					id={preview.ownerID}
																					name={preview.ownerID == null ? 'Dummy' : undefined}
																				/>{/if}
																		{:else}
																			Now held by
																			{#if preview.ownerID === screenPlayerID}you{:else}<PlayerName
																					{players}
																					id={preview.ownerID}
																					name={preview.ownerID == null ? 'Dummy' : undefined}
																				/>{/if}
																		{/if}
																	{:else if state === 'any'}
																		<!-- A card you hold, or one made or moved this round, can neither be
																	     made nor taken, so the asset side says why and that there is nothing
																	     to take. What the slot gives instead (a rank on ANY track) is the ranking
																	     side's to say, never "an ANY" held like a thing (owner, 2026-12-10; house
																	     rule, DECISIONS "Simultaneous Prologue rounds"). -->
																		{#if preview.ownerID === screenPlayerID}
																			You already hold
																			{#if preview.assetName}<AssetName name={preview.assetName} />{:else}this card{/if}
																		{:else}
																			<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />’s
																			{#if preview.assetName}<AssetName name={preview.assetName} />{:else}card{/if}
																			is new this round
																		{/if}
																		— nothing to take
																	{:else if preview.assetName}
																		Takes <AssetName name={preview.assetName} /> from
																		<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />
																	{:else}
																		Already held by
																		<PlayerName {players} id={preview.ownerID} name={preview.ownerName} />
																	{/if}
																</span>
																<!-- The podium says what this side of the row is about: the ranking. -->
																<span class="detail-podium" aria-hidden="true"><LogMark family="ranking" /></span>
																{#if expClaim || state !== 'any'}<WeightMeter value={c.value} />{/if}
																<!-- No "4th → 2nd": rank slots are literal 1–5 with dummy
															     tokens in some of them, so an ordinal lies in a 2–3
															     player game — and the hearts step re-orders everything
															     at the end anyway. The arrow says the one durable
															     thing: this slot moves you up that track. Absent on a
															     wild (no track yet), on a card you already hold (the
															     claim is a no-op) and on a claimed tile (nothing about it
															     is still on offer). -->
																<!-- "any track", not bare "any": this cell is uppercase, so it
															     sits beside POWER / KNOWLEDGE / ESTEEM, and its whole job is
															     to expand the tile's abbreviation rather than repeat it. -->
																<span class="detail-track">
																	{!expClaim && state === 'any' ? 'any track' : track || 'any track'}
																	{#if track && state !== 'any' && !expClaim}
																		<span class="rise" role="img" aria-label="raises you on this track">↑</span>
																	{/if}
																</span>
															</div>
														{/each}
													</div>
													{#if !expClaim && isScreenTurn}
														<button
															type="button"
															class="action-btn primary detail-claim-btn"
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
	{:else if mode === 'declare'}
		{#if currentTrack}
			<!-- The board, then what you need in order to spend (the rules, shut), then
			     the choice and its main button. The stage is said once, by the heading
			     above ("Spend ANY cards on Power") and the title bar. -->
			<div data-watching={copy} use:copyGuard={copy}>
				<div class="step-stack">
					<TrackBoard
						{players}
						{cards}
						{rankings}
						{committed}
						doneFlags={effectiveDoneFlags}
						activeTrack={currentTrack as PrologueTrack}
						currentPlayerID={screenPlayerID}
					/>

					<!-- This step introduces the tie-break and the rule about unranked
				     players, neither of which the board can state on its own: the "none"
				     word is the only mark either one gets. A rules explainer goes ABOVE
				     the choice, as a shut disclosure: asking players to decide before
				     they can read the rules hurts the decision, and a shut disclosure
				     costs one row. -->
					<HelpDisclosure title="How the rankings work" id="prologue-ranking-help-body">
						<PrologueHelp variant="ranking" />
					</HelpDisclosure>

					<!-- Hand, then the button that ends your turn with it: one group. -->
					<div class="declare-stack">
						<HandStrip
							{myCards}
							{committed}
							activeTrack={currentTrack as PrologueTrack}
							brightSet={brightForViewer}
							{resolvedTracks}
							onCommit={(id) => commitOrRetract(id, false)}
							onRetract={(id) => commitOrRetract(id, true)}
						/>

						{#if myPlaceableCount > 0}
							<!--
							Secondary until the player has engaged with the hand: a gold fill
							next to a hand of cards made the loudest object the control that
							skips them, and at least one playtester read the screen that way.
							It earns primary once it IS the action: when a card is on this
							track.

							With no ANY card to place there is no button, because there is no
							decision behind it: "I'm done" only ever meant "stop waiting on
							me", and the server works that out for itself (see
							allPlayersDoneForTrack). The hand's own sentence says so.
						-->
							<button
								class="action-btn done-btn"
								class:primary={doneIsThePoint}
								class:secondary={!doneIsThePoint}
								class:active={myDoneOnTrack}
								disabled={savingDone}
								onclick={toggleDone}
							>
								{savingDone ? '…' : myDoneOnTrack ? 'Done ✓ (tap to undo)' : "I'm done"}
							</button>
						{/if}
						{#if actionError}
							<ErrorText message={actionError} />
						{/if}
					</div>
				</div>
			</div>
			{@render whileYouWait()}
		{/if}
	{:else if mode === 'place'}
		{#if currentTrack}
			<div data-watching={copy} use:copyGuard={copy}>
				<div class="step-stack">
					<!-- The unranked players sit in a dashed outline at the rank the
				     order below would give them, so the board shows what the list is
				     choosing. -->
					<TrackBoard
						{players}
						{cards}
						{rankings}
						{committed}
						doneFlags={effectiveDoneFlags}
						activeTrack={currentTrack as PrologueTrack}
						currentPlayerID={screenPlayerID}
						placing={{
							track: currentTrack as PrologueTrack,
							order: setAsideOrdering,
							ranks: setAsideOpenRanks,
						}}
					/>

					<HelpDisclosure title="How the rankings work" id="prologue-ranking-help-body">
						<PrologueHelp variant="ranking" />
					</HelpDisclosure>

					{#if topTrackPlayerID != null && setAsideOrdering.length > 0}
						<SetAsidePlacer
							{players}
							{setAsideOrdering}
							{topTrackPlayerID}
							trackName={labelForTrack(currentTrack as PrologueTrack)}
							isMyTurn={isScreenTurnForSetAsides}
							busy={placing}
							onReorder={(next) => {
								// A copy reorders nothing (the belt over copyGuard): the draft is the top player's own.
								if (!copy) setAsideOrdering = next;
							}}
							onConfirm={submitSetAsides}
						/>
					{/if}
					{#if actionError}
						<ErrorText message={actionError} />
					{/if}
				</div>
			</div>
			{@render whileYouWait()}
		{/if}
	{:else if mode === 'closing'}
		<ClosingStage
			{gameID}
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
		onClose={() => (activeClaim = null)}
		onStale={reload}
		onSubmitted={onClaimSubmitted}
	/>
{/if}

<style>
	.prologue-view {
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
	.choosing-stack,
	.step-stack {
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
	.sheet-name {
		grid-area: name;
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
	/* One row per card slot: type icon · what it does · weight · track. A take
	   wears the take blue on its words, not a tinted box; an ANY has no asset, so it draws no
	   icon and no weight. */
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
	.rise {
		color: var(--color-success);
		margin-left: var(--space-1);
	}
	.detail-claim-btn {
		align-self: flex-start;
	}

	/* The declare step's action group: hand → Done. Tighter than the screen's 24px
	   so the two read as one object under the rules. */
	.declare-stack {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: var(--space-3);
		min-width: 0;
	}
</style>
