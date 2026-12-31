<!-- ShakeUpView.svelte
  Phase 4c — Shake-Up endgame UI.

  Two sub-modes driven by game.shake_up_step, both reverse-rank turn order
  (lowest-ranked first):
    1 (rolling): each player rolls in turn through the real dice-roll stage
      machine (DiceRollPanel, in its shake-up mode) — the server creates the
      open roll for whoever is up next. After the last roller resolves, the
      server advances to step 2.
    2 (spending): players take turns in reverse rank order. The active
      spender announces an option (deducts 1 token immediately), the other
      players react in sealed rounds (each token-holder picks once per round;
      the last pick resolves it, and another round opens only if tokens were
      spent on both sides), and the spender commits — once the window has
      closed — to lock in the final cost and trigger the mechanical effect.

  Headings (Round 8, "Screens outside a plan" in the decisions file):
  the screen draws none. The table page draws the who-line and the one heading
  above it ("Roll for tokens", "Spend a token", "React to the choice", "Pay or
  abandon the choice"), so the step's own headings, "Shake-Up" and "Your tokens: N"
  are gone: each said what the title bar, the heading or the token rows already say.
  The order is the decision's (round 21, 2026-12-03, and one explainer since 2026-12-04):
  the act track, then the one explainer, About the Shake-Up (shut), whose sub-heading
  What can happen? holds the token line and the act tabs; then the step and its main button. A spend
  that is open draws its own sections under gold sub-headings: THE CHOICE, TOKENS
  FOR <the act>, then CHANGE THE COST for a reactor or THE EXTRA COST for the
  spender ("Reacting to a Shake-Up spend" in the decisions file; boards R21-150 to
  R21-155). The token rows (pip rows; step 1's roll lists counts) are the screens' before and after the spend.

  One screen for everyone (round 16, "Several players acting" in the decisions
  file): the player the game waits on sees their own live screen; every other player sees a
  grey, inert copy of the FIRST waiting player's screen, drawn AS that player (their tokens, their
  words). A line saying whose something is names that player in a copy, and an instruction keeps
  its "you" (design principle 10). `screenPlayerID` is the player the screen is drawn as: the viewer
  on their own screen, the first waiting player on a copy. Reactions are sealed rounds (2026-12-03):
  every token-holder but the spender picks once a round, so the game waits on those who haven't
  yet and each has their own live screen. A reactor who HAS picked keeps their own live screen too
  (`ownPicked`; R21-155): their pick is sealed, undoing it tells nobody anything, and it stays
  undoable until the last pick lands and the round resolves. After a pick or a take-back the server
  accepted, the controls stay shut until a read says what is there now; only a failed read draws the
  answer instead (lib/shakeUp/shakeUpPick.ts). The spender and anyone holding no
  tokens watch a grey copy of the first waiting reactor's screen, nothing picked. Once the window
  has closed the cost is fixed: the spender pays or abandons, and everyone else watches a copy of that.
  The copy never draws anybody's open pick: only `my_pick`, the viewer's own, is ever sent, and a
  copy ignores it.

  Looks (the redesign): nothing is framed. The acts, the token pools and each
  step are set apart by small labels and gaps, and only what a player can press has
  an outline. The options and the titles are choices, so they are chips (the
  house chip, the one picked in bright gold) and the notes to tear are small
  game pieces; the pay, commit, abandon and react buttons are the house
  buttons. What a move does is drawn on the cost line, not written as a notice;
  only a forced abandon keeps a notice (a mark and coloured text).
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import OwnerLine from '#lib/components/shared/OwnerLine.svelte';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/shared/subHeading.css';
	import '#lib/components/shared/marginaliaTile.css';
	import '../plans/planPanel.css';
	import { onMount, onDestroy, untrack } from 'svelte';
	import { getShakeUp, shakeUpSpend, shakeUpPick, shakeUpWithdraw, shakeUpCommit } from '#lib/api/index.js';
	import type {
		Game,
		Player,
		Asset,
		AssetType,
		Ranking,
		DiceRoll,
		DiceRollDie,
		RollParticipant,
		ShakeUpOptionInfo,
		ShakeUpTokensRow,
		ClaimableTitle,
		ShakeUpSnapshot,
	} from '#lib/api/index.js';
	import AssetCardSelectable from '../AssetCardSelectable.svelte';
	import CrownGlyph from '../CrownGlyph.svelte';
	import DiceRollPanel from '../DiceRollPanel.svelte';
	import CardPicker from '../plans/CardPicker.svelte';
	import FormField from '../plans/FormField.svelte';
	import BuffetTabs, { type BuffetTab } from '../plans/shared/BuffetTabs.svelte';
	import { isBlankAsset } from '#lib/assets/assetRisk.js';
	import {
		canBearTitle,
		charactersOver,
		notePrefill as prefillOf,
		titleNoteScope,
		titleWords,
		peerIsFull,
		plainNote,
		titleNoteWait,
	} from '#lib/shakeUp/shakeUpTitle.js';
	import { onStep, stepKey, type OfStep, shakeUpBody } from '#lib/shakeUp/shakeUpStep.js';
	import {
		afterFailedRead,
		isHeld,
		showsTap,
		type AcceptedPick,
		type OpenSpend,
		type PickTap,
	} from '#lib/shakeUp/shakeUpPick.js';
	import { isRefusal, noError, shownError, type StepError } from '#lib/plans/stepError.js';
	import { playerColor, playerColorByID } from '#lib/players/playerColor.js';
	import { shakeUpWaitingOn, type WaitingOnState } from '#lib/table/waitingOn.js';
	import { stepHeading } from '#lib/table/stepHeading.js';
	import StepCell from '#lib/components/shared/StepCell.svelte';
	import { refresher } from '#lib/sync/refresher.js';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { SHAKE_UP_EVENTS, TABLE_RESYNCED } from '#lib/sync/ws.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import Chip from '#lib/components/shared/Chip.svelte';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import TableRoster from '#lib/components/shared/TableRoster.svelte';
	import ToneMark from '#lib/components/shared/ToneMark.svelte';
	import CostLine from '#lib/components/shared/CostLine.svelte';
	import TokenPips, { type PipRow } from '#lib/components/shared/TokenPips.svelte';
	import ReactControls from './shakeup/ReactControls.svelte';
	import {
		announcePips,
		lineSentence,
		ownPips,
		pastLine,
		payLine,
		roundLine,
		sealedPips,
		settledPips,
		spentIn,
		splitMove,
	} from '#lib/shakeUp/shakeUpReact.js';
	import { useSavedText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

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
		/** True while this view draws a faded copy of another player's screen. The table page fades the
		 *  step heading with it, so the heading, the body and the "Ping me" row switch together: a
		 *  reactor who has picked keeps their own live screen (`ownPicked`) and their heading with it. */
		watchingCopy?: boolean;
		/** A snapshot to draw from at once, as if refresh() had already returned it. The table never
		 *  passes one (it fetches on mount); it lets a test render each step on the server, where
		 *  onMount doesn't run. */
		snapshot?: ShakeUpSnapshot;
	}
	let {
		gameID,
		game,
		players,
		assets,
		rankings,
		currentPlayerID,
		activeRoll = $bindable(),
		activeRollDice = $bindable(),
		activeRollParticipants = $bindable(),
		waitingOn = $bindable(),
		watchingCopy = $bindable(false),
		snapshot,
	}: Props = $props();

	let tokens = $state<ShakeUpTokensRow[]>([]);
	let options = $state<ShakeUpOptionInfo[]>([]);
	let claimableTitles = $state<ClaimableTitle[]>([]);
	let openSpend = $state<OpenSpend | null>(null);
	let currentActor = $state<number | null>(null);
	let currentRollerID = $state<number | null>(null);
	// The act the snapshot's options belong to.
	let act = $state<string | null>(null);
	// Split by lifetime (adr/ERROR_HANDLING_PLAN.md): loadError explains stale
	// shake-up state and is owned by refresh(), which runs on every WS event;
	// `failed` explains one control the player just used. Sharing one
	// variable meant a refresh could erase a message the player hadn't read.
	let loadError = $state('');
	// `lost` is a pick or take-back that heard no answer: its line goes once a read shows it landed.
	let failed = $state<StepError & { lost?: PickTap }>(noError);
	let busy = $state(false);
	// The server's answer to an accepted pick or take-back, not drawn: the next read replaces it, and a
	// failed one draws it (lib/shakeUp/shakeUpPick.ts).
	let held = $state<AcceptedPick | null>(null);
	const holding = $derived(isHeld(openSpend, held));
	// False until the first snapshot arrives (fetched or passed in): before that, "nobody has
	// a token" would be a guess drawn from empty state.
	let loaded = $state(false);

	function apply(data: ShakeUpSnapshot) {
		loaded = true;
		held = null;
		tokens = data.tokens;
		options = data.options ?? [];
		claimableTitles = data.claimable_titles ?? [];
		openSpend = data.open_spend ?? null;
		currentActor = data.current_actor ?? null;
		currentRollerID = data.current_roller_id ?? null;
		act = data.shake_up_category ?? null;
	}
	// The step the snapshot shows (lib/shakeUp/shakeUpStep.ts). A refusal, an accepted answer and a half-made
	// pick are each filed under the step they were made on, and count only while it is still this one.
	const stepNow = $derived(
		stepKey({
			act,
			spendID: openSpend?.spend.id ?? null,
			actorID: currentActor,
			actorTokens: tokens.find((t) => t.id === currentActor)?.shake_up_tokens ?? 0,
		}),
	);
	// An error stays for as long as what it was about is still open.
	const actionError = $derived(shownError(failed, stepNow));
	$effect(() => {
		if (failed.lost && showsTap(openSpend, failed.lost)) failed = noError;
	});
	// An announce or a commit the server took. Its step is done: nothing on it can be sent again, and it
	// keeps showing what was sent until the refetch brings the next one. `words` is the text field's.
	let settled = $state<OfStep<{ words: string }> | null>(null);
	const accepted = $derived(onStep(settled, stepNow));
	const locked = $derived(busy || accepted != null);
	untrack(() => {
		if (snapshot) apply(snapshot);
	});

	// Only the newest refresh may land (lib/sync/latestOnly.ts): a pick's own refresh and a WebSocket
	// event's can be in flight together, and an older GET answering last would put the previous
	// round's snapshot back over the newer one. A failed one assigns nothing (the last snapshot stays).
	// A failed read is asked again once, a moment later (lib/sync/refresher, lib/sync/retryOnce): a spender left on a
	// frozen screen has the next event or resync to read it anyway, but nothing says one is coming.
	const reads = refresher(
		() => getShakeUp(gameID),
		(data) => {
			apply(data);
			// Cleared on success, not on entry, so a failed refresh leaves the
			// last message up rather than blanking it mid-flight.
			loadError = '';
		},
		(e) => {
			loadError = e instanceof Error ? e.message : 'Could not load shake-up state.';
			({ open: openSpend, held } = afterFailedRead(openSpend, held));
		},
	);
	onDestroy(reads.destroy);
	const refresh = reads.refresh;

	onMount(refresh);

	// The nine Shake-Up events, and the page's resync: the socket replays nothing after a reconnect,
	// so a phone that slept through a move would show the old step until somebody moved again.
	useWindowEvents([...SHAKE_UP_EVENTS, TABLE_RESYNCED], () => {
		void refresh(); /* catches its own errors */
	});

	// ── Waiting-on derivation ────────────────────────────────────────────────
	// Both steps are strictly sequential turn order, so the pure function
	// (lib/table/waitingOn.ts) always names exactly one party (or, mid-reaction-
	// window, the set of pending reactors) — see its vitest coverage.
	const computedWaitingOn = $derived(
		shakeUpWaitingOn({
			step: game.shake_up_step,
			currentRollerID,
			openSpend: openSpend
				? {
						spend: { player_id: openSpend.spend.player_id },
						pendingReactorIDs: openSpend.pending_reactor_ids,
						commitReady: openSpend.commit_ready,
					}
				: null,
			currentActor,
		}),
	);
	$effect(() => {
		waitingOn = computedWaitingOn;
	});
	// The clock in the token rows marks whoever the game is waiting on, from the
	// same derivation as the player row's clocks, so the two can't disagree.
	const waitingPlayerIDs = $derived(
		new Set(computedWaitingOn.waitees.flatMap((w) => (w.kind === 'player' ? [w.playerID] : []))),
	);

	// Whose screen this is. The game waits on one step at a time (computedWaitingOn, below):
	// a viewer it waits on sees their own live screen; any other viewer sees a copy of the first
	// waiting player's, drawn AS them (round 16). `currentPlayerID` is only the real viewer from
	// here on: a viewer's own reaction, and the roll panel's belt. The roster's "You" is the screen
	// player's, like everything else on the screen.
	const heading = $derived(stepHeading(computedWaitingOn, currentPlayerID, players));
	// A reactor who has picked is no longer one the game waits on, but keeps their own live screen
	// until the round resolves (R21-155): their pick is sealed and still theirs to take back.
	const ownPicked = $derived(
		openSpend != null &&
			openSpend.round_open &&
			currentPlayerID != null &&
			openSpend.spend.player_id !== currentPlayerID &&
			openSpend.picked_ids.includes(currentPlayerID),
	);
	const copyOf = $derived(!ownPicked && heading?.watching ? heading.copyOf : null);
	const copy = $derived(copyOf != null);
	$effect(() => {
		watchingCopy = copy;
	});
	const screenPlayerID = $derived(copyOf ?? currentPlayerID);

	// The screen player's tokens: a copy shows THEIR count and what they could do with it. A
	// viewer's own tokens appear only in their own reaction under the copy.
	const screenTokens = $derived(tokens.find((t) => t.id === screenPlayerID)?.shake_up_tokens ?? 0);
	// Whose turn it is to announce a spend (reverse-rank order, server-driven): the screen player's?
	const isScreenTurn = $derived(currentActor != null && currentActor === screenPlayerID);

	// ── Act tracker ──────────────────────────────────────────────────────────
	const CATEGORIES = ['esteem', 'knowledge', 'power'] as const;
	const CATEGORY_LABELS: Record<(typeof CATEGORIES)[number], string> = {
		esteem: 'Esteem',
		knowledge: 'Knowledge',
		power: 'Power',
	};
	const currentCategoryIndex = $derived(
		CATEGORIES.indexOf((game.shake_up_category ?? 'esteem') as (typeof CATEGORIES)[number]),
	);
	// The one explainer, "About the Shake-Up", starts shut in every act, the first
	// included: a shut disclosure costs one row, so the rules are offered above the
	// choice without pushing it down, and the owner wants a player to be able to read
	// them before deciding. One explainer, not two (owner, 2026-12-04).

	// Read-only reference of every option across all three acts (BuffetTabs). The tabs hold
	// only the lists; the one token line above them is BUFFET_ALWAYS, drawn once (owner, 2026-12-04).
	// Follows SHAKEUP_RULES.md's "List of Options", with its last sentence reworded by
	// owner ruling 2026-12-03: the turns are for choices, and cost rounds are sealed.
	const BUFFET_ALWAYS =
		'Each option costs 1 token. Others may spend their own tokens to raise or lower the cost by 1 per token. Players take turns making a choice until everyone is out.';
	const buffetTabs: BuffetTab[] = [
		{
			key: 'esteem',
			label: 'Esteem',
			opts: [
				{ key: 'take_peer', label: 'Take a peer asset' },
				{ key: 'take_artifact', label: 'Take an artifact asset' },
				{ key: 'break_resource', label: 'Break a resource asset' },
				{ key: 'bump_knowledge', label: 'Bump up on Knowledge' },
			],
		},
		{
			key: 'knowledge',
			label: 'Knowledge',
			opts: [
				{ key: 'take_resource', label: 'Take a resource asset' },
				{ key: 'break_holding', label: 'Break a holding asset' },
				{ key: 'break_peer', label: 'Break a peer asset' },
				{ key: 'bump_power', label: 'Bump up on Power' },
			],
		},
		{
			key: 'power',
			label: 'Power',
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
			.filter((r) => r.category === cat && r.player_id !== null)
			.sort((a, b) => b.rank - a.rank)
			.map((r) => r.player_id as number);
	});
	// The token pools list, in turn order, as the Players the shared roster draws.
	const turnPlayers = $derived(turnOrder.flatMap((id) => players.find((p) => p.id === id) ?? []));
	function actTokensOf(id: number): number {
		return tokens.find((t) => t.id === id)?.act_tokens ?? 0;
	}
	function tokensOf(id: number): number {
		return tokens.find((t) => t.id === id)?.shake_up_tokens ?? 0;
	}

	// ── Step 2: announce spend ──────────────────────────────────────────────
	// The draft is local, so a refresh keeps a half-made pick. It is dropped with its step (see dropDraft).
	let pickedOption = $state<string>('');
	let pickedAssetID = $state<number | ''>('');
	// Break options tear one marginalia, so the breaker also picks which.
	let pickedMarginaliaID = $state<number | ''>('');
	// Claim-a-title picks a title id + the peer (one of mine, with a free slot)
	// that receives it + optional freeform marginalia flavor.
	let pickedTitleID = $state<string>('');
	const titleFlavor = useSavedText(() =>
		currentPlayerID === screenPlayerID && pickedTitleID ? `shakeup:title:${pickedTitleID}` : null,
	);
	const pickedOptionInfo = $derived(options.find((o) => o.Key === pickedOption));
	const isClaimTitle = $derived(pickedOptionInfo?.Key === 'claim_title');

	// Take/break asset-type filters, keyed off the option key (matches the
	// backend's expectedTakeType/expectedBreakType in handler/shake_up.go).
	const TAKE_ASSET_TYPE: Record<string, AssetType> = {
		take_peer: 'peer',
		take_artifact: 'artifact',
		take_resource: 'resource',
		take_holding: 'holding',
	};
	const BREAK_ASSET_TYPE: Record<string, AssetType> = {
		break_resource: 'resource',
		break_holding: 'holding',
		break_peer: 'peer',
		break_artifact: 'artifact',
	};
	const isTakeOption = $derived(pickedOption in TAKE_ASSET_TYPE);
	const targetAssetType = $derived<AssetType | null>(
		TAKE_ASSET_TYPE[pickedOption] ?? BREAK_ASSET_TYPE[pickedOption] ?? null,
	);
	// Take options exclude the spender's own assets (ruling 8 — a no-op);
	// break options may target any owner's asset, including the spender's own.
	const targetableAssets = $derived(
		targetAssetType == null
			? []
			: assets.filter(
					(a) =>
						a.asset_type === targetAssetType && !a.is_destroyed && (!isTakeOption || a.owner_id !== screenPlayerID),
				),
	);
	function selectTargetAsset(id: number | null) {
		pickedAssetID = id ?? '';
		pickedMarginaliaID = '';
	}

	// My own peers that can take a title (owner, 2026-12-15): one with a free marginalia slot
	// (positions 1–4; torn marginalia still occupy their slot), or a full one with an intact
	// marginalia that bears no title yet, which the title is then written onto. The server's
	// titleRoom is the same test.
	const titleablePeers = $derived(
		assets.filter(
			(a) => a.owner_id === screenPlayerID && a.asset_type === 'peer' && !a.is_destroyed && canBearTitle(a),
		),
	);
	// Intact (un-torn) marginalia on the chosen asset — the breakable choices.
	const pickedAsset = $derived(pickedAssetID === '' ? null : (assets.find((a) => a.id === pickedAssetID) ?? null));
	const breakableMarginalia = $derived((pickedAsset?.marginalia ?? []).filter((m) => !m.is_torn));
	// The peer to bear a title has no free slot: no new marginalia, so no text to write
	// yet. The title goes onto one of its marginalia when the cost is settled (the pay screen).
	const pickedPeerFull = $derived(isClaimTitle && pickedAsset != null && peerIsFull(pickedAsset));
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
			(!isClaimTitle || (pickedTitleID !== '' && pickedAssetID !== '')),
	);

	async function announce() {
		// A copy announces nothing, whatever it shows (the belt over copyGuard).
		if (copy || !announceReady || locked) return;
		busy = true;
		failed = noError;
		// Taken before the await: the announce's own broadcast and read can move the screen on first.
		const step = stepNow;
		const words = titleFlavor.value;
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
				// A full peer's words are written when the cost is settled, onto the marginalia picked then.
				if (!pickedPeerFull && titleFlavor.value.trim()) body.title_flavor = titleFlavor.value.trim();
			}
			const sent = titleFlavor.sending();
			await shakeUpSpend(gameID, body);
			sent();
			// The draft stays drawn, and the going pip with it, until the open spend is: its step ends then.
			settled = { step, value: { words } };
			// Not awaited: `busy` is every control's, so a read that hangs here would hold the next step's
			// too, drawn by a later event's read. `accepted` is what keeps this form quiet.
			void refresh();
		} catch (e) {
			failed = { step, text: e instanceof Error ? e.message : 'Could not announce spend.' };
		} finally {
			busy = false;
		}
	}

	// ── Reacting: one sealed pick a round ───────────────────────────────────
	// The stepper's value for the open round: +n raises the extra cost, -n lowers it (what runs past
	// 0 is a counteract against raises), 0 lets it stand. Nothing is spent until the round resolves.
	// A new round opens with nothing set.
	let move = $state(0);
	let moveKey = '';
	$effect(() => {
		const key = `${openSpend?.spend.id}:${openSpend?.round}`;
		if (key !== moveKey) {
			moveKey = key;
			move = 0;
		}
	});
	// The viewer's own pick in the open round, from the server (never anyone else's), and never on a
	// copy: a copy is drawn as another player, with nothing picked.
	const myPick = $derived(copy ? null : (openSpend?.my_pick ?? null));
	const shownMove = $derived(myPick ? myPick.move : copy ? 0 : move);
	function step(delta: 1 | -1) {
		if (copy || myPick || busy || holding) return;
		move = Math.max(-screenTokens, Math.min(screenTokens, move + delta));
	}

	// A pick or a take-back. The server's acceptance is held (lib/shakeUp/shakeUpPick.ts) and a refusal or a lost
	// answer says so; either way the screen then reads again, after a 409 too (the round resolved, or a
	// pick from another tab landed first), so it never keeps drawing what the server refused. The read is
	// not awaited: `busy` is every control's, so a read that hangs would hold the next round's too. It is
	// sent right after the answer is held, with no await between, so no older read can replace or draw it.
	// `busy` and then `holding` keep the controls shut, so two quick taps send one move.
	async function pick() {
		if (copy || !openSpend || currentPlayerID == null || busy || holding || myPick) return;
		busy = true;
		failed = noError;
		const step = stepNow;
		const tap = { spendID: openSpend.spend.id, round: openSpend.round, viewerID: currentPlayerID, move };
		try {
			const answer = await shakeUpPick(gameID, tap.spendID, tap.round, tap.move);
			held = { ...tap, pick: answer.pick, resolved: answer.resolved };
		} catch (e) {
			const text = e instanceof Error ? e.message : 'Could not react.';
			failed = { step, text, lost: isRefusal(e) ? undefined : tap };
		} finally {
			busy = false;
		}
		void refresh();
	}
	// Takes the pick back, reopening the controls with what you had set.
	async function withdraw() {
		if (copy || !openSpend || currentPlayerID == null || !myPick || busy || holding) return;
		busy = true;
		failed = noError;
		const step = stepNow;
		const tap = { spendID: openSpend.spend.id, round: openSpend.round, viewerID: currentPlayerID, move: null };
		move = myPick.move;
		try {
			await shakeUpWithdraw(gameID, tap.spendID, tap.round);
			held = { ...tap, pick: null };
		} catch (e) {
			const text = e instanceof Error ? e.message : 'Could not take the pick back.';
			failed = { step, text, lost: isRefusal(e) ? undefined : tap };
		} finally {
			busy = false;
		}
		void refresh();
	}

	// ADR-008 "pay or abandon": intent is required once the cost was raised
	// (extra > 0); the plain no-intent form is only valid when extra === 0,
	// where the spend auto-commits regardless of what's passed.
	async function commit(intent?: 'pay' | 'abandon') {
		// Only the spender commits; a copy of their screen never does (the belt over copyGuard).
		if (copy || !openSpend || locked) return;
		// A claimed title on a peer with all four slots full goes on the marginalia picked below, worded
		// as typed. An abandon needs neither, and never waits on them.
		const carrying = intent !== 'abandon' && titleNeedsNote;
		if (carrying && !titleNoteReady) return;
		busy = true;
		failed = noError;
		const step = stepNow;
		try {
			// Everything the answer's handling needs is taken before the await: the commit's own broadcast
			// can arrive, and the spend's refetch land, before its answer does, by which time `openSpend`
			// is null (or the next spend) and the pick has been cleared.
			const spendID = openSpend.spend.id;
			const noteID = carrying && pickedNoteID !== '' ? pickedNoteID : null;
			const words = titleNoteText.value;
			const sent = titleNoteText.sending();
			await shakeUpCommit(
				gameID,
				spendID,
				intent,
				noteID != null ? { marginaliaID: noteID, text: words.trim() } : undefined,
			);
			// Accepted: the saved copy goes first, so nothing after it can stop that (a reload, or the
			// next claim on this peer, must not bring old words back). The pay screen is done and the field
			// keeps what it showed until the spend closes: left to itself it would fall back to the prefill
			// for as long as the refetch takes, as if other words had been sent.
			sent();
			settled = { step, value: { words } };
			// Read for itself, as announce does: the socket may be too far gone to bring the news. A read that
			// fails is said as one (loadError) and asked again; the payment stands. Not awaited, as there.
			void refresh();
		} catch (e) {
			failed = { step, text: e instanceof Error ? e.message : 'Could not commit.' };
		} finally {
			busy = false;
		}
	}

	const isScreenSpend = $derived(openSpend != null && openSpend.spend.player_id === screenPlayerID);
	// The extra cost the server keeps between 0 and CAN'T AFFORD (ADR-008 §1's floor), so the cost is
	// never below the base. Once the window has closed it is what the spender pays.
	const extra = $derived(openSpend?.extra ?? 0);
	const runningCost = $derived(openSpend ? openSpend.spend.base_cost + extra : 0);
	const affordable = $derived(screenTokens >= extra);
	const commitReady = $derived(openSpend?.commit_ready ?? true);
	// The window is open while picks are being taken: the reactors' screens. Once it closes the cost is
	// fixed (owner, 2026-12-03) and the spender's pay screen, or a copy of it, is all there is.
	const reacting = $derived(openSpend?.round_open ?? false);
	// Which body the open step draws, for the next one to settle in (StepCell).
	const drawnBody = $derived(shakeUpBody(game.shake_up_step, openSpend != null, reacting, isScreenTurn));
	// What the stepper's number does from where the round started. The server works out the same sum.
	const parts = $derived(splitMove(shownMove, extra, openSpend?.cant_afford ?? 0));

	// ── The spend's sections ─────────────────────────────────────────────────
	const spenderName = $derived(players.find((p) => p.id === openSpend?.spend.player_id)?.display_name ?? 'someone');
	const spenderColour = $derived(playerColorByID(openSpend?.spend.player_id ?? null, players));
	const colourOf = (id: number | null): string => playerColorByID(id ?? screenPlayerID, players);
	// Every player's tokens for the spend, the spender first (it is her choice), then the table's
	// turn order. Pips: yours empty from the right as your move is set; the spender's are hers to
	// pay with; another reactor's unspent are dotted while a round is sealed, since their fate isn't
	// known until the reveal.
	const pipRows = $derived.by<PipRow[]>(() => {
		const o = openSpend;
		if (!o) return [];
		const spenderID = o.spend.player_id;
		const order = [spenderID, ...turnOrder.filter((id) => id !== spenderID)];
		return order.flatMap((id) => {
			const player = players.find((p) => p.id === id);
			if (!player) return [];
			const pool = tokensOf(id);
			// Every token they had for the act, so the spent ones stay as faint pips. The spend's own
			// payments are a floor (a dev seed grants tokens with no roll to count them from).
			const thisSpend = id === spenderID ? o.spend.base_cost : spentIn(o.rounds, id);
			const spent = Math.max(actTokensOf(id) - pool, thisSpend);
			// On a copy the screen player's row is as sealed as anyone's: the copy shows what the viewer
			// may know of someone else's tokens, not a move nobody has picked.
			const kinds = !reacting
				? settledPips(pool, spent, id === spenderID ? Math.min(extra, pool) : 0)
				: id === spenderID
					? settledPips(pool, spent)
					: id === screenPlayerID && !copy
						? ownPips(pool, spent, parts)
						: sealedPips(pool, spent);
			return [{ player, kinds, waiting: waitingPlayerIDs.has(id) }];
		});
	});
	const actLabel = $derived(CATEGORY_LABELS[(game.shake_up_category ?? 'esteem') as (typeof CATEGORIES)[number]]);
	// The choice screen's rows: everyone's tokens for the act, the chooser first (it is their move), the
	// clock on whoever's turn it is. Once the chooser has picked an option their own row shows the one
	// token that announcing spends, as going. A copy draws no draft selection: the viewer's `pickedOption`
	// is theirs, never the chooser's, so a watcher's rows stay as the table holds them.
	const announceRows = $derived.by<PipRow[]>(() => {
		if (openSpend || game.shake_up_step !== 2) return [];
		const chooser = currentActor;
		const order = chooser != null ? [chooser, ...turnOrder.filter((id) => id !== chooser)] : turnOrder;
		return order.flatMap((id) => {
			const player = players.find((p) => p.id === id);
			if (!player) return [];
			const pool = tokensOf(id);
			const staged = id === chooser && !copy && isScreenTurn && pickedOption !== '';
			return [
				{
					player,
					kinds: announcePips(pool, Math.max(0, actTokensOf(id) - pool), staged),
					waiting: waitingPlayerIDs.has(id),
				},
			];
		});
	});
	const reactLine = $derived(
		roundLine({
			start: extra,
			cantAfford: openSpend?.cant_afford ?? 0,
			reach: screenTokens,
			parts,
			playerID: null,
		}),
	);
	const payModel = $derived(payLine({ extra, pool: screenTokens }));
	const lineWords = $derived(
		lineSentence({
			extra,
			spender: spenderName,
			spenderPool: tokensOf(openSpend?.spend.player_id ?? -1),
			start: extra,
			parts: copy ? undefined : parts,
		}),
	);
	// A finished round stays drawn only once a second round opens: "round" is said nowhere before.
	const pastRounds = $derived(reacting ? (openSpend?.rounds ?? []) : []);

	const spendOptionInfo = $derived.by(() => {
		const spend = openSpend;
		if (!spend) return undefined;
		return options.find((o) => o.Key === spend.spend.option_key);
	});
	// The option phrase without its trailing period, echoing the backend's
	// shakeUpOptionPhrase (handler/system_posts.go) used for the chat log.
	const spendPhrase = $derived((spendOptionInfo?.Description ?? openSpend?.spend.option_key ?? '').replace(/\.$/, ''));
	const spendTargetAsset = $derived.by(() => {
		const spend = openSpend;
		if (!spend || spend.spend.target_asset_id == null) return undefined;
		return assets.find((a) => a.id === spend.spend.target_asset_id);
	});

	// ── A claimed title on a peer whose four slots are full ─────────────────
	// Owner, 2026-12-15: the spender picks one of the peer's marginalia and rewrites it to carry the
	// title ("let the player edit an existing note to add the title"; the Prologue already lets a
	// character hold several titles). It is asked when the cost is settled, beside Commit or Pay, and
	// only if the peer has no free slot at that moment, so one place covers a peer that was full at the
	// announce and one that filled up while the spend was open (a note added in the retinue).
	// The retinue's own editor is tied to its card's state (which asset and note it edits, its
	// suggestions), so this field is built from the same parts: RecordField and useSavedText.
	const claimPeer = $derived(openSpend?.spend.option_key === 'claim_title' ? spendTargetAsset : undefined);
	// The spend's own title on one of the peer's marginalia means the claim has LANDED, not that it
	// failed: the server titles it and broadcasts marginalia.updated (or .added) a moment before the
	// spend's own refetch shows it committed. Until the spend closes the picker is kept as it was
	// (what it asked, which marginalia, the words in the field), the notice stays away, and the
	// buttons wait; nothing here reads the landing as "torn or titled meanwhile".
	const spendTitleID = $derived(openSpend?.spend.target_title_id ?? null);
	const bearsSpendTitle = (m: { title?: string | null }) => spendTitleID != null && m.title === spendTitleID;
	const claimLanded = $derived(claimPeer?.marginalia.some(bearsSpendTitle) ?? false);
	// What the picker asked, and the picked marginalia's words, as they were before the claim landed.
	let askedBeforeLanding = $state<boolean | null>(null);
	let pickedBeforeLanding = $state<{ id: number; text: string } | null>(null);
	$effect(() => {
		if (claimLanded) return;
		askedBeforeLanding = claimPeer != null && peerIsFull(claimPeer);
		const m = pickedNoteID === '' ? null : claimPeer?.marginalia.find((x) => x.id === pickedNoteID);
		pickedBeforeLanding = m ? { id: m.id, text: m.text } : null;
	});
	const titleNeedsNote = $derived(
		claimLanded && askedBeforeLanding != null ? askedBeforeLanding : claimPeer != null && peerIsFull(claimPeer),
	);
	const pickableNotes = $derived(
		claimPeer?.marginalia.filter((m) => plainNote(m) || (claimLanded && bearsSpendTitle(m))) ?? [],
	);
	/** A tile's words: the picked marginalia keeps its pre-claim words while the claim lands. */
	const tileText = (m: { id: number; text: string; title?: string | null }) =>
		bearsSpendTitle(m) && pickedBeforeLanding?.id === m.id ? pickedBeforeLanding.text : m.text;
	// The spender's own pick; a copy draws none (it is drawn as the spender, who has picked nothing yet).
	let pickedNoteID = $state<number | ''>('');
	// What is picked belongs to the step it was picked on (lib/shakeUp/shakeUpStep.ts): a new spend starts with
	// nothing, and so does a later turn or act, whichever device or player moved the table on.
	let draftStep = '';
	$effect(() => {
		if (stepNow === draftStep) return;
		draftStep = stepNow;
		dropDraft();
	});
	function dropDraft() {
		pickedOption = '';
		pickedAssetID = '';
		pickedMarginaliaID = '';
		pickedTitleID = '';
		pickedNoteID = '';
	}
	const shownNoteID = $derived(copy ? '' : pickedNoteID);
	const pickedNote = $derived(
		shownNoteID === '' ? null : (claimPeer?.marginalia.find((m) => m.id === shownNoteID) ?? null),
	);
	const titleName = $derived(openSpend?.title_name ?? 'the title');
	// What the field opens with: the title's words first (the player's own wording from the announce,
	// else the title's name), then the marginalia as it reads. An untouched field follows the
	// marginalia if it is edited meanwhile; typed words are kept, whatever it has become (keepWords).
	const notePrefill = $derived(
		pickedNote ? prefillOf(tileText(pickedNote), titleWords(openSpend?.spend.title_flavor, titleName)) : '',
	);
	const titleNoteText = useSavedText(
		() =>
			currentPlayerID === screenPlayerID && !copy && openSpend && pickedNoteID !== ''
				? titleNoteScope(openSpend.spend.id, pickedNoteID)
				: null,
		() => notePrefill,
		{ keepWords: true },
	);
	// What the Commit / Pay button waits on. 'lost': torn or titled since it was picked, so the words
	// stay in the field and the button waits. 'landed': the claim is already in (see above).
	const titleNoteBlock = $derived(
		titleNoteWait({
			needsNote: titleNeedsNote,
			picked: pickedNote,
			landed: accepted != null || (pickedNote != null && bearsSpendTitle(pickedNote)),
			pickedID: shownNoteID,
			text: titleNoteText.value,
		}),
	);
	const titleNoteReady = $derived(titleNoteBlock == null);
</script>

<div class="shake-up">
	<!-- The screen's frame is the actor's screen too, so it is faded in a copy like the open step below
	     (round 16, then the 2026-12-08 fade): the act track, the rules and the token pools, the last drawn as the screen
	     player ("You" is them). It is a second switch rather than one around everything because the step
	     below also carries the copy's inert guard, which the frame doesn't need: its disclosures and tabs
	     only read. The chips above the page and the who-line stay the viewer's own, outside it. -->
	<div data-watching={copy}>
		<!-- The rules: the act track, then the one explainer under it, shut (owner, 2026-12-04).
	     Its sub-heading What can happen? holds the one token line and the act tabs, so the
	     whole group is one list of rows, 4px apart. -->
		<div class="rules">
			<!-- The acts as a track, not three boxes: the one in play is deep gold with a
	     gold line under it; a finished one is faint and carries a tick, so "done"
	     doesn't rest on colour; the ones to come are plain. The step is the
	     heading's to say, so the track names none. Nothing here is pressable, so
	     nothing is outlined. -->
			<ol class="act-tracker" role="list" aria-label="Shake-Up acts">
				{#each CATEGORIES as cat (cat)}
					{const done = $derived(CATEGORIES.indexOf(cat) < currentCategoryIndex)}
					<li
						class="act"
						class:current={cat === game.shake_up_category}
						class:done
						aria-current={cat === game.shake_up_category ? 'step' : undefined}
					>
						<span class="act-name">{CATEGORY_LABELS[cat]}</span>
						{#if done}
							<svg
								class="act-tick"
								viewBox="0 0 24 24"
								width="13"
								height="13"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								role="img"
								aria-label="done"
							>
								<path d="M5 12.5l4.5 4.5L19 7.5" />
							</svg>
						{/if}
					</li>
				{/each}
			</ol>

			<HelpDisclosure title="About the Shake-Up" id="shake-up-intro">
				<div class="explainer-body">
					<p class="intro-text">
						This is the finale. Over three acts — Esteem, then Knowledge, then Power — each player rolls to earn tokens,
						then spends them in turn to take, break, rise, and claim. Take stock of everything that's happened over the
						last thirteen rows of the public record, and embrace this last moment: once Power is settled, the game ends.
					</p>
					<div class="explainer-rule">
						<h3 class="sub-heading">What can happen?</h3>
						<p class="choices-note rule-always">{BUFFET_ALWAYS}</p>
						<BuffetTabs tabs={buffetTabs} defaultTab={game.shake_up_category ?? 'esteem'} />
					</div>
				</div>
			</HelpDisclosure>
		</div>

		<!-- Load errors explain the state below being stale. The action slot is
	     further down, under the spend controls. -->
		{#if loadError}<ErrorText message={loadError} />{/if}

		<!-- The roll still lists the table's tokens as counts. Choosing a spend and reacting to one draw
	     them as TOKENS FOR <the act> pips, the same rows the open spend carries (round 21 and the
	     owner's ruling of 2026-12-03: the 1-token cost must be plain when choosing). -->
		{#if !openSpend && game.shake_up_step === 2}
			<!-- Not before the first snapshot: with no tokens loaded every row would read "none". -->
			{#if loaded}
				<section class="tokens-panel">
					<h3 class="sub-heading">Tokens for {actLabel}</h3>
					<TokenPips rows={announceRows} {screenPlayerID} />
				</section>
			{/if}
		{:else if !openSpend}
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
		{/if}
	</div>

	<!-- The open step: the player's own live screen, or an inert, faded copy of the first waiting
	     player's (app.css [data-watching], lib/plans/copyGuard.ts). The switch adds no box. The frame
	     above has its own switch, without the guard. -->
	<StepCell watching={copy} step={drawnBody} releaseScroll>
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
				<section class="step spend-panel" data-screen={reacting ? 'react' : 'pay'}>
					<!-- THE CHOICE: what the table is reacting to, under the heading that names it. -->
					<div class="part choice">
						<h3 class="sub-heading">The choice</h3>
						<p class="spend-phrase">
							<PlayerName {players} id={openSpend.spend.player_id} />
							announced: {spendPhrase}.
						</p>
						{#if spendTargetAsset}
							{#snippet ownedBy()}<OwnerLine {players} id={spendTargetAsset.owner_id} />{/snippet}
							<AssetCardSelectable
								asset={spendTargetAsset}
								ownerColor={playerColor(players.find((pl) => pl.id === spendTargetAsset.owner_id))}
								viewerID={screenPlayerID}
								ownerLabel={!copy && spendTargetAsset.owner_id === screenPlayerID ? 'Your own' : undefined}
								ownerNote={!copy && spendTargetAsset.owner_id === screenPlayerID ? undefined : ownedBy}
							/>
						{/if}
					</div>

					<!-- TOKENS FOR <the act>: every player's tokens as pips, right above the line that spends them. -->
					<div class="part tokens">
						<h3 class="sub-heading">Tokens for {actLabel}</h3>
						<TokenPips rows={pipRows} {screenPlayerID} />
					</div>

					{#if reacting}
						<!-- CHANGE THE COST: the reactor's screen (live, or the faded copy of the first waiting
					     reactor's, nothing picked). A finished round is drawn only once a second round opens. -->
						<div class="part cost">
							<h3 class="sub-heading">Change the cost</h3>
							<div class="lines">
								{#each pastRounds as rd (rd.round)}
									<div class="round">
										<p class="round-label">Round {rd.round}</p>
										<CostLine
											model={pastLine(rd, openSpend?.cant_afford ?? 0)}
											label={`Round ${rd.round}: the cost went from ${rd.start_extra} to ${rd.end_extra} extra.`}
											{colourOf}
											{spenderColour}
											ownColour={colourOf(null)}
										/>
									</div>
								{/each}
								{#if pastRounds.length > 0}<p class="round-label">Round {openSpend.round}</p>{/if}
								<CostLine model={reactLine} label={lineWords} {colourOf} {spenderColour} ownColour={colourOf(null)} />
							</div>
							<ReactControls
								move={shownMove}
								pool={screenTokens}
								start={extra}
								cantAfford={openSpend?.cant_afford ?? 0}
								{parts}
								locked={myPick != null}
								busy={busy || holding}
								onStep={step}
								onPick={pick}
								onUndo={withdraw}
							/>
						</div>
					{:else if isScreenSpend}
						<!-- THE EXTRA COST: the spender's line from 0 to what she holds, her pips over what she'd pay. -->
						<div class="part cost">
							<h3 class="sub-heading">The extra cost</h3>
							<CostLine model={payModel} label={lineWords} {colourOf} {spenderColour} ownColour={colourOf(null)} />
							{#snippet titleNotePicker()}
								<!-- The peer to bear the title has no free slot (owner, 2026-12-15): pick the marginalia
								     that carries it and rewrite it as it should read. Torn ones can't carry it, and neither can one
								     that already bears a title (a marginalia holds one). A copy draws it greyed, nothing picked. -->
								<div class="title-note">
									<h4 class="title-note-heading">Marginalia to carry {titleName}</h4>
									{#if pickableNotes.length === 0 && pickedNote == null}
										<Notice tone="danger">
											None of {claimPeer?.name ?? 'this peer'}'s marginalia can carry a title now (each is torn or
											already titled).
										</Notice>
									{:else}
										<div class="su-notes" role="group" aria-label="Marginalia to carry the title">
											{#each pickableNotes as m (m.id)}
												{const picked = $derived(shownNoteID === m.id)}
												<button
													type="button"
													class="m-tile su-note"
													class:picked
													aria-pressed={picked}
													disabled={locked}
													onclick={() => (pickedNoteID = picked ? '' : m.id)}
												>
													<span class="su-note-text">{tileText(m)}</span>
													{#if picked}<span class="su-tick"><ToneMark tone="success" size={14} /></span>{/if}
												</button>
											{/each}
										</div>
									{/if}
									{#if pickedNote}
										<RecordField left>
											<textarea
												class="title-note-input"
												aria-label="The marginalia as it will read"
												value={accepted ? accepted.words : titleNoteText.value}
												oninput={(e) => (titleNoteText.value = e.currentTarget.value)}
												disabled={locked}
												rows={3}></textarea>
										</RecordField>
										{#if titleNoteBlock === 'lost'}
											<Notice tone="danger" live>
												This marginalia can no longer carry the title (it was torn or titled meanwhile). Choose another.
											</Notice>
										{:else if titleNoteBlock === 'empty'}
											<!-- A cleared field stays cleared (it is the player's own text), so say why Commit waits. -->
											<ErrorText message="Write what this marginalia should say to continue." />
										{:else if titleNoteBlock === 'long'}
											<ErrorText
												message={`${charactersOver(titleNoteText.value)} characters over the ${TEXT_LIMITS.MARGINALIA} limit: shorten it to continue.`}
											/>
										{/if}
									{/if}
								</div>
							{/snippet}
							{#if !commitReady}
								<!-- Nothing to say: who the table is waiting on is the who-line's. -->
							{:else if extra === 0}
								{#if titleNeedsNote}{@render titleNotePicker()}{/if}
								<div class="form-actions">
									<button class="action-btn primary" disabled={locked || !titleNoteReady} onclick={() => commit()}>
										{busy ? '…' : 'Commit'}
									</button>
								</div>
							{:else if affordable}
								<!-- ADR-008: the cost was raised and the spender can afford it: Pay or Abandon is
							     their real choice, not a forced completion. Abandon never waits on the marginalia. -->
								{#if titleNeedsNote}{@render titleNotePicker()}{/if}
								<div class="form-actions">
									<button class="action-btn primary" disabled={locked || !titleNoteReady} onclick={() => commit('pay')}>
										{busy ? '…' : `Pay ${extra} more`}
									</button>
									<button class="action-btn secondary" disabled={locked} onclick={() => commit('abandon')}>
										{busy ? '…' : 'Abandon'}
									</button>
								</div>
							{:else}
								<!-- Forced abandon: the raise exceeds what's left in the spender's pool, so Pay
							     isn't offered, only Abandon. The purchase is lost with no say in it, so the
							     loss (danger) tone. -->
								<Notice tone="danger">
									{#if copy}The cost was raised to {runningCost}, {extra} more than <PlayerName
											{players}
											id={screenPlayerID}
										/> committed to. <PlayerName {players} id={screenPlayerID} /> has only {screenTokens}
										token{screenTokens === 1 ? '' : 's'} left and can't pay it. The spend must be abandoned.{:else}The
										cost was raised to {runningCost}, {extra} more than you committed to — you only have {screenTokens}
										token{screenTokens === 1 ? '' : 's'} left, so you can't pay it. The spend must be abandoned.{/if}
								</Notice>
								<div class="form-actions">
									<button class="action-btn primary" disabled={locked} onclick={() => commit('abandon')}>
										{busy ? '…' : 'Abandon'}
									</button>
								</div>
							{/if}
						</div>
					{/if}
				</section>
			{:else if isScreenTurn}
				<section class="step">
					<!-- Inert once the announce is accepted: the open spend is on its way. -->
					<div class="announce-form" inert={accepted != null}>
						<div class="su-chip-row" role="group" aria-label="Option to spend a token on">
							{#each options as opt (opt.Key)}
								<Chip
									selected={pickedOption === opt.Key}
									onclick={() => {
										pickedOption = pickedOption === opt.Key ? '' : opt.Key;
										pickedAssetID = '';
										pickedMarginaliaID = '';
										pickedTitleID = '';
									}}
								>
									{opt.Description.replace(/\.$/, '')}
								</Chip>
							{/each}
						</div>
						{#if pickedOptionInfo?.NeedsAsset}
							<CardPicker
								viewerID={screenPlayerID}
								label="Target asset"
								items={targetableAssets}
								{players}
								ownerLabel={(a) => (a.owner_id === screenPlayerID ? 'Your own' : undefined)}
								showOwner
								selected={pickedAssetID === '' ? null : pickedAssetID}
								onSelect={selectTargetAsset}
							/>
						{/if}
						{#if pickedOptionInfo?.NeedsMarginalia && pickedAssetID !== ''}
							<FormField label="Marginalia to tear (breaking tears one)">
								{#if pickedIsBlank}
									<Notice tone="warning">This asset has no marginalia — breaking it destroys it outright.</Notice>
								{:else if breakableMarginalia.length === 0}
									<p class="muted-text">This asset has no intact marginalia to tear.</p>
								{:else}
									<!-- A note is a small game piece, so picking one is the piece's
								     selected state: the bright gold border and a tick. -->
									<div class="su-notes">
										{#each breakableMarginalia as m (m.id)}
											{const picked = $derived(pickedMarginaliaID === m.id)}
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
											>
												{t.name}{#if t.in_succession}<CrownGlyph mark={{ role: 'successor' }} size={14} />{/if}
											</Chip>
										{/each}
									</div>
								{/if}
							</FormField>
							{#if pickedTitleID !== ''}
								<FormField label="Peer to bear the title">
									{#if titleablePeers.length === 0}
										<p class="muted-text">
											You have no peer that can bear a title: each has four marginalia, all torn or already titled.
										</p>
									{:else}
										<div class="su-peer-cards">
											{#each titleablePeers as a (a.id)}
												<AssetCardSelectable
													asset={a}
													ownerColor={playerColor(players.find((pl) => pl.id === a.owner_id))}
													viewerID={screenPlayerID}
													selectable
													selected={pickedAssetID === a.id}
													onToggle={() => (pickedAssetID = pickedAssetID === a.id ? '' : a.id)}
												/>
											{/each}
										</div>
									{/if}
								</FormField>
								{#if pickedPeerFull}
									<!-- All four full: no new marginalia, so nothing to write yet. The title goes onto one of
									     them, and the spender picks which and rewrites it when the cost is settled (owner, 2026-12-15). -->
									<p class="muted-text">
										This peer's marginalia are full. The title will be added to one of them when the cost is settled.
									</p>
								{:else}
									<RecordField>
										<label class="form-label">
											<span class="form-label-text">Marginalia text (optional — defaults to the title name):</span>
											<input
												type="text"
												maxlength={TEXT_LIMITS.NAME}
												placeholder="e.g. crowned at the Midwinter Accord"
												value={accepted ? accepted.words : titleFlavor.value}
												oninput={(e) => (titleFlavor.value = e.currentTarget.value)}
											/>
										</label>
									</RecordField>
								{/if}
							{/if}
						{/if}
						<button class="action-btn primary" disabled={!announceReady || locked} onclick={announce}>
							{busy ? '…' : 'Announce: spend 1 token'}
						</button>
					</div>
				</section>
			{:else}
				<!-- Nobody holds a token to announce with, so there is no one's screen to copy: the
			     step is between acts and the server is moving the table on. -->
				{#if loaded && tokens.every((t) => t.shake_up_tokens === 0)}
					<p class="muted-text">Nobody has a token left. The category advances once everyone is at zero.</p>
				{:else}
					<p class="muted-text">Waiting for the next move…</p>
				{/if}
			{/if}
		{:else}
			<p class="muted-text">Shake-Up state unavailable.</p>
		{/if}
	</StepCell>

	<!-- Below whichever spend branch is showing, so announce / pick / withdraw / pay / abandon all report
	     next to the control that failed. The viewer's own, so outside the copy. -->
	{#if actionError}<ErrorText message={actionError} />{/if}
</div>

<style>
	/* A column of sections with no frames: what it holds, with 24px between
	   sections and 8–12px inside one. The side padding is the view's own, since
	   the play column gives its content none; 8px (the screen gutter), so the content
	   shares a left edge with the page's heading above it, and 24 above is the gap between the
	   heading and the first block. */
	.shake-up {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		padding: var(--space-5) var(--layout-gutter) var(--space-4);
		flex: 1;
		min-height: 0;
		overflow-y: auto;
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
	.act.done {
		color: var(--color-text-faint);
	}
	.act.current {
		border-bottom: 2px solid var(--color-accent);
		color: var(--color-text-gold);
	}
	.act-tick {
		flex: none;
	}

	/* The one explainer (About the Shake-Up): the finale, then What can happen? as a sub-heading
	   over the one token line and the act tabs. 12px between the finale and that part, 8 inside it. */
	.explainer-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.explainer-rule {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	/* The token line, drawn once above the tabs: the body colour, as the list's own line was. */
	.rule-always {
		color: var(--color-text);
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
	.su-chip-row {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	.su-peer-cards {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	/* A marginalia to tear is a small game piece you pick, so it takes a piece's
	   selected state: a 2px bright gold border (the second pixel an inset shadow,
	   so picking never moves it) and a tick. The tile recipe supplies the warm
	   border, the corner and the surface. */
	.su-notes {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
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
	.su-note-text {
		min-width: 0;
	}
	.su-tick {
		display: inline-flex;
		flex: none;
		color: var(--color-you);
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
	input::placeholder {
		color: var(--color-text-faint);
	}

	/* ── Open spend ───────────────────────────────────────────────────────── */
	.spend-phrase {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
	}
	/* The sections of a spend (THE CHOICE, TOKENS, CHANGE THE COST or THE EXTRA COST): the step's own
	   24px between them; inside, 12 under THE CHOICE, none between pip rows and 16 under the cost's
	   sub-heading, which is where the line and the controls get their room. */
	.spend-panel {
		gap: var(--space-5);
	}
	.part {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.part.choice {
		gap: var(--space-3);
	}
	.part.tokens {
		gap: var(--space-1);
	}
	.part.cost {
		gap: var(--space-4);
	}
	/* The line of a round, and under a second round the ones before it, each under its own grey
	   ROUND N. A finished line is pulled up under its label: it has no pips above it. */
	.lines {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.round {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.round-label {
		margin: 0;
		font-size: var(--text-label);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-text-faint);
	}
	/* The marginalia a claimed title goes onto, when the peer has none free: the tiles to pick from,
	   then the field that rewrites the one picked (the retinue's editor look: a raised control,
	   16px type so iOS doesn't zoom). */
	.title-note {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.title-note-heading {
		margin: 0;
		font-size: var(--text-small);
		font-weight: 600;
		color: var(--color-text-secondary);
	}
	.title-note-input {
		width: 100%;
		box-sizing: border-box;
		min-height: 84px;
		padding: var(--space-2) var(--space-3);
		font-family: inherit;
		font-size: var(--text-body);
		line-height: 1.4;
		color: var(--color-text);
		background: var(--color-surface-2);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		resize: vertical;
	}
	.title-note-input:focus {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	/* The act track and the one explainer under it (About the Shake-Up) are one group, 4px apart. */
	.rules {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
</style>
