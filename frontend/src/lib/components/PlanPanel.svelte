<!-- PlanPanel.svelte
  Dispatcher for plan preparation and resolution. Plan-type knowledge lives
  entirely in plans/registry.ts; this file only orchestrates the dispatch
  sites and constructs the PlanContext that every panel consumes.

  Draws one of two things:
    the preparation step — twelve disclosure rows under Power, Knowledge and
                Esteem, and the Refresh row (action step 2). Opening a row is the
                pick: it draws that plan's PrepForm and fetches its panel. A watcher sees a 1:1
                read-only copy of the focus player's step.
    the resolving plan — its panel, through LazyPlanPanel.

  Delay-reveal panels (Make War, Clandestinely Liaise) are rendered
  directly from MainEventView for every player via the row_state kind
  'await_delay_reveal' — they don't dispatch through here.

  The parent owns the DiceRollPanel. While a plan is resolving, the roll is one
  of the plan's steps, so the parent hands it down as the `roll` snippet and
  this component passes it (with the open step's heading) to the plan's card by
  context (plans/shared/stepFrame), which draws it between the finished steps
  and the plan's own body. `rollClaimed` tells the parent a card did, so the
  parent draws the roll itself only when no plan is on screen. The row holds one
  roll for every plan on it, so a resolving plan is handed only its own (plans/
  rollOwnership): another plan's roll is neither drawn nor read. This component
  signals "a roll was created" by calling onRollCreated so the parent can set
  activeRoll.
-->
<script lang="ts">
	import { fromAction } from 'svelte/attachments';
	import {
		getPlanEligibility,
		type Plan,
		type PlanToken,
		type PlanType,
		type Asset,
		type Player,
		type Ranking,
		type EligiblePlan,
		type IneligiblePlan,
		type DiceRoll,
		type RankingCategory,
		type PreparePlanDraft,
		type PlanEligibilityResponse,
	} from '#lib/api/index.js';

	import { tick, untrack, type Snippet } from 'svelte';
	import { holdInPlace, holdTop } from '#lib/holdInPlace.js';
	import './plans/planPanel.css';
	import '#lib/components/shared/subHeading.css';
	import { PLAN_SHORT, PLAN_DELAY, TRACK_ORDER } from './plans/shared';
	import { PLAN_SUMMARIES, PLAN_SUMMARY_LABELS } from '#lib/plans/planSummaries.js';
	import PlanSummaryLines from './plans/PlanSummaryLines.svelte';
	import { delayWord, reasonParts, reasonWordFor, TRACK_LABEL } from '#lib/plans/planRows.js';
	import { EligibilityLoader, eligibilityInputsKey } from '#lib/plans/planEligibility.js';
	import { TABLE_RESYNCED } from '#lib/sync/ws.js';
	import { REGISTRY } from './plans/registry';
	import { activeResolvingPlan } from '#lib/plans/resolutionData/host_festivity.js';
	import LazyPlanPanel from './plans/LazyPlanPanel.svelte';
	import ReadPanelAhead from './plans/ReadPanelAhead.svelte';
	import { provideScreenPlayer } from '#lib/plans/screenPlayerContext.js';
	import PlanRow from './plans/PlanRow.svelte';
	import PrepareHelp from './plans/PrepareHelp.svelte';
	import RankMark from './plans/RankMark.svelte';
	import ReasonText from './plans/ReasonText.svelte';
	import ResolvingCard from './plans/ResolvingCard.svelte';
	import { provideStepFrame } from './plans/shared/stepFrame';
	import { useHeadingSlot } from './plans/shared/headingSlot';
	import type { StepHeading as StepHeadingData } from '#lib/table/stepHeading.js';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { highlightedRow } from '#lib/highlight.js';
	import type { PlanContext } from './plans/types';
	import { copyContext, screenCopyOf, readsAsYou } from '#lib/plans/copyContext.js';
	import { copyGuard } from '#lib/plans/copyGuard.js';
	import { provideActiveRoll } from './plans/demand/activeRollContext';
	import { rollDrawnOn, rollOwnedBy } from '#lib/plans/rollOwnership.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { riseIn, useStepRise } from '#lib/motion/stepRise.js';
	import DieMark from '#lib/components/shared/DieMark.svelte';

	const TRACKS: RankingCategory[] = ['power', 'knowledge', 'esteem'];

	interface Props {
		gameID: number;
		currentRow: number;
		/** game.ending_mode; passed straight through to the shared PlanContext. */
		endingMode: string | null;
		/** All plans for the game (used to find a resolving plan). */
		plans: Plan[];
		/**
		 * Plan tokens (one per plan_type/player). Rendered as coloured pips on
		 * each grid cell so every viewer — including read-only ones — can see
		 * which players hold a token on each plan's shield.
		 */
		planTokens: PlanToken[];
		/** All assets in the game (used for fair-trade peer picker, etc). */
		assets: Asset[];
		players: Player[];
		rankings: Ranking[];
		currentPlayerID: number | null;
		isFocusPlayer: boolean;
		/** The focus player's id (whose turn it is). Passed into every panel's context:
		 *  every viewer but them sees their preparation as a copy, drawn AS them (screenCopyOf). */
		focusPlayerID: number | null;
		/**
		 * Whether prep UI should be shown at all (post-scene action step).
		 * Set by the parent based on scene-end state — independent of who's
		 * looking. Authority is conveyed by `isFocusPlayer`.
		 */
		prepEnabled?: boolean;
		/**
		 * What the focus player may prepare, as the row state brought it, so the plan rows are
		 * drawn in the step's first frame. Null when it came without: the panel then asks.
		 */
		sentEligibility?: PlanEligibilityResponse | null;
		/**
		 * Hide the post-scene prep grid and "next pending plan" call-to-action,
		 * leaving only the resolving panel visible. Used when a Make War delay
		 * reveal needs the play area's full attention.
		 */
		suppressPrep?: boolean;
		/** Whether any dice roll is currently active. */
		rollActive: boolean;
		/** Latest roll outcome — set by parent when roll.resolved arrives. */
		rollOutcome: 'make' | 'mar' | null;
		/** Full active roll object — used by Propose Duel to size the
		 *  winner-takes-N picker (result on make, difficulty on mar). */
		activeRoll?: DiceRoll | null;
		/** Called when a plan-linked dice roll is created. */
		onRollCreated: (roll: DiceRoll) => void;
		/** Called when any plan state changes. */
		onPlansChanged: () => void;
		/** Called when the focus player prepares a plan (their step-2 action). */
		onPlanPrepared: () => void;
		/**
		 * Ephemeral mirror of the focus player's currently-highlighted plan
		 * card, broadcast over the WS. Drives the read-only highlight for
		 * non-focus viewers. Null until the focus player's first selection.
		 */
		preparePlanDraft?: PreparePlanDraft | null;
		/** The open step's heading ("Your move"): the current ask. */
		heading?: StepHeadingData | null;
		/** The dice roll, as a step. Drawn by the plan's card, in order. */
		roll?: Snippet | null;
		/** The roll is still open (so it carries the heading itself). */
		rollOpen?: boolean;
		/** Set while a plan's card is drawing the roll, so the parent doesn't. */
		rollClaimed?: boolean;
		/**
		 * The Refresh row (its own section under the plans). The parent owns the
		 * selection and the request, so the row only draws them: how many assets the
		 * click would refresh, the most it could, the leveraged-asset picker for the
		 * body, and the click. Absent: no Refresh section.
		 */
		refresh?: {
			count: number;
			max: number;
			busy: boolean;
			onRefresh: () => void;
			picker: Snippet;
		} | null;
	}

	let {
		gameID,
		currentRow,
		endingMode,
		plans,
		planTokens,
		assets,
		players,
		rankings,
		currentPlayerID,
		isFocusPlayer,
		focusPlayerID,
		prepEnabled = false,
		sentEligibility = null,
		suppressPrep = false,
		rollActive: rollActiveOnRow,
		rollOutcome: rollOutcomeOnRow,
		activeRoll: activeRollOnRow = null,
		onRollCreated,
		onPlansChanged,
		onPlanPrepared,
		preparePlanDraft = null,
		heading = null,
		roll: rollOnRow = null,
		rollOpen: rollOpenOnRow = false,
		rollClaimed = $bindable(false),
		refresh = null,
	}: Props = $props();

	// ── Shared context handed to every panel ─────────────────────────────────

	// ctx is built further down, after `selectedPlanType` and
	// `displaySelectedPlanType` are declared — it depends on both for
	// `prepDraft` scoping and `emitPrepDraft`'s plan_type stamping.

	// ── Derived plan state ────────────────────────────────────────────────────

	// Normally the one resolving plan; a festivity paused for its duel yields to it.
	const resolvingPlan = $derived(activeResolvingPlan(plans, currentPlayerID));

	// Pending plans on the current row are auto-kicked off server-side (see
	// broadcastRowState in handler/row_state.go), so the client should only
	// ever observe `resolving` here in normal play. The 'pending' status
	// surfaces only briefly during the server-side transition, or in the
	// rare case OnResolve errors and leaves the plan pending — neither
	// warrants a play-area panel.
	const needsResolution = $derived(resolvingPlan != null);

	// ── The roll the resolving plan may see ──────────────────────────────────
	// The page holds one active roll for the whole row, and a row can carry several
	// plans (a festivity's duel). So while a plan is on screen it is handed only its
	// OWN roll — the one whose plan_id is the plan — and its outcome and activity
	// follow that roll alone. Otherwise a duel that has not rolled reads the
	// festivity guest's resolved roll as its result. With no plan resolving (the
	// preparation step) there is no plan to match, so the row's roll passes through.
	const activeRoll = $derived(resolvingPlan ? rollOwnedBy(activeRollOnRow, resolvingPlan) : activeRollOnRow);
	const rollActive = $derived(resolvingPlan ? activeRoll != null && activeRoll.outcome == null : rollActiveOnRow);
	const rollOutcome = $derived<'make' | 'mar' | null>(
		resolvingPlan ? ((activeRoll?.outcome as 'make' | 'mar' | null | undefined) ?? null) : rollOutcomeOnRow,
	);
	// What the card DRAWS is wider than what the panel reads: a counter-propaganda's
	// roll is drawn in the plan it answers (see rollDrawnOn).
	const rollDrawn = $derived(!resolvingPlan || rollDrawnOn(activeRollOnRow, resolvingPlan, plans));
	const roll = $derived(rollDrawn ? rollOnRow : null);
	const rollOpen = $derived(rollDrawn && rollOpenOnRow);

	// ── Eligibility (preparation step) ───────────────────────────────────────────────
	// The answers are the FOCUS player's whoever is looking, so a watcher draws a 1:1
	// copy: the focus player's rows, rank marks and reasons.
	//
	// They come with the row state that opens the step, and a change to a plan, its token
	// or the ending mode sends a new one, so while there are any the panel asks for nothing.
	// A new route that changes what may be prepared has to send it too. Only a row
	// state without them (the server could not read them, or is older than this page) leaves
	// the panel to ask for its own. A resync hands down the new focus player before the row
	// state, and the answers stay with the step on screen until the row state replaces both.
	const sent = $derived(sentEligibility);
	let asked = $state<PlanEligibilityResponse | null>(null);
	let askError = $state('');
	const eligibility = $derived(sent ?? asked);
	const eligibilityError = $derived(sent ? '' : askError);
	// Which plan row is open. One at a time, and opening another shuts it: opening
	// IS the pick. `'refresh'` is the Refresh row, which shares the accordion.
	let openRow = $state<PlanType | 'refresh' | null>(null);
	const selectedPlanType = $derived<PlanType | null>(openRow && openRow !== 'refresh' ? openRow : null);
	// A watcher sees the focus player's open row and at most one more, the one they
	// are reading: one they opened, or the one the focus player just left (below).
	let readerOpen = $state<PlanType | 'refresh' | null>(null);

	// How the answers are fetched and when they go stale: lib/plans/planEligibility.ts.
	const loader = new EligibilityLoader(
		() => getPlanEligibility(gameID),
		(data) => {
			asked = data;
		},
		(message) => {
			askError = message;
		},
	);

	// Build a per-plan-type lookup combining eligible + ineligible entries so all
	// twelve rows can render (an ineligible one faint, with its reason).
	type PlanCell =
		| { type: PlanType; eligible: true; targetRow: number; finaleBonus: boolean; entry: EligiblePlan }
		| { type: PlanType; eligible: false; entry: IneligiblePlan };
	const planCells = $derived.by<Map<PlanType, PlanCell>>(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const m = new Map<PlanType, PlanCell>();
		for (const p of eligibility?.eligible ?? [])
			m.set(p.plan_type, {
				type: p.plan_type,
				eligible: true,
				targetRow: p.target_row,
				finaleBonus: p.finale_bonus,
				entry: p,
			});
		for (const p of eligibility?.ineligible ?? [])
			m.set(p.plan_type, {
				type: p.plan_type,
				eligible: false,
				entry: p,
			});
		return m;
	});

	// Token holders per plan type, resolved to Player objects in PLACEMENT order
	// (the order the plan-tokens list arrives in), for "Prepared by …". Built from
	// props every viewer has. The schema's UNIQUE (game, plan_type, player)
	// guarantees at most one entry per player.
	const tokenHoldersByType = $derived.by<Map<PlanType, Player[]>>(() => {
		const byId = new Map(players.map((p) => [p.id, p]));
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const m = new Map<PlanType, Player[]>();
		for (const t of planTokens) {
			const player = byId.get(t.player_id);
			if (!player) continue;
			const arr = m.get(t.plan_type);
			if (arr) arr.push(player);
			else m.set(t.plan_type, [player]);
		}
		return m;
	});

	// Whose step this is, for the words: the focus player's.
	const subjectID = $derived(eligibility?.player_id ?? focusPlayerID);

	function targetRowOf(cell: PlanCell | undefined): number | null {
		return cell?.eligible && cell.targetRow > 0 ? cell.targetRow : null;
	}

	// ── Holding still ────────────────────────────────────────────────────────
	// Opening a row shuts another, and the focus player's changes reach a watcher's
	// screen: what the viewer is looking at must not move (owner, 2026-12-31;
	// decisions: "Preparing a plan" > "Nothing jumps when a row opens").
	let section = $state<HTMLElement>();
	const scroller = () => section?.closest<HTMLElement>('.scene-panel') ?? null;

	// One correction is pending at a time. A second change settles the first before
	// measuring. Two can land in one frame (a press in a form, then a draft before it
	// is drawn), and the second, measured first, would scroll the first's back out.
	let pending: (() => void) | null = null;
	function hold(take: () => () => void): () => void {
		pending?.();
		const settle = take();
		const run = () => {
			if (pending !== run) return;
			pending = null;
			settle();
		};
		pending = run;
		return run;
	}

	// A press inside an open row's body (a form picking a target shuts the open one
	// above it). Caught on the way down, before the form hears it, so no form needs
	// to know. Settled in the next frame: a microtask would run before Svelte's
	// delegated handler has. A press that focuses a text box is left alone: the
	// browser scrolls the box into view, and holding would undo that.
	function holdPresses(node: HTMLElement) {
		const press = (e: Event) => {
			const control = (e.target as Element).closest('button, label, input, [role="button"]');
			if (!control?.closest('.row-body')) return;
			const field = control instanceof HTMLLabelElement ? control.control : control;
			if (field?.matches('textarea, select, input:not([type="radio"], [type="checkbox"], [type="button"])')) return;
			requestAnimationFrame(hold(() => holdInPlace(control, scroller())));
		};
		node.addEventListener('click', press, true);
		return () => node.removeEventListener('click', press, true);
	}

	// Whether a watcher is reading a row: scrolled into it past its title, or with
	// its "About this plan" open. One left open further down doesn't count while the
	// watcher's own plan is the first row on their screen.
	function reading(pt: PlanType): boolean {
		const row = section?.querySelector(`#plan-row-${pt}`)?.closest('.plan-row');
		const top = scroller()?.getBoundingClientRect().top;
		if (!row || top == null) return false;
		const head = row.querySelector('.row-head')!.getBoundingClientRect();
		if (head.bottom <= top && row.getBoundingClientRect().bottom > top) return true;
		if (!row.querySelector(`[aria-controls="about-plan-${pt}"][aria-expanded="true"]`)) return false;
		// A sliver of the row above, under a pixel, is not on screen.
		const first = [...section!.querySelectorAll('.plan-row')].find((r) => r.getBoundingClientRect().bottom > top + 1);
		return !(readerOpen && first?.querySelector(`#plan-row-${readerOpen}`));
	}

	// The broadcast draft is how the focus player's changes arrive. Before the page
	// redraws: keep the row they are leaving if the watcher is reading it, and note
	// what is at the top of the watcher's screen.
	let focusPlan: PlanType | null = null;
	$effect.pre(() => {
		const draft = preparePlanDraft;
		untrack(() => {
			const left = focusPlan;
			focusPlan = ((draft?.plan_type ?? '') as PlanType) || null;
			const box = scroller();
			if (isFocusPlayer || !box) return;
			const settle = hold(() => holdTop(box, '.row-head'));
			// No draft at all is the plan having been prepared (or a fresh read of the
			// table), not the focus player moving on: a row shut sends an empty one.
			if (draft && left && left !== focusPlan && reading(left)) readerOpen = left;
			void tick().then(settle);
		});
	});

	function toggleRow(row: PlanType | 'refresh', head: HTMLElement) {
		const settle = hold(() => holdInPlace(head, scroller()));
		void tick().then(settle);
		if (!isFocusPlayer) {
			// A watcher's rows open for reading only, and never shut the focus
			// player's own open row. (Refresh opens on a sentence.)
			readerOpen = readerOpen === row ? null : row;
			return;
		}
		openRow = openRow === row ? null : row;
		const target = openRow && openRow !== 'refresh' ? targetRowOf(planCells.get(openRow)) : null;
		highlightedRow.set(target);
	}

	function onRowHover(pt: PlanType) {
		const row = targetRowOf(planCells.get(pt));
		if (row != null) highlightedRow.set(row);
	}
	function onRowLeave() {
		// Restore the open row's target, if any, else clear: the focus player's
		// own pick, or for a watcher the focus player's open row.
		const open = displaySelectedPlanType ? targetRowOf(planCells.get(displaySelectedPlanType)) : null;
		highlightedRow.set(open);
	}

	// A new row or a new focus player is a new step: what was open, loaded and
	// highlighted belonged to the last one. (Eligibility is the FOCUS player's.)
	// Keyed on the two VALUES: every reload of the table hands down a new game
	// with the same ones, and must not shut the row a player is filling in.
	const turn = $derived(`${currentRow}|${focusPlayerID}`);
	$effect(() => {
		void turn;
		untrack(() => {
			loader.reset();
			openRow = null;
			readerOpen = null;
			highlightedRow.set(null);
		});
	});
	// Declared after the reset on purpose: a new step resets first and then loads.
	// The same step loads again when what the answers were computed from changed
	// (a plan fell through at a delay vote, the step came back from a reveal). A
	// failed load is not retried here: it waits for the Try again button, or for the
	// page's next read of the table (below).
	const inputsKey = $derived(eligibilityInputsKey({ plans, planTokens, suppressPrep, endingMode }));
	const asking = $derived(prepEnabled && !needsResolution && !sent);
	// Kept as they arrive: a later row state can come without them (the server's read failed, as a
	// phone wakes), and the rows and the open form must not go while the panel asks for its own.
	$effect(() => {
		const answers = sent;
		const inputs = inputsKey;
		if (answers) untrack(() => loader.keep(answers, inputs));
	});
	$effect(() => {
		void turn;
		void inputsKey;
		if (!asking) return;
		if (untrack(() => askError)) return;
		void untrack(() => loader.ask(inputsKey)); // it reports its own failures to the panel
	});
	// The page has read the table again, as on a phone that was away: so do the answers, and a failed read
	// from before is retried. An effect, not useWindowEvents: that one unsubscribes in onDestroy, which a
	// server render runs with no window.
	$effect(() => {
		const onResync = () => {
			if (asking) void loader.reread();
		};
		window.addEventListener(`uneasy:${TABLE_RESYNCED}`, onResync);
		return () => window.removeEventListener(`uneasy:${TABLE_RESYNCED}`, onResync);
	});

	// What the rows show as open: the focus player reads their own state; a
	// watcher reads the broadcast draft (the focus player's open row), plus the one
	// they are reading.
	const displaySelectedPlanType = $derived<PlanType | null>(
		isFocusPlayer ? selectedPlanType : ((preparePlanDraft?.plan_type ?? '') as PlanType) || null,
	);
	function rowIsOpen(pt: PlanType): boolean {
		return displaySelectedPlanType === pt || (!isFocusPlayer && readerOpen === pt);
	}

	// ── The help row's window (rows 1 to 12) ────────────────────────────────
	// The rank marks on these rows come from the next ranking update, which the
	// server runs only while one is ahead: row 13 has none, so no marks and no
	// help row there. The help row explains the marks, so it shows over the same rows.
	const updateAhead = $derived(currentRow <= 12);

	// ── Explosive Finale bonus warning ───────────────────────────────────────
	// Opening a row commits nothing — the prep form below has its own submit — so
	// opening is itself the pre-decision moment, which is why a warning here is
	// enough and no confirmation dialog is wanted
	// (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §7). A watcher's copy shows it too: it
	// is the focus player's decision, and the row says what they're weighing.
	function finaleCell(pt: PlanType) {
		const cell = planCells.get(pt);
		return cell?.eligible && cell.finaleBonus ? cell : null;
	}

	// ── Shared ctx (now that selectedPlanType + displaySelectedPlanType exist) ─
	// Slice of the draft addressed to the currently-mounted plan panel.
	// Guard on plan_type match so a stale draft from a previously-selected
	// card never leaks into the new one (focus player can switch cards
	// faster than the WS round-trip).
	const prepDraftForSelection = $derived<Record<string, unknown> | null>(
		preparePlanDraft && displaySelectedPlanType && preparePlanDraft.plan_type === displaySelectedPlanType
			? (preparePlanDraft.prep ?? null)
			: null,
	);

	function emitPrepDraft(prep: Record<string, unknown>) {
		// Only the focus player should ever call this; double-guard so a
		// rogue panel can't broadcast on behalf of someone else.
		if (!isFocusPlayer || !selectedPlanType) return;
		window.dispatchEvent(
			new CustomEvent('uneasy:prepare_plan_draft', {
				detail: { plan_type: selectedPlanType, prep },
			}),
		);
	}

	provideActiveRoll(() => activeRoll);

	// The preparation step draws the heading at the top of its own grid, so while it
	// is on screen with a heading to draw it claims it from the page.
	const headingSlot = useHeadingSlot();
	const prepShown = $derived(prepEnabled && !needsResolution && !suppressPrep);
	const drawsPrepHeading = $derived(prepShown && heading != null);
	$effect(() => {
		if (!drawsPrepHeading) return;
		return untrack(() => headingSlot?.claim());
	});

	// The plan rows are what rises, with the help row above them: the heading and Refresh stay still.
	// They come with the step, or after it when the panel had to ask for them. Then not if Refresh has
	// been opened meanwhile, which the rows would push down under the player's thumb.
	const stepRise = useStepRise();
	let rowsArrive = () => false;
	$effect.pre(() => {
		if (prepShown) untrack(() => (rowsArrive = stepRise.later()));
	});
	const rowsRise = () => openRow !== 'refresh' && readerOpen !== 'refresh' && rowsArrive();

	provideStepFrame(() => ({
		plans,
		roll,
		rollOpen,
		heading,
		claimRoll: () => {
			rollClaimed = true;
			return () => {
				rollClaimed = false;
			};
		},
	}));

	// A watcher's copy is the screen of the player the game waits on, drawn AS them (round 16),
	// in every phase: the first waiting player while a plan resolves, the focus player in
	// preparation and the Refresh row (screenCopyOf says which). The real viewer stays in
	// `viewerID` (copyContext), for anything they may not see. Scene setup is not drawn here.
	const copyOfID = $derived(screenCopyOf({ resolving: resolvingPlan != null, heading, isFocusPlayer, focusPlayerID }));

	const ctx = $derived<PlanContext>(
		copyContext(
			{
				gameID,
				currentRow,
				endingMode,
				plans,
				assets,
				players,
				rankings,
				currentPlayerID,
				focusPlayerID,
				isFocusPlayer,
				rollActive,
				rollOutcome,
				activeRoll,
				onRollCreated,
				onPlansChanged,
				onPlanPrepared,
				// The viewer is not the preparer: the form reads the broadcast draft and never emits.
				// Decided from the real viewer, so it is not part of the copy (see the prep forms).
				readOnly: !isFocusPlayer,
				prepDraft: prepDraftForSelection,
				emitPrepDraft,
			},
			copyOfID,
		),
	);

	// The form in a watcher's own row: the same copy, blank, so no picks of the
	// focus player's show on a plan they are not on.
	const blankCtx = $derived<PlanContext>({ ...ctx, prepDraft: null });

	// The preparation step and the Refresh row are a copy for every viewer but the focus
	// player, whatever the heading says: this is what keeps a watcher's controls inert
	// (copyGuard), so it must not depend on the heading's waitees agreeing.
	const prepWatching = $derived(!isFocusPlayer || (heading?.watching ?? false));

	// Whether this screen's facts about the preparer say "you": only on their own. A copy names
	// them (design principle 10, owner, 2026-12-24).
	const saysYou = $derived(readsAsYou(ctx, subjectID));

	// The screen's player (see screenPlayerContext.ts): `ctx.currentPlayerID`, in every phase.
	provideScreenPlayer(
		() => ctx.currentPlayerID,
		() => ctx.copy === true,
	);

	// ── Card-selection draft emission (focus player only) ────────────────────
	// Broadcast which card is currently selected so non-focus viewers can
	// mirror the highlight. Only emit while the focus player is actually in
	// the prep step — otherwise we'd spam stale "null" pings. Per-field prep
	// snapshots are sent separately by the individual panels via emitPrepDraft.
	let lastEmittedPlanType = $state<PlanType | null>(null);
	$effect(() => {
		if (!isFocusPlayer) return;
		if (!prepEnabled || needsResolution || suppressPrep) return;
		if (selectedPlanType === lastEmittedPlanType) return;
		lastEmittedPlanType = selectedPlanType;
		window.dispatchEvent(
			new CustomEvent('uneasy:prepare_plan_draft', {
				detail: { plan_type: selectedPlanType ?? '', prep: null },
			}),
		);
	});
</script>

<!-- ── Resolution dispatch ───────────────────────────────────────────────── -->
{#if resolvingPlan}
	{const entry = $derived(REGISTRY[resolvingPlan.plan_type])}
	<!-- A card per plan. One plan resolving and the next starting can arrive in one frame
	     (ADR-010, lib/sync/handOff.ts), with no moment without a card: unkeyed, the next plan would be handed the
	     last one's panel, with its picks and busy buttons. -->
	{#key resolvingPlan.id}
		{#if entry}
			<LazyPlanPanel planType={resolvingPlan.plan_type} {ctx} plan={resolvingPlan} mode="resolve" />
		{:else}
			<!-- Fallback for plan types whose resolution UI is not yet implemented. -->
			<ResolvingCard plan={resolvingPlan} {players}>
				<p class="ft-prompt muted">Resolution UI for this plan is not yet implemented.</p>
			</ResolvingCard>
		{/if}
	{/key}
{/if}

<!-- ── Preparation dispatch ─────────────────────────────────────────────── -->
{#if prepEnabled && !needsResolution && !suppressPrep}
	<div class="prep-section" bind:this={section} {@attach holdPresses}>
		<!-- The switch (app.css, [data-watching]): a viewer the game isn't waiting on sees the
	     focus player's screen as a faded copy. From the heading's waitees, the same ones
	     as its who-line; with no heading, from who the focus player is. -->
		<div data-watching={prepWatching} {@attach fromAction(copyGuard, () => prepWatching)}>
			<!-- Preparing is the open step: its heading is the current ask, for the
		     focus player ("Your move", "Prepare a plan, or refresh 2 assets") and for
		     everyone watching them ("Waiting on otto"). -->
			<StepHeading {heading} />
			{#if eligibilityError}
				<!-- A failed load waits here, until Try again or the page's next read of the
			     table. Refresh, below, is not behind it, so a player can always refresh
			     or pass. -->
				<ErrorText message={eligibilityError} variant="panel" />
				<button class="action-btn secondary not-a-move" data-reads onclick={() => loader.load()}>Try again</button>
			{:else if eligibility === null}
				<p class="muted">Checking eligibility…</p>
			{:else if planCells.size === 0}
				<p class="muted">No plans available to prepare this turn.</p>
			{:else}
				<div class="step-arrives prep-rows" {@attach fromAction(riseIn, () => rowsRise)}>
					<!-- The help row for the whole stage, shut, above the plans. It shows while an
				     update is ahead: the same rows the rank marks are drawn on. -->
					{#if updateAhead}
						<HelpDisclosure title="How preparing a plan works" id="prep-help-body">
							<PrepareHelp />
						</HelpDisclosure>
					{/if}

					<!-- Twelve disclosure rows in three tracks, in the order the rankings update
				     them and the plans in the order the book's sheets print them. The
				     headings share Power's line: Rank at the left over the marks, Delay at
				     the right over the delay words. -->
					{#each TRACKS as track, trackIdx (track)}
						<div class="plan-track">
							<div class="track-line">
								<span class="column-word">{trackIdx === 0 ? 'Rank' : ''}</span>
								<span class="track-name">
									<h3 class="sub-heading">{TRACK_LABEL[track]}</h3>
								</span>
								<span class="column-word end">{trackIdx === 0 ? 'Delay' : ''}</span><span class="caret-slot"></span>
							</div>
							<div>
								{#each TRACK_ORDER[track] as pt (pt)}
									{@render planRow(pt, track)}
								{/each}
							</div>
						</div>
					{/each}
				</div>
			{/if}

			<!-- Refresh is its own section, and never waits on eligibility: it is the
		     way to end a turn without preparing. -->
			{#if refresh}
				<div class="plan-track">
					<div class="track-line">
						<span class="column-word"></span>
						<span class="track-name">
							<!-- The die is the Refresh mark: the same die the leveraged card and the
							     log's refresh line wear. It inherits the heading's gold; aria-hidden,
							     since the word says it. -->
							<h3 class="sub-heading refresh-heading"><DieMark size={16} />Refresh</h3>
						</span>
						<span class="column-word end"></span><span class="caret-slot"></span>
					</div>
					<div>
						<!-- The title counts the MOST that could be refreshed (the heading
					     says the same), for the focus player and a watcher alike; the
					     button counts what is picked. -->
						<PlanRow
							id="plan-row-refresh"
							title="Refresh {refresh.max} asset{refresh.max === 1 ? '' : 's'}"
							word="Now"
							markSlot={false}
							open={isFocusPlayer ? openRow === 'refresh' : readerOpen === 'refresh'}
							onToggle={(head) => toggleRow('refresh', head)}
						>
							<!-- Instead of preparing a plan: the book's refresh step (up to as many
						     leveraged assets as the row number). It always ends the turn, even
						     with none picked. -->
							<!-- The focus player's own sentence and picker, for everyone: a watcher's
						     copy is the same row, faded and inert (round 16, copies are 1:1),
						     with the focus player's name where it says whose assets these are. The actor's picks are not broadcast, so the
						     copy's picker and its count read as theirs does before they pick. -->
							<p class="ft-prompt">
								{#if refresh.max > 0}Instead of preparing a plan, refresh up to {refresh.max} of your leveraged assets, so
									they can be used again.{:else}None of <PlayerName {players} id={subjectID} reader possessive /> assets is
									leveraged. You can still refresh none, which passes your turn.{/if}
							</p>
							{@render refresh.picker()}
							<!-- The button is drawn for a watcher too, greyed out and inert (round 16:
						     the actor's buttons are drawn, never dropped). -->
							<div class="form-actions">
								<button
									class="action-btn primary"
									onclick={refresh.onRefresh}
									disabled={!isFocusPlayer || refresh.busy}
								>
									{refresh.busy ? '…' : `Refresh ${refresh.count} Asset${refresh.count === 1 ? '' : 's'}`}
								</button>
							</div>
						</PlanRow>
					</div>
				</div>
			{/if}
		</div>
	</div>
{/if}

<!-- One plan's row. An open one the player can pick carries the plan's summary (lib/plans/planSummaries.ts) and its
     form: on a watcher's screen the focus player's picks in theirs, and blank in the other. -->
{#snippet planRow(pt: PlanType, track: RankingCategory)}
	{const cell = $derived(planCells.get(pt))}
	{const holders = $derived(tokenHoldersByType.get(pt) ?? [])}
	{const open = $derived(rowIsOpen(pt))}
	{const pinned = $derived(!isFocusPlayer && displaySelectedPlanType === pt)}
	{const word = $derived(cell?.eligible ? delayWord(pt, cell.finaleBonus) : null)}
	<PlanRow
		id="plan-row-{pt}"
		title={PLAN_SHORT[pt]}
		word={cell ? (cell.eligible ? (word?.text ?? '') : reasonWordFor(cell.entry)) : ''}
		warn={word?.warn ?? false}
		faint={cell ? !cell.eligible : false}
		preparedBy={holders}
		{open}
		{pinned}
		onToggle={(head) => toggleRow(pt, head)}
		onHover={() => onRowHover(pt)}
		onLeave={onRowLeave}
	>
		{#snippet mark()}
			{#if cell?.eligible}<RankMark mark={cell.entry.rank_mark} shift={cell.entry.rank_shift} />{/if}
		{/snippet}
		{#if cell && !cell.eligible}
			<ReasonText
				{players}
				parts={reasonParts(
					{
						code: cell.entry.code,
						planType: pt,
						subjectID: subjectID ?? 0,
						isYou: saysYou,
						currentRow,
						endingMode,
						tokens: planTokens,
						rankings,
						plans,
					},
					track,
				)}
			/>
		{:else if cell}
			<p class="ft-prompt">{PLAN_SUMMARIES[pt].fiction}</p>
			{#if finaleCell(pt)}
				<!-- One place covers all 12 plans: it names the clamp and the cost,
				     before anything is committed. -->
				<Notice tone="warning" live>
					<span class="finale-warning-head">
						This will be {#if saysYou}your{:else}<PlayerName {players} id={subjectID} possessive />{/if} one Explosive Finale
						plan.
					</span>
					{PLAN_SHORT[pt]} would normally land on row {currentRow + PLAN_DELAY[pt]}, past the end of the record, but it
					will be placed on row 13 instead. Each player only gets this benefit once.
				</Notice>
			{/if}
			<!-- Its own title: "What can happen?" is the longer reference shown while a plan
			     resolves. One per open row, so the id carries the plan: a watcher can have
			     two open. -->
			<HelpDisclosure title={PLAN_SUMMARY_LABELS.about} id="about-plan-{pt}">
				<PlanSummaryLines planType={pt} />
			</HelpDisclosure>
			{const PrepForm = $derived(REGISTRY[pt].prepForm)}
			<PrepForm ctx={displaySelectedPlanType === pt ? ctx : blankCtx} />
			{#if displaySelectedPlanType === pt}
				<ReadPanelAhead planType={pt} />
			{/if}
		{/if}
	</PlanRow>
{/snippet}
