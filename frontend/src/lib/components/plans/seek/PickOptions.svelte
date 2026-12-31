<!-- Seek/PickOptions.svelte
  Resolve: option counts picker (repeatable, total = dice result) → makeChoice.

  The option list is the same for make and mar (per spec). The choice actor (preparer,
  or a perform_steps demand winner acting in their place) picks; everyone else sees the
  same option list greyed out. On a mar the preparer must additionally describe a flaw
  in (difficulty − result) of their OWN resources; that penalty sub-flow blocks completion
  until satisfied, and the note here says what it will be.

  At a result of 0 there is nothing to pick, and the server records that as the dice land
  (ForcedChoicer), so this screen is skipped. A plan whose dice landed before it did so
  still gets here: the steppers give way to words and a button that submits no picks.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { makeChoice, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import Stepper from '../shared/Stepper.svelte';
	import type { PlanContext } from '../types';
	import { LAST_STEP_TEXT, OPTIONS, type SeekScene } from './shared';
	import type { SeekDrafts } from './drafts.svelte';

	let {
		ctx,
		plan,
		scene,
		drafts,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: SeekScene;
		drafts: SeekDrafts;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const rollOutcome = $derived(ctx.rollOutcome);
	const activeRoll = $derived(ctx.activeRoll);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let choicesBusy = $state(false);

	// "Choose a number of these options equal to your result" — exactly result,
	// on both a make and a mar (MaxChoices = result).
	const requiredPicks = $derived(activeRoll?.result ?? null);
	// Every die cancelled: no options are owed (p.53), so none are offered.
	const nothingToPick = $derived(requiredPicks === 0);

	const atCap = (key: string): boolean => {
		const cap = scene.optionCap[key];
		return cap != null && (drafts.counts[key] ?? 0) >= cap;
	};

	function bump(key: string, delta: number) {
		// Can't pick an option with no valid target, or past its live target count.
		if (delta > 0 && (!scene.optionAvailable[key] || atCap(key))) return;
		// Don't let the running total exceed the dice quota.
		if (delta > 0 && requiredPicks != null && drafts.total >= requiredPicks) return;
		const next = Math.max(0, (drafts.counts[key] ?? 0) + delta);
		drafts.counts = { ...drafts.counts, [key]: next };
	}

	async function onApplyChoices(p: Plan, outcome: 'make' | 'mar') {
		if (choicesBusy) return;
		if (requiredPicks != null ? drafts.total !== requiredPicks : drafts.total === 0) return;
		choicesBusy = true;
		error = '';
		try {
			const flat: string[] = [];
			for (const opt of OPTIONS) {
				for (let i = 0; i < (drafts.counts[opt.key] ?? 0); i++) flat.push(opt.key);
			}
			await makeChoice(p.id, outcome, flat);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not apply choices.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			choicesBusy = false;
		}
	}

	// The choice actor (preparer, or a perform_steps demand winner acting in their
	// place) picks; everyone else sees the same option list greyed out.
	const canPick = $derived(scene.amChoiceActor);
	const marPenalty = $derived(scene.marPenalty);
</script>

<fieldset class="resolve-mirror-wrap">
	<div class="choices-section">
		<p class="choices-header">
			<span class="outcome-{rollOutcome}">
				{rollOutcome === 'make' ? 'Make' : 'Mar'}
			</span> options
		</p>
		<p class="choices-note">
			{#if nothingToPick}
				The result is 0, so there are no options to pick.
			{:else}
				Pick options equal to the dice result (repeatable){#if requiredPicks != null}: choose exactly {requiredPicks}{/if}.
			{/if}
			{#if marPenalty && marPenalty.owed > 0}
				After this step, also describe a flaw in (break) {marPenalty.owed} of <PlayerName
					{players}
					id={plan.preparer_id}
					reader
					possessive
				/> own resource assets.
				{#if marPenalty.owed < marPenalty.shortfall}
					{' '}The plan marred by {marPenalty.shortfall}, but only {marPenalty.owed} of <PlayerName
						{players}
						id={plan.preparer_id}
						reader
						possessive
					/> resources can still be flawed.
				{/if}
			{:else if marPenalty && marPenalty.shortfall > 0}
				The plan marred by {marPenalty.shortfall}, but none of <PlayerName
					{players}
					id={plan.preparer_id}
					reader
					possessive
				/> resources can still be flawed, so there is no flaw to describe.
			{/if}
		</p>
		{#if !nothingToPick}
			{#each OPTIONS as opt (opt.key)}
				{const available = $derived(scene.optionAvailable[opt.key])}
				<Stepper
					label={opt.label}
					count={drafts.counts[opt.key] ?? 0}
					onstep={(d) => bump(opt.key, d)}
					dimmed={!available}
					incDisabled={!available || atCap(opt.key) || (requiredPicks != null && drafts.total >= requiredPicks)}
				>
					{opt.label}{#if !available}{' '}<span class="choices-note muted">
							— no valid targets
						</span>{:else if atCap(opt.key)}{' '}<span class="choices-note muted">— all targets picked</span>{/if}
				</Stepper>
			{/each}
			<p class="choices-note">
				Total picks: <strong>{drafts.total}</strong>{#if requiredPicks != null}{' '}/ {requiredPicks}{/if}
			</p>
		{/if}
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16). -->
		<button
			class="action-btn primary"
			onclick={() => onApplyChoices(plan, rollOutcome!)}
			disabled={!canPick ||
				choicesBusy ||
				(requiredPicks != null ? drafts.total !== requiredPicks : drafts.total === 0)}
		>
			{choicesBusy ? '…' : nothingToPick ? 'Skip — nothing to pick' : 'Apply choices'}
		</button>
		{#if canPick}
			<!-- With no picks and no flaw owed, this press is the plan's last. -->
			<EndsNote show={nothingToPick && marPenalty?.owed === 0} text={LAST_STEP_TEXT} />
		{/if}
	</div>
</fieldset>
