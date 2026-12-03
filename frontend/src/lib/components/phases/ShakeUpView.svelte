<!-- ShakeUpView.svelte
  Phase 4c — Shake-Up endgame UI.

  Two sub-modes driven by game.shake_up_step, both reverse-rank turn order
  (lowest-ranked first):
    1 (rolling): each player rolls in turn through the real dice-roll stage
      machine (DiceRollPanel, in its shake-up mode) — the server creates the
      open roll for whoever is up next. After the last roller resolves, the
      server advances to step 2.
    2 (spending): players take turns in reverse rank order. The active
      spender announces an option (deducts 1 token immediately), other
      players post ±1 adjustments or explicitly pass (1 token each to
      adjust; passing is free), and the spender commits — once every other
      token-holding player has reacted — to lock in the final cost and
      trigger the mechanical effect.

  Headings (Round 8, "Screens outside a plan" in the private decisions file):
  the screen draws none. The table page draws the who-line and the one heading
  above it ("Roll for tokens", "Spend a token", "React to the spend", "Commit the
  spend"), so the step's own headings, "Shake-Up" and "Your tokens: N" are gone:
  each said what the title bar, the heading or the token pools already say. The
  order is the decision's: the act track, then the two explainers (both shut),
  then the token pools, then the step and its main button.

  One screen for everyone (round 16, "Several players acting" in the private decisions
  file): the player the game waits on sees their own live screen; every other player sees a
  grey, inert copy of the FIRST waiting player's screen, drawn AS that player (their tokens, their
  words, "you" included). `screenPlayerID` is the player the screen is drawn as: the viewer
  on their own screen, the first waiting player on a copy. What stays the real viewer's:
  the roster's "you", and a viewer's own out-of-turn reaction (below), drawn under the
  copy. While the reaction gate is open the server accepts an adjust or a pass from any
  non-spender with a token, even one who already passed (ADR-008 §4 ruling 5: "any adjustment
  clears all passes"), so a viewer the game isn't waiting on may still react: that is "an
  optional move of your own" (round 16, R16OwnMove). Once the gate has closed the cost is
  fixed (owner, 2026-12-03) and the server refuses both, so no such move is drawn: the
  spender's Pay or Abandon is all that is left.

  Looks (the redesign): nothing is framed. The acts, the token pools and each
  step are set apart by small labels and gaps, and only what a player can press has
  an outline. The options and the titles are choices, so they are chips (the
  house chip, the one picked in bright gold) and the notes to tear are small
  game pieces; the pay, commit, abandon and react buttons are the house
  buttons. A raised cost is a notice (a mark and coloured text), not a tinted
  strip.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import OwnerLine from '$lib/components/shared/OwnerLine.svelte';
	import '$lib/components/shared/actionButton.css';
	import '$lib/components/shared/statusText.css';
	import '$lib/components/shared/subHeading.css';
	import '$lib/components/shared/marginaliaTile.css';
	import '../plans/planPanel.css';
	import { onMount, onDestroy, untrack } from 'svelte';
	import {
		getShakeUp, shakeUpSpend, shakeUpAdjust, shakeUpCommit, shakeUpPass,
	} from '$lib/api';
	import type {
		Game, Player, Asset, AssetType, Ranking, DiceRoll, DiceRollDie, RollParticipant,
		ShakeUpOptionInfo, ShakeUpSpend, ShakeUpAdjustmentRow, ShakeUpPassRow, ShakeUpTokensRow,
		ClaimableTitle, ShakeUpSnapshot,
	} from '$lib/api';
	import AssetCardSelectable from '../AssetCardSelectable.svelte';
	import CrownGlyph from '../CrownGlyph.svelte';
	import DiceRollPanel from '../DiceRollPanel.svelte';
	import CardPicker from '../plans/CardPicker.svelte';
	import FormField from '../plans/FormField.svelte';
	import Buffet, { type BuffetTab } from '../plans/shared/Buffet.svelte';
	import { isBlankAsset } from '$lib/assetRisk';
	import { playerColor, playerColorByID } from '$lib/playerColor';
	import { shakeUpWaitingOn, type WaitingOnState } from '$lib/waitingOn';
	import { stepHeading } from '$lib/stepHeading';
	import { copyGuard } from '$lib/copyGuard';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import Chip from '$lib/components/shared/Chip.svelte';
	import HelpDisclosure from '$lib/components/shared/HelpDisclosure.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import Notice from '$lib/components/shared/Notice.svelte';
	import TableRoster from '$lib/components/shared/TableRoster.svelte';
	import ToneMark from '$lib/components/shared/ToneMark.svelte';

	interface Props {
		gameID: string;
		game: Game;
		players: Player[];
		assets: Asset[];
		rankings: Ranking[];
		currentPlayerID: number | null;
		activeRoll: DiceRoll | null;
		activeRollDice: DiceRollDie[];
		activeRollParticipants: RollParticipant[];
		waitingOn: WaitingOnState;
		/** A snapshot to draw from at once, as if refresh() had already returned it. The table never
		 *  passes one (it fetches on mount); it lets a test render each step on the server, where
		 *  onMount doesn't run. */
		snapshot?: ShakeUpSnapshot;
	}
	let {
		gameID, game, players, assets, rankings, currentPlayerID,
		activeRoll = $bindable(), activeRollDice = $bindable(), activeRollParticipants = $bindable(),
		waitingOn = $bindable(), snapshot,
	}: Props = $props();

	let tokens = $state<ShakeUpTokensRow[]>([]);
	let options = $state<ShakeUpOptionInfo[]>([]);
	let claimableTitles = $state<ClaimableTitle[]>([]);
	let openSpend = $state<{
		spend: ShakeUpSpend;
		adjustments: ShakeUpAdjustmentRow[];
		passes: ShakeUpPassRow[];
		pending_reactor_ids: number[];
		commit_ready: boolean;
	} | null>(null);
	let currentActor = $state<number | null>(null);
	let currentRollerID = $state<number | null>(null);
	// Split by lifetime (adr/ERROR_HANDLING_PLAN.md): loadError explains stale
	// shake-up state and is owned by refresh(), which runs on every WS event;
	// actionError explains one control the player just used. Sharing one
	// variable meant a refresh could erase a message the player hadn't read.
	let loadError = $state('');
	let actionError = $state('');
	let busy = $state(false);
	// False until the first snapshot arrives (fetched or passed in): before that, "nobody has
	// a token" would be a guess drawn from empty state.
	let loaded = $state(false);

	// Local, ephemeral: the reason shown when a tap on the (aria-disabled, not
	// dead) reduce-cost button is blocked by the floor guard — Make Demands
	// eligibility pattern (PlanPanel's ineligibleNotice). Cleared on refresh
	// so a stale reason doesn't linger onto a different spend.
	let reduceBlockedReason = $state('');

	function apply(data: ShakeUpSnapshot) {
		loaded = true;
		tokens = data.tokens;
		options = data.options ?? [];
		claimableTitles = data.claimable_titles ?? [];
		openSpend = data.open_spend ?? null;
		currentActor = data.current_actor ?? null;
		currentRollerID = data.current_roller_id ?? null;
		reduceBlockedReason = '';
	}
	untrack(() => { if (snapshot) apply(snapshot); });

	async function refresh() {
		try {
			apply(await getShakeUp(gameID));
			// Cleared on success, not on entry, so a failed refresh leaves the
			// last message up rather than blanking it mid-flight.
			loadError = '';
		} catch (e) {
			loadError = e instanceof Error ? e.message : 'Could not load shake-up state.';
		}
	}

	onMount(refresh);

	function onShakeUpEvent() { refresh(); }
	onMount(() => {
		for (const t of [
			'shake_up.step_changed', 'shake_up.rolled', 'shake_up.spend_opened',
			'shake_up.adjusted', 'shake_up.spend_committed', 'shake_up.spend_abandoned',
			'shake_up.passed', 'shake_up.ended',
		]) window.addEventListener(`uneasy:${t}`, onShakeUpEvent);
	});
	onDestroy(() => {
		for (const t of [
			'shake_up.step_changed', 'shake_up.rolled', 'shake_up.spend_opened',
			'shake_up.adjusted', 'shake_up.spend_committed', 'shake_up.spend_abandoned',
			'shake_up.passed', 'shake_up.ended',
		]) window.removeEventListener(`uneasy:${t}`, onShakeUpEvent);
	});

	// ── Waiting-on derivation ────────────────────────────────────────────────
	// Both steps are strictly sequential turn order, so the pure function
	// (lib/waitingOn.ts) always names exactly one party (or, mid-reaction-
	// window, the set of pending reactors) — see its vitest coverage.
	const computedWaitingOn = $derived(shakeUpWaitingOn({
		step: game.shake_up_step,
		currentRollerID,
		openSpend: openSpend ? {
			spend: { player_id: openSpend.spend.player_id },
			pendingReactorIDs: openSpend.pending_reactor_ids,
			commitReady: openSpend.commit_ready,
		} : null,
		currentActor,
	}));
	$effect(() => { waitingOn = computedWaitingOn; });
	// The clock in the token pools marks whoever the game is waiting on, from the
	// same derivation as the player row's clocks, so the two can't disagree.
	const waitingPlayerIDs = $derived(
		new Set(computedWaitingOn.waitees.flatMap((w) => (w.kind === 'player' ? [w.playerID] : [])))
	);

	// Whose screen this is. The game waits on one step at a time (computedWaitingOn, below):
	// a viewer it waits on sees their own live screen; any other viewer sees a copy of the first
	// waiting player's, drawn AS them (round 16). `currentPlayerID` is only the real viewer from
	// here on: a viewer's own reaction, and the roll panel's belt. The roster's "You" is the screen
	// player's, like everything else on the screen.
	const heading = $derived(stepHeading(computedWaitingOn, currentPlayerID, players));
	const copyOf = $derived(heading?.watching ? heading.copyOf : null);
	const copy = $derived(copyOf != null);
	const screenPlayerID = $derived(copyOf ?? currentPlayerID);

	// The screen player's tokens: a copy shows THEIR count and what they could do with it. A
	// viewer's own tokens appear only in their own reaction under the copy.
	const screenTokens = $derived(tokens.find(t => t.id === screenPlayerID)?.shake_up_tokens ?? 0);
	// Whose turn it is to announce a spend (reverse-rank order, server-driven): the screen player's?
	const isScreenTurn = $derived(currentActor != null && currentActor === screenPlayerID);

	// ── Act tracker ──────────────────────────────────────────────────────────
	const CATEGORIES = ['esteem', 'knowledge', 'power'] as const;
	const CATEGORY_LABELS: Record<(typeof CATEGORIES)[number], string> = {
		esteem: 'Esteem', knowledge: 'Knowledge', power: 'Power',
	};
	const currentCategoryIndex = $derived(
		CATEGORIES.indexOf((game.shake_up_category ?? 'esteem') as (typeof CATEGORIES)[number])
	);
	// Both explainers ("About the Shake-Up" and "What can happen?") start shut in
	// every act, the first included: a shut disclosure costs one row, so the rules
	// are offered above the choice without pushing it down, and the owner wants a
	// player to be able to read them before deciding.

	// Read-only reference of every option across all three acts (Buffet).
	// Wording follows SHAKEUP_RULES.md's "List of Options" verbatim.
	const BUFFET_ALWAYS =
		'Each option costs 1 token. Others may spend their own tokens to raise or lower the cost by 1 per token. Turn order loops until everyone is out.';
	const buffetTabs: BuffetTab[] = [
		{
			key: 'esteem', label: 'Esteem', always: BUFFET_ALWAYS,
			opts: [
				{ key: 'take_peer', label: 'Take a peer asset' },
				{ key: 'take_artifact', label: 'Take an artifact asset' },
				{ key: 'break_resource', label: 'Break a resource asset' },
				{ key: 'bump_knowledge', label: 'Bump up on Knowledge' },
			],
		},
		{
			key: 'knowledge', label: 'Knowledge', always: BUFFET_ALWAYS,
			opts: [
				{ key: 'take_resource', label: 'Take a resource asset' },
				{ key: 'break_holding', label: 'Break a holding asset' },
				{ key: 'break_peer', label: 'Break a peer asset' },
				{ key: 'bump_power', label: 'Bump up on Power' },
			],
		},
		{
			key: 'power', label: 'Power', always: BUFFET_ALWAYS,
			opts: [
				{ key: 'take_holding', label: 'Take a holding asset' },
				{ key: 'break_artifact', label: 'Break an artifact asset' },
				{ key: 'claim_title', label: 'Claim a new title' },
				{ key: 'bump_esteem', label: 'Bump up on Esteem' },
			],
		},
	];

	// ── Turn order & token pools (shared by both steps) ─────────────────────
	// Reverse rank (lowest-ranked first: rank 5 down to rank 1), mirroring gamepkg.ShakeUpTurnOrder.
	// Dummy slots (player_id null) don't take turns, so they're skipped.
	const turnOrder = $derived.by<number[]>(() => {
		const cat = game.shake_up_category;
		if (!cat) return [];
		return rankings
			.filter(r => r.category === cat && r.player_id !== null)
			.sort((a, b) => b.rank - a.rank)
			.map(r => r.player_id as number);
	});
	// The token pools list, in turn order, as the Players the shared roster draws.
	const turnPlayers = $derived(
		turnOrder.flatMap((id) => players.find((p) => p.id === id) ?? [])
	);
	function tokensOf(id: number): number {
		return tokens.find((t) => t.id === id)?.shake_up_tokens ?? 0;
	}

	// ── Step 2: announce spend ──────────────────────────────────────────────
	let pickedOption = $state<string>('');
	let pickedAssetID = $state<number | ''>('');
	// Break options tear one marginalia, so the breaker also picks which.
	let pickedMarginaliaID = $state<number | ''>('');
	// Claim-a-title picks a title id + the peer (one of mine, with a free slot)
	// that receives it + optional freeform marginalia flavor.
	let pickedTitleID = $state<string>('');
	let titleFlavor = $state<string>('');
	const pickedOptionInfo = $derived(options.find(o => o.Key === pickedOption));
	const isClaimTitle = $derived(pickedOptionInfo?.Key === 'claim_title');

	// Take/break asset-type filters, keyed off the option key (matches the
	// backend's expectedTakeType/expectedBreakType in handler/shake_up.go).
	const TAKE_ASSET_TYPE: Record<string, AssetType> = {
		take_peer: 'peer', take_artifact: 'artifact', take_resource: 'resource', take_holding: 'holding',
	};
	const BREAK_ASSET_TYPE: Record<string, AssetType> = {
		break_resource: 'resource', break_holding: 'holding', break_peer: 'peer', break_artifact: 'artifact',
	};
	const isTakeOption = $derived(pickedOption in TAKE_ASSET_TYPE);
	const targetAssetType = $derived<AssetType | null>(
		TAKE_ASSET_TYPE[pickedOption] ?? BREAK_ASSET_TYPE[pickedOption] ?? null
	);
	// Take options exclude the spender's own assets (ruling 8 — a no-op);
	// break options may target any owner's asset, including the spender's own.
	const targetableAssets = $derived(
		targetAssetType == null
			? []
			: assets.filter(a =>
				a.asset_type === targetAssetType &&
				!a.is_destroyed &&
				(!isTakeOption || a.owner_id !== screenPlayerID))
	);
	function selectTargetAsset(id: number | null) {
		pickedAssetID = id ?? '';
		pickedMarginaliaID = '';
	}

	// My own peers with a free marginalia slot (positions 1–4; torn marginalia
	// still occupy their slot) — the only valid recipients of a new title.
	const titleablePeers = $derived(
		assets.filter(a => a.owner_id === screenPlayerID && a.asset_type === 'peer'
			&& !a.is_destroyed && a.marginalia.length < 4)
	);
	// Intact (un-torn) marginalia on the chosen asset — the breakable choices.
	const pickedAsset = $derived(
		pickedAssetID === '' ? null : assets.find(a => a.id === pickedAssetID) ?? null
	);
	const breakableMarginalia = $derived(
		(pickedAsset?.marginalia ?? []).filter(m => !m.is_torn)
	);
	// A blank asset names no marginalia because it has none: the break destroys
	// it outright (adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md, D3), and the announce
	// omits target_marginalia_id. Since the last tear always destroys, a live
	// asset with no intact marginalia is necessarily blank.
	const pickedIsBlank = $derived(pickedAsset != null && isBlankAsset(pickedAsset));
	// A break announce is only ready once a marginalia is chosen (or the target
	// is blank); a claim-title announce needs both a title and one of my peers to
	// bear it.
	const announceReady = $derived(
		!!pickedOption &&
		(!pickedOptionInfo?.NeedsAsset || pickedAssetID !== '') &&
		(!pickedOptionInfo?.NeedsMarginalia || pickedMarginaliaID !== '' || pickedIsBlank) &&
		(!isClaimTitle || (pickedTitleID !== '' && pickedAssetID !== ''))
	);

	async function announce() {
		// A copy announces nothing, whatever it shows (the belt over copyGuard).
		if (copy || !announceReady || busy) return;
		busy = true; actionError = '';
		try {
			const body: {
				option_key: string;
				target_asset_id?: number;
				target_marginalia_id?: number;
				target_title_id?: string;
				title_flavor?: string;
			} = { option_key: pickedOption };
			if (pickedOptionInfo?.NeedsAsset && pickedAssetID !== '') {
				body.target_asset_id = pickedAssetID as number;
			}
			if (pickedOptionInfo?.NeedsMarginalia && pickedMarginaliaID !== '') {
				body.target_marginalia_id = pickedMarginaliaID as number;
			}
			if (isClaimTitle) {
				body.target_title_id = pickedTitleID;
				body.target_asset_id = pickedAssetID as number;
				if (titleFlavor.trim()) body.title_flavor = titleFlavor.trim();
			}
			await shakeUpSpend(gameID, body);
			pickedOption = '';
			pickedAssetID = '';
			pickedMarginaliaID = '';
			pickedTitleID = '';
			titleFlavor = '';
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Could not announce spend.';
		} finally {
			busy = false;
		}
	}

	async function adjust(direction: 1 | -1) {
		if (!openSpend || busy) return;
		busy = true; actionError = ''; reduceBlockedReason = '';
		try {
			await shakeUpAdjust(gameID, openSpend.spend.id, direction);
		} catch (e) {
			// A refusal (the gate closed while this was on screen) reads plainly, and the
			// view catches up to the state that refused it.
			actionError = e instanceof Error ? e.message : 'Could not adjust.';
			refresh();
		} finally {
			busy = false;
		}
	}

	// The reduce button stays clickable (aria-disabled, not native-disabled)
	// even at the cost floor, so a tap always surfaces why — mirrors the Make
	// Demands ineligible-card pattern rather than silently swallowing the tap.
	function onReduceClick() {
		if (atCostFloor) {
			reduceBlockedReason = "The cost can't go below 1 token.";
			return;
		}
		adjust(-1);
	}

	async function pass() {
		if (!openSpend || busy) return;
		busy = true; actionError = '';
		try {
			await shakeUpPass(gameID, openSpend.spend.id);
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Could not pass.';
			refresh();
		} finally {
			busy = false;
		}
	}

	// ADR-008 "pay or abandon": intent is required once the cost was raised
	// (extra > 0); the plain no-intent form is only valid when extra === 0,
	// where the spend auto-commits regardless of what's passed.
	async function commit(intent?: 'pay' | 'abandon') {
		// Only the spender commits; a copy of their screen never does (the belt over copyGuard).
		if (copy || !openSpend || busy) return;
		busy = true; actionError = '';
		try {
			await shakeUpCommit(gameID, openSpend.spend.id, intent);
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Could not commit.';
		} finally {
			busy = false;
		}
	}

	const isScreenSpend = $derived(openSpend != null && openSpend.spend.player_id === screenPlayerID);
	const adjustmentTotal = $derived(
		(openSpend?.adjustments ?? []).reduce((sum, a) => sum + a.adjustment, 0)
	);
	// The floor guard (ADR-008 §1) keeps this at ≥ 1 server-side; Math.max
	// here just guards the brief window before a stale client catches up.
	const runningCost = $derived(openSpend ? Math.max(openSpend.spend.base_cost + adjustmentTotal, 1) : 0);
	const atCostFloor = $derived(runningCost <= 1);
	// extra = final cost owed beyond the base — always ≥ 0 given the floor
	// guard, since base_cost is always 1.
	const extra = $derived(openSpend ? Math.max(runningCost - openSpend.spend.base_cost, 0) : 0);
	const affordable = $derived(screenTokens >= extra);
	const commitReady = $derived(openSpend?.commit_ready ?? true);
	const passedBy = (id: number | null) =>
		id != null && (openSpend?.passes ?? []).some(p => p.player_id === id);
	const screenPassed = $derived(passedBy(screenPlayerID));

	// A viewer's own reaction, under the copy (round 16, R16OwnMove): while the reaction gate is
	// open the server accepts an adjust or a pass from any non-spender holding a token, whether
	// or not the game waits on them (ADR-008 §4, ruling 5). Once the gate has closed the cost is
	// fixed and the server refuses both (owner, 2026-12-03: RULINGS, Shake-Up), so it is not
	// drawn: the spender's Pay or Abandon is the only move left, and everyone else watches a copy
	// of it. Drawn only inside a copy, and only while the server would accept it; a waitee's own
	// screen has the reactions in place. `commitReady` is the server's own answer to "closed".
	const viewerTokens = $derived(currentPlayerID == null ? 0 : tokensOf(currentPlayerID));
	const viewerReacts = $derived(
		copy && openSpend != null && !commitReady && currentPlayerID != null
		&& openSpend.spend.player_id !== currentPlayerID && viewerTokens > 0
	);
	const spendOptionInfo = $derived.by(() => {
		const spend = openSpend;
		if (!spend) return undefined;
		return options.find(o => o.Key === spend.spend.option_key);
	});
	// The option phrase without its trailing period, echoing the backend's
	// shakeUpOptionPhrase (handler/system_posts.go) used for the chat log.
	const spendPhrase = $derived(
		(spendOptionInfo?.Description ?? openSpend?.spend.option_key ?? '').replace(/\.$/, '')
	);
	const spendTargetAsset = $derived.by(() => {
		const spend = openSpend;
		if (!spend || spend.spend.target_asset_id == null) return undefined;
		return assets.find(a => a.id === spend.spend.target_asset_id);
	});
</script>

<!-- The three ways to react. Each one acts the moment it is pressed, so they are buttons, not a
     choice that waits for a second tap, and none is the main one. They are worded as the board
     draws them (Raise, Lower, Let it stand); what a reaction costs the reactor is said once, in
     the line above the spend, and again in each button's accessible name. The cost-floor button
     greys out through aria-disabled (and stays pressable, to say why).

     Drawn twice with the same markup: on the screen (live for the player the game waits on, and
     as a copy of theirs for everyone else, `inert`) and as a viewer's own reaction under a copy.
     An inert set has no handler and no busy state of the viewer's: it is somebody else's. -->
{#snippet reactButtons(inert: boolean, passed: boolean)}
	<div class="react-buttons">
		<button class="action-btn secondary" disabled={!inert && busy} aria-label="Raise the cost by 1, costs you 1 token" onclick={inert ? undefined : () => adjust(1)}>Raise</button>
		<button
			class="action-btn secondary"
			disabled={!inert && busy}
			aria-disabled={inert || atCostFloor}
			aria-label="Lower the cost by 1, costs you 1 token"
			title={atCostFloor ? "The cost can't go below 1 token" : undefined}
			onclick={inert ? undefined : onReduceClick}
		>Lower</button>
		<!-- The label never changes, so the row keeps one height: once you have
		     let it stand the button greys (nothing left to do) and its accessible
		     name says so. A longer label ("You let it stand") wraps at 109px. -->
		<button
			class="action-btn secondary"
			disabled={(!inert && busy) || passed}
			aria-label={passed ? 'You let it stand' : undefined}
			onclick={inert ? undefined : pass}
		>Let it stand</button>
	</div>
	{#if !inert && reduceBlockedReason}
		<Notice tone="warning" live>{reduceBlockedReason}</Notice>
	{/if}
{/snippet}

<div class="shake-up">
	<!-- The screen's frame is the actor's screen too, so it is grey in a copy like the open step below
	     (R16GreyB, round 16): the act track, the rules and the token pools, the last drawn as the screen
	     player ("You" is them). It is a second switch rather than one around everything because the step
	     below also carries the copy's inert guard, which the frame doesn't need: its disclosures and tabs
	     only read. The chips above the page and the who-line stay the viewer's own, outside it. -->
	<div data-watching={copy}>
	<!-- The acts as a track, not three boxes: the one in play is deep gold with a
	     gold line under it; a finished one is faint and carries a tick, so "done"
	     doesn't rest on colour; the ones to come are plain. The step is the
	     heading's to say, so the track names none. Nothing here is pressable, so
	     nothing is outlined. -->
	<ol class="act-tracker" role="list" aria-label="Shake-Up acts">
		{#each CATEGORIES as cat (cat)}
			{@const done = CATEGORIES.indexOf(cat) < currentCategoryIndex}
			<li
				class="act"
				class:current={cat === game.shake_up_category}
				class:done
				aria-current={cat === game.shake_up_category ? 'step' : undefined}
			>
				<span class="act-name">{CATEGORY_LABELS[cat]}</span>
				{#if done}
					<svg class="act-tick" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="done">
						<path d="M5 12.5l4.5 4.5L19 7.5" />
					</svg>
				{/if}
			</li>
		{/each}
	</ol>

	<!-- The rules, above the choice they bear on. Both shut; one list, so the line
	     between them is the rows' own. -->
	<div class="explainers">
		<HelpDisclosure title="About the Shake-Up" id="shake-up-intro">
			<p class="intro-text">
				This is the finale. Over three acts — Esteem, then Knowledge, then
				Power — each player rolls to earn tokens, then spends them in turn
				to take, break, rise, and claim. Take stock of everything that's
				happened over the last thirteen rows of the public record, and
				embrace this last moment: once Power is settled, the game ends.
			</p>
		</HelpDisclosure>
		<Buffet tabs={buffetTabs} defaultTab={game.shake_up_category ?? 'esteem'} />
	</div>

	<!-- Load errors explain the state below being stale. The action slot is
	     further down, under the spend controls. -->
	{#if loadError}<ErrorText message={loadError} />{/if}

	<section class="tokens-panel">
		<h3 class="sub-heading">Token pools</h3>
		<!-- Turn order is reverse rank — lowest-ranked first. The clock is on whoever
		     the game is waiting on (bright gold on you). -->
		<TableRoster players={turnPlayers} currentPlayerID={screenPlayerID} {waitingPlayerIDs}>
			{#snippet trailing(p)}
				<span class="pool-count">{tokensOf(p.id)}<span class="sr-only"> tokens</span></span>
			{/snippet}
		</TableRoster>
	</section>
	</div>

	<!-- The open step: the player's own live screen, or a grey inert copy of the first waiting
	     player's (app.css [data-watching], lib/copyGuard.ts). The switch adds no box. The frame
	     above has its own switch, without the guard. -->
	<div data-watching={copy} use:copyGuard={copy}>
	{#if game.shake_up_step === 1}
		<section class="step rolling-section">
			<p class="muted-text">Each distinct die face earns one token.</p>
			{#if activeRoll}
				<DiceRollPanel
					bind:roll={activeRoll}
					bind:dice={activeRollDice}
					votes={[]}
					bind:participants={activeRollParticipants}
					bankedDice={[]}
					{assets}
					currentPlayerID={screenPlayerID}
					{copy}
					{players}
				/>
			{:else}
				<p class="muted-text">Waiting for the next roll to start…</p>
			{/if}
		</section>

	{:else if game.shake_up_step === 2}
		{#if openSpend}
			<section class="step spend-panel">
				<p class="spend-phrase">
					<PlayerName {players} id={openSpend.spend.player_id} />
					announced: {spendPhrase}.
				</p>
				{#if spendTargetAsset}
					{#snippet ownedBy()}<OwnerLine {players} id={spendTargetAsset.owner_id} />{/snippet}
					<AssetCardSelectable
						asset={spendTargetAsset}
						ownerColor={playerColor(players.find(pl => pl.id === spendTargetAsset.owner_id))}
						viewerID={screenPlayerID}
						ownerLabel={spendTargetAsset.owner_id === screenPlayerID ? 'Your own' : undefined}
						ownerNote={spendTargetAsset.owner_id === screenPlayerID ? undefined : ownedBy}
					/>
				{/if}
				<p class="muted-text">
					Cost: <span class="num">{runningCost}</span> token{runningCost === 1 ? '' : 's'}.
					<!-- Each token a reactor spends moves the cost by one, and costs them that
					     token (ADR-008 §1, the book's Shake-Up step 2): what a reaction costs bears
					     on whether to make one, so it is said here, above the buttons. -->
					{#if !isScreenSpend && screenTokens > 0 && !commitReady}
						Each token of yours you spend raises or lowers it by one: raise it to make <PlayerName {players} id={openSpend.spend.player_id} /> pay more, lower it to help, or let it stand.
					{/if}
				</p>
				{#if openSpend.adjustments.length > 0}
					<ul class="adjustment-history">
						{#each openSpend.adjustments as a (a.id)}
							<li>
								<PlayerName {players} id={a.player_id} />
								{a.adjustment > 0 ? 'raised' : 'lowered'} the cost by 1
							</li>
						{/each}
					</ul>
				{/if}

				{#if isScreenSpend}
					{#if !commitReady}
						<!-- Nothing to say: who the table is waiting on is the who-line's. -->
					{:else if extra === 0}
						<div class="adjust-buttons">
							<button class="action-btn primary" disabled={busy} onclick={() => commit()}>
								{busy ? '…' : 'Commit'}
							</button>
						</div>
					{:else if affordable}
						<!-- ADR-008: the cost was raised and the spender can afford it —
						     Pay or Abandon is their real choice, not a forced completion.
						     A cost to weigh, so the careful (warning) tone. -->
						<Notice tone="warning">
							The cost was raised to {runningCost} ({extra} more than you committed to).
							Pay the extra, or abandon — either way the tokens already spent are gone.
						</Notice>
						<div class="adjust-buttons">
							<button class="action-btn primary" disabled={busy} onclick={() => commit('pay')}>
								{busy ? '…' : `Pay ${extra} more token${extra === 1 ? '' : 's'}`}
							</button>
							<button class="action-btn secondary" disabled={busy} onclick={() => commit('abandon')}>
								{busy ? '…' : 'Abandon'}
							</button>
						</div>
					{:else}
						<!-- Forced abandon: the raise exceeds what's left in the spender's
						     pool, so Pay isn't offered — only Abandon. The purchase is lost
						     with no say in it, so the loss (danger) tone. -->
						<Notice tone="danger">
							The cost was raised to {runningCost}, {extra} more than you committed to — you only
							have {screenTokens} token{screenTokens === 1 ? '' : 's'} left, so you can't afford it. The
							spend must be abandoned; the tokens already spent are gone either way.
						</Notice>
						<div class="adjust-buttons">
							<button class="action-btn primary" disabled={busy} onclick={() => commit('abandon')}>
								{busy ? '…' : 'Abandon'}
							</button>
						</div>
					{/if}
				{:else if commitReady}
					<!-- The gate has closed: the cost is fixed and nothing is left to react to. -->
				{:else if screenTokens > 0}
					{@render reactButtons(copy, screenPassed)}
				{:else}
					<p class="muted-text">You have no tokens left to react with.</p>
				{/if}
			</section>
		{:else if isScreenTurn}
			<section class="step">
				<div class="announce-form">
					<p class="muted-text">
						<!-- Book, Shake-Up step 2: each option costs one token; others may spend any
						     number of their own tokens to adjust the cost by one each (ADR-008 §1). -->
						Pick one option. It costs one token. Others may spend tokens of their own before you commit, each raising or lowering the cost by one.
					</p>
					<div class="su-chip-row" role="group" aria-label="Option to spend a token on">
						{#each options as opt}
							<Chip
								selected={pickedOption === opt.Key}
								onclick={() => {
									pickedOption = pickedOption === opt.Key ? '' : opt.Key;
									pickedAssetID = '';
									pickedMarginaliaID = '';
									pickedTitleID = '';
									titleFlavor = '';
								}}
							>{opt.Description.replace(/\.$/, '')}</Chip>
						{/each}
					</div>
					{#if pickedOptionInfo?.NeedsAsset}
						<CardPicker
							viewerID={screenPlayerID}
							label="Target asset"
							items={targetableAssets}
							{players}
							ownerLabel={(a) => a.owner_id === screenPlayerID ? 'Your own' : undefined}
							showOwner
							selected={pickedAssetID === '' ? null : pickedAssetID}
							onSelect={selectTargetAsset}
						/>
					{/if}
					{#if pickedOptionInfo?.NeedsMarginalia && pickedAssetID !== ''}
						<FormField label="Marginalia to tear (breaking tears one)">
							{#if pickedIsBlank}
								<Notice tone="warning">
									This asset has no marginalia — breaking it destroys it outright.
								</Notice>
							{:else if breakableMarginalia.length === 0}
								<p class="muted-text">This asset has no intact marginalia to tear.</p>
							{:else}
								<!-- A note is a small game piece, so picking one is the piece's
								     selected state: the bright gold border and a tick. -->
								<div class="su-notes">
									{#each breakableMarginalia as m (m.id)}
										{@const picked = pickedMarginaliaID === m.id}
										<button
											type="button"
											class="m-tile su-note"
											class:picked
											aria-pressed={picked}
											onclick={() => (pickedMarginaliaID = picked ? '' : m.id)}
										>
											<span class="su-note-text">{m.text}</span>
											{#if picked}<span class="su-tick"><ToneMark tone="success" size={14} /></span>{/if}
										</button>
									{/each}
								</div>
							{/if}
						</FormField>
					{/if}
					{#if isClaimTitle}
						<FormField label="Title to claim (unclaimed this game)">
							{#if claimableTitles.length === 0}
								<p class="muted-text">Every title has already been claimed.</p>
							{:else}
								<div class="su-chip-row">
									{#each claimableTitles as t (t.id)}
										<Chip
											selected={pickedTitleID === t.id}
											title={t.description}
											onclick={() => (pickedTitleID = pickedTitleID === t.id ? '' : t.id)}
										>{t.name}{#if t.in_succession}<CrownGlyph mark={{ role: 'successor' }} size={14} />{/if}</Chip>
									{/each}
								</div>
							{/if}
						</FormField>
						{#if pickedTitleID !== ''}
							<FormField label="Peer to bear the title (must have a free marginalia slot)">
								{#if titleablePeers.length === 0}
									<p class="muted-text">You have no peer with a free marginalia slot.</p>
								{:else}
									<div class="su-peer-cards">
										{#each titleablePeers as a (a.id)}
											<AssetCardSelectable
												asset={a}
												ownerColor={playerColor(players.find(pl => pl.id === a.owner_id))}
												viewerID={screenPlayerID}
												selectable
												selected={pickedAssetID === a.id}
												onToggle={() => (pickedAssetID = pickedAssetID === a.id ? '' : a.id)}
											/>
										{/each}
									</div>
								{/if}
							</FormField>
							<label class="form-label">
								<span class="form-label-text">Marginalia text (optional — defaults to the title name):</span>
								<input
									type="text"
									maxlength={TEXT_LIMITS.NAME}
									placeholder="e.g. crowned at the Midwinter Accord"
									bind:value={titleFlavor}
								/>
							</label>
						{/if}
					{/if}
					<button class="action-btn primary" disabled={!announceReady || busy} onclick={announce}>
						{busy ? '…' : 'Announce'}
					</button>
				</div>
			</section>
		{:else}
			<!-- Nobody holds a token to announce with, so there is no one's screen to copy: the
			     step is between acts and the server is moving the table on. -->
			{#if loaded && tokens.every(t => t.shake_up_tokens === 0)}
				<p class="muted-text">Nobody has a token left. The category advances once everyone is at zero.</p>
			{:else}
				<p class="muted-text">Waiting for the next move…</p>
			{/if}
		{/if}
	{:else}
		<p class="muted-text">Shake-Up state unavailable.</p>
	{/if}
	</div>

	<!-- A viewer's own reaction, BELOW the copy under its own sub-heading, live and in normal colours
	     (round 16, R16OwnMove; data-watching='off', as Host Festivity's earned makes). Only inside a
	     copy, and only while the server would accept it (`viewerReacts`). It is the viewer's own: their
	     tokens, their buttons, not the copied player's. -->
	{#if viewerReacts}
		<div data-watching="off" class="own-moves">
			<h3 class="sub-heading">Your move</h3>
			<!-- ADR-008 §1, the book's Shake-Up step 2: a reaction burns one of YOUR tokens and moves
			     the cost by one. -->
			<p class="muted-text">Each token of yours you spend raises or lowers the cost by one. Letting it stand costs nothing.</p>
			{@render reactButtons(false, passedBy(currentPlayerID))}
		</div>
	{/if}

	<!-- Below whichever spend branch is showing, so announce / adjust / pass / commit all report
	     next to the control that failed. The viewer's own, so outside the copy. -->
	{#if actionError}<ErrorText message={actionError} />{/if}
</div>

<style>
	/* A column of sections with no frames: what it holds, with 24px between
	   sections and 8–12px inside one. The side padding is the view's own, since
	   the play column gives its content none; 16px, so the content shares a left
	   edge with the page's heading above it, and 24 above is the gap between the
	   heading and the first block. */
	.shake-up {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		padding: var(--space-5) var(--space-4) var(--space-4);
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}
	/* A value read off the page, in the main colour so it stands out from the
	   secondary words around it, at regular weight like every other value. */
	.num {
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}

	/* Act tracker: Esteem, Knowledge, Power as three cells on a track. The one in
	   play is deep gold with a 2px gold line under it; a finished one is faint
	   with a tick after it (so it doesn't depend on colour) and the ones to come
	   are plain. The line is 1px on the others and the cells sit at the top, so
	   the track is as tall as the cell in play and never moves as the acts pass. */
	.act-tracker {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
	}
	.act {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: var(--space-1);
		padding-bottom: var(--space-2);
		border-bottom: 1px solid var(--color-border);
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	.act.done { color: var(--color-text-faint); }
	.act.current {
		border-bottom: 2px solid var(--color-accent);
		color: var(--color-text-gold);
	}
	.act-tick { flex: none; }

	/* The two explainers are one list of rows: each row's line is its own. */
	.explainers {
		display: flex;
		flex-direction: column;
	}

	.intro-text {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.5;
		color: var(--color-text-secondary);
	}

	/* A step: its heading, then what it holds, a little closer together than the
	   steps are to each other. */
	.step {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.tokens-panel {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.pool-count {
		font-size: var(--text-small);
		font-variant-numeric: tabular-nums;
	}
	/* Words for a screen reader that the number says to the eye. Same recipe as
	   TableRoster's .sr-state. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	/* ── Announce a spend ─────────────────────────────────────────────────── */
	.announce-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.su-chip-row { display: flex; flex-wrap: wrap; gap: var(--space-2); }
	.su-peer-cards { display: flex; flex-direction: column; gap: var(--space-2); }

	/* A marginalia to tear is a small game piece you pick, so it takes a piece's
	   selected state: a 2px bright gold border (the second pixel an inset shadow,
	   so picking never moves it) and a tick. The tile recipe supplies the warm
	   border, the corner and the surface. */
	.su-notes { display: flex; flex-direction: column; gap: var(--space-2); }
	.su-note {
		width: 100%;
		min-height: var(--size-tap);
		padding: var(--space-2) var(--space-3);
		justify-content: space-between;
		gap: var(--space-2);
		font: inherit;
		font-size: var(--text-small);
		color: var(--color-text);
		text-align: left;
		cursor: pointer;
	}
	.su-note:hover:not(.picked) {
		border-color: color-mix(in srgb, var(--color-border-piece) 75%, white);
	}
	.su-note.picked {
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
	}
	.su-note:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	.su-note-text { min-width: 0; }
	.su-tick {
		display: inline-flex;
		flex: none;
		color: var(--color-you); /* copy-keeps: pick */
	}

	/* A text field is a control: raised surface, neutral border, the control
	   corner, 16px type so iOS doesn't zoom the page when it takes focus. */
	input {
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		font: inherit;
		font-size: var(--text-body);
		color: var(--color-text);
		background: var(--color-surface);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
	}
	input:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	input::placeholder { color: var(--color-text-faint); }

	/* ── Open spend ───────────────────────────────────────────────────────── */
	.spend-phrase { margin: 0; font-size: var(--text-body); }
	.adjustment-history {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.adjust-buttons { display: flex; gap: var(--space-2); flex-wrap: wrap; }
	/* Raise, Lower and Let it stand share the line, so the three read as the
	   choice they are. */
	.react-buttons { display: flex; gap: var(--space-2); }
	/* A viewer's own reaction under the copy: a step's own spacing, as the open step above it. */
	.own-moves {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	/* .action-btn aligns itself to the start, which would let a button that wraps
	   (a narrow phone) differ in height from its neighbours; here they stretch. */
	.react-buttons .action-btn {
		flex: 1;
		min-width: 0;
		align-self: stretch;
		padding-inline: var(--space-2);
	}
</style>
