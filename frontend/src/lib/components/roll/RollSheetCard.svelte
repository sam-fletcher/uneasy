<!--
  RollSheetCard.svelte — one roll's sheet (DECISIONS "The roll's sheet"): its title, the words the
  plan is about, the dice, and at its foot "See the roll", which is "Skip" while they fall, then the
  answer and what happens next. RollSheet makes one of these per roll, so everything here begins again
  with the next. A Shake-Up roll has no plan: no words, no difficulty, and tokens for its answer
  (lib/roll/rollShakeUp).

  It runs the fall's clock: lib/roll/rollSteps says when each die stops, rollLayout what that looks like.
  Every way the fall can end early ends the same way (`finish`): "Skip", Escape, the watchdog, a step
  that throws, the sheet leaving the page. No other tap skips, so that counting the dice can't end the
  fall by accident.

  A tap soon after the sheet rose by itself, or after "See the roll" or "Skip", is the second half of
  a double tap: it does nothing. Back, Escape and a swipe are never held off.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import { fromAction } from 'svelte/attachments';
	import { onDestroy, tick, untrack } from 'svelte';
	import type { Asset, Plan, Player, Ranking } from '#lib/api/index.js';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';
	import Buffet from '#lib/components/plans/shared/Buffet.svelte';
	import DieMark from '#lib/components/shared/DieMark.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import SlotText from '#lib/components/shared/SlotText.svelte';
	import { rollDifficulty, verdictWords } from '#lib/roll/rollDice.js';
	import { BACK_TO_TABLE, nextButton, nextSentence, type CurrentStep } from '#lib/roll/rollNext.js';
	import { shakeUpButton, shakeUpNextSentence, shakeUpTitle, shakeUpVerdict } from '#lib/roll/rollShakeUp.js';
	import type { createRollSheet, RollSheetState } from '#lib/roll/rollSheet.svelte.js';
	import { rollFall } from '#lib/roll/rollSteps.js';
	import { rollTitle, rollWords } from '#lib/roll/rollWords.js';
	import { scrollBehavior } from '#lib/reducedMotion.js';
	import { isTextEntryTarget } from '#lib/sheets/sheetEscape.js';
	import RollDice from './RollDice.svelte';
	import { fallTimes } from './rollLayout.js';
	import { rollOutcomes } from './rollOutcomes.js';

	interface Props {
		sheet: ReturnType<typeof createRollSheet>;
		held: RollSheetState;
		plans: Plan[];
		players: Player[];
		assets: Asset[];
		rankings: Ranking[];
		viewerID: number | null;
		/** The heading the page is showing now, which the button may be named for. */
		step: CurrentStep | null;
		/** The button at the foot was pressed: `toStep` when it names the next step. */
		onLeave: (toStep: boolean) => void;
	}

	const { sheet, held, plans, players, assets, rankings, viewerID, step, onLeave }: Props = $props();

	/** How long taps are held off after the sheet, or what's under a finger, changes by itself. */
	const GUARD_MS = 300;
	/** How long the answer's button takes no pointer tap once it appears after dice that fell by
	 *  themselves: "Skip" was about where it is. */
	const LEAVE_GUARD_MS = 400;
	/** How long past its own length a fall may run before the end is shown regardless. */
	const WATCHDOG_MS = 2000;

	const roll = $derived(held.roll);
	const plan = $derived(plans.find((p) => p.id === roll?.plan_id));
	const difficulty = $derived(roll ? rollDifficulty(roll) : 0);
	const shakeUp = $derived(roll?.is_shake_up ? roll : null);
	// The dice on their own, so that what followed a Shake-Up roll, arriving mid-fall, rebuilds nothing.
	const dice = $derived(held.dice);
	const fall = $derived(dice && roll ? rollFall(dice, difficulty, roll) : null);
	const words = $derived(plan ? rollWords(plan, plans) : null);
	const outcomes = $derived(plan ? rollOutcomes(plan, plans, players, assets) : null);
	// Read once: this card is one roll's, and as it goes `held` is already the next one, or none.
	const id = untrack(() => held.id);
	/** A roll already seen when it was opened: it says when it was rolled. */
	const again = untrack(() => held.asked && held.down);

	// ── The clock ─────────────────────────────────────────────────────────
	/** Milliseconds since the dice began to shake; -1 before, Infinity once a tap or the end jumps there. */
	let t = $state(-1);
	const now = $derived(t < 0 && held.down ? Infinity : t);
	const falling = $derived(fall != null && now >= 0 && now < fall.buttonAt);

	let timer: ReturnType<typeof setTimeout> | undefined;
	let watchdog: ReturnType<typeof setTimeout> | undefined;
	function stopClock() {
		clearTimeout(timer);
		clearTimeout(watchdog);
	}
	function finish() {
		stopClock();
		t = Infinity;
		sheet.down(id);
	}

	function play() {
		const playing = fall;
		if (!playing || now >= 0) return;
		sheet.started(id);
		const times = fallTimes(playing);
		const start = performance.now();
		let i = 0;
		const step = () => {
			try {
				const elapsed = performance.now() - start;
				while (i < times.length && times[i] <= elapsed + 1) i++;
				if (i >= times.length) return finish();
				t = i > 0 ? times[i - 1] : 0;
				if (t >= playing.verdictAt) sheet.down(id);
				timer = setTimeout(step, times[i] - elapsed);
			} catch (e) {
				finish();
				throw e;
			}
		};
		watchdog = setTimeout(finish, playing.buttonAt + WATCHDOG_MS);
		step();
		void tick().then(showEveryDie);
	}

	// ── Taps ──────────────────────────────────────────────────────────────
	let guardUntil = 0;
	const guard = () => (guardUntil = performance.now() + GUARD_MS);
	const guarded = () => performance.now() < guardUntil;

	/** Every tap on the sheet passes here before it reaches what is under it. */
	function tapInside(e: Event) {
		if (guarded()) {
			e.stopPropagation();
			e.preventDefault();
		}
	}
	function tapOutside() {
		if (!guarded() && !falling) sheet.close();
	}
	function escape() {
		if (falling) finish();
		else sheet.close();
	}
	/** When the answer's button may first be tapped. */
	let leaveFrom = 0;
	function leaveAppears(_node: HTMLElement) {
		if (held.live) leaveFrom = performance.now() + LEAVE_GUARD_MS;
	}
	function leave(e: MouseEvent) {
		// A key press (no click count) is never a late tap.
		if (e.detail > 0 && performance.now() < leaveFrom) return;
		onLeave(button.toStep);
	}
	function see() {
		guard();
		play();
	}
	function skip() {
		guard();
		finish();
	}

	// ── On screen ─────────────────────────────────────────────────────────
	let body = $state<HTMLElement>();

	/** The tap that starts the roll also brings every die into view, as does the answer arriving:
	 *  a long "Next, …" makes the foot taller. */
	function showEveryDie() {
		const scroller = body?.closest('.sheet-body');
		const stage = body?.querySelector('.stage');
		if (!scroller || !stage) return;
		const hidden = stage.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
		if (hidden > 0) scroller.scrollBy({ top: hidden + 4, behavior: scrollBehavior() });
	}

	function onScreen(node: HTMLElement) {
		const dialog = node.closest<HTMLElement>('.sheet');
		dialog?.addEventListener('click', tapInside, true);
		sheet.onScreen(id, true);
		if (!held.asked) guard();
		/** Where the focus was before the sheet took it. */
		let from = document.activeElement;
		// Play is about to be out of reach, so the sheet takes the focus, unless it is in use elsewhere.
		// After a tick: RetinueSheet moves itself to the body as it mounts, which drops any focus in it.
		void tick().then(() => {
			const at = document.activeElement;
			if (isTextEntryTarget(at) || dialog?.contains(at)) return;
			if (from === document.body) from = at;
			node.focus({ preventScroll: true });
		});
		if (held.live && !held.down) play();
		return {
			destroy() {
				dialog?.removeEventListener('click', tapInside, true);
				if (falling) finish();
				sheet.onScreen(id, false);
				// However the sheet was left, the focus goes back, once the sheet is out of the page, unless
				// something else has taken it. A text field isn't given it: that would raise a phone's keyboard.
				void tick().then(() => {
					if (document.activeElement !== document.body || isTextEntryTarget(from)) return;
					if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
				});
			},
		};
	}

	onDestroy(stopClock);

	const buttonShown = $derived(fall != null && now >= fall.buttonAt);
	let diceButton = $state<HTMLButtonElement>();
	let leaveButton = $state<HTMLButtonElement>();
	/** The answer's button takes the focus the sheet holds, or nobody does: never anyone else's. */
	function focusLeave() {
		if (document.activeElement === body || document.activeElement === document.body) {
			leaveButton?.focus({ preventScroll: true });
		}
	}
	$effect(() => {
		if (!buttonShown) return;
		void tick().then(() => {
			showEveryDie();
			focusLeave();
		});
	});

	// ── After ─────────────────────────────────────────────────────────────
	const answered = $derived(fall != null && now >= fall.verdictAt);
	// "Skip" goes as the word appears, so a late tap on it can't leave the sheet. A focus on it stays in
	// the sheet, and goes on to the answer's button.
	$effect.pre(() => {
		if (answered && !buttonShown && diceButton && document.activeElement === diceButton) {
			body?.focus({ preventScroll: true });
		}
	});

	const outcome = $derived(fall?.make ? 'make' : 'mar');
	const next = $derived(
		shakeUp
			? held.next && shakeUpNextSentence(held.next, viewerID)
			: plan && roll && dice
				? nextSentence({ plan, plans, roll, dice, assets, rankings, viewerID })
				: null,
	);
	const button = $derived(
		shakeUp
			? shakeUpButton({ roll: shakeUp, next: held.next, viewerID, step })
			: plan && roll
				? nextButton({ plan, roll, viewerID, step })
				: { label: BACK_TO_TABLE, toStep: false },
	);
	const tokens = $derived(shakeUp && fall ? shakeUpVerdict(shakeUp, fall.faces) : null);
	const when = $derived(
		again && roll?.resolved_at
			? new Date(roll.resolved_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
			: null,
	);
</script>

<RetinueSheet
	open={sheet.show}
	tall
	listed={false}
	onClose={() => sheet.close()}
	onBackdrop={tapOutside}
	onEscape={escape}
>
	<div class="roll-sheet" tabindex="-1" bind:this={body} {@attach fromAction(onScreen)}>
		<h3 class="sheet-title title">
			<DieMark size={20} />
			<span>
				{#if shakeUp}
					<SlotText text={shakeUpTitle(shakeUp, viewerID)} {players} />
				{:else if plan && roll}
					<SlotText text={rollTitle(plan, roll)} {players} />
				{:else}
					The roll
				{/if}
			</span>
		</h3>

		{#if words}
			<div class="words">
				{#if 'line' in words}
					<p class="line"><SlotText text={words.line} {players} {assets} /></p>
				{:else}
					<p class="label"><SlotText text={words.label} {players} /></p>
					<p class="quoted">“{words.text}”</p>
				{/if}
			</div>
		{/if}

		{#if fall}
			<RollDice
				{fall}
				{difficulty}
				tokenRoll={shakeUp ? (shakeUp.actor_id === viewerID ? 'mine' : 'theirs') : null}
				t={now}
				{players}
				{assets}
			/>
		{:else if held.failed}
			<ErrorText message="Couldn't load that roll." />
		{:else}
			<p class="loading">Loading…</p>
		{/if}
	</div>

	{#snippet foot()}
		{#if fall}
			<div class="foot">
				{#if now >= 0}
					<div class="verdict" role="status">
						{#if answered}
							{#if tokens}
								<p class="word tokens">{tokens.tokens}</p>
								<p class="found">{tokens.forAct}</p>
							{:else}
								<p class="word {outcome}">{outcome === 'make' ? 'MAKE' : 'MAR'}</p>
								<p class="found">{verdictWords(fall.faces, difficulty, outcome)}</p>
							{/if}
							{#if when}<p class="when">{when}</p>{/if}
						{/if}
					</div>
				{/if}
				{#if buttonShown}
					{#if next}<p class="next"><SlotText text={next} {players} {assets} /></p>{/if}
					<button
						type="button"
						class="action-btn primary not-a-move"
						bind:this={leaveButton}
						{@attach fromAction(leaveAppears)}
						onclick={leave}
					>
						{button.label}
					</button>
				{:else if !held.live || now >= 0}
					<!-- One button, so a focus on it stays as "See the roll" turns to "Skip". -->
					<button
						type="button"
						class={['action-btn not-a-move', { primary: now < 0, secondary: now >= 0, gone: answered }]}
						bind:this={diceButton}
						onclick={now < 0 ? see : skip}
					>
						{now < 0 ? 'See the roll' : 'Skip'}
					</button>
					{#if !held.live && outcomes}
						<!-- While they fall it keeps its row, shut and unseen, so "Skip" is where "See the roll" was. -->
						<div class={['outcomes', { gone: now >= 0 }]} inert={now >= 0}>
							{#key now >= 0}<Buffet tabs={outcomes.tabs} slots={outcomes.slots} />{/key}
						</div>
					{/if}
				{/if}
			</div>
		{/if}
	{/snippet}
</RetinueSheet>

<style>
	.roll-sheet:focus {
		outline: none;
	}
	.title {
		gap: var(--space-2);
		color: var(--color-text-gold);
	}
	.words {
		text-align: center;
		overflow-wrap: anywhere;
	}
	.words p {
		margin: 0 auto;
		max-width: 20rem;
	}
	.label {
		color: var(--color-text-gold);
		font-size: var(--text-small);
	}
	.quoted {
		white-space: pre-wrap;
	}
	.loading {
		text-align: center;
		color: var(--color-text-secondary);
	}

	/* The answer's height from the start, so nothing moves as the dice start or the answer arrives. */
	.foot {
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		align-items: center;
		gap: var(--space-2);
		min-height: 11rem;
		text-align: center;
	}
	.foot .action-btn {
		align-self: center;
		flex: none;
	}
	/* Keeps its place, to be neither seen nor pressed. */
	.gone {
		visibility: hidden;
	}
	/* Only the lists scroll, once opened: the button over them can't be carried off the sheet. */
	.outcomes {
		align-self: stretch;
		max-height: 40dvh;
		overflow-y: auto;
		overscroll-behavior: contain;
		text-align: left;
	}
	.verdict p {
		margin: 0;
	}
	@media (prefers-reduced-motion: no-preference) {
		.verdict p {
			animation: rise 240ms ease-out;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.verdict p {
			animation: fade 120ms ease-out;
		}
	}
	.word {
		font-size: var(--text-title);
		line-height: 1.15;
	}
	.word.make {
		color: var(--color-success);
	}
	.word.mar {
		color: var(--color-danger);
	}
	.word.tokens {
		color: var(--color-text-gold);
	}
	.found,
	.next {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.next {
		margin: 0;
	}
	.when {
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
</style>
