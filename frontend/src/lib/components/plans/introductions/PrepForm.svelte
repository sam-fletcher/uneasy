<!-- Introductions/PrepForm.svelte
  Prep: how many peers (1–4, which sets the difficulty) and the intent.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPrepText } from '#lib/savedText.svelte.js';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import FormField from '../FormField.svelte';
	import DifficultyPiece from '../shared/DifficultyPiece.svelte';
	import { introductionsView } from '#lib/plans/difficulty.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as { peer_count?: number; notes?: string } | null);

	let miPeerCount = $state(1);
	const prepNotes = useSavedPrepText(() => ctx, 'make_introductions');
	let prepBusy = $state(false);
	let prepError = $state('');

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (!prepNotes.value.trim()) {
			prepError = 'Write their role.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			const sent = prepNotes.sending();
			await preparePlan(gameID, {
				plan_type: 'make_introductions',
				peer_count: miPeerCount,
				preparation_notes: prepNotes.value.trim(),
			});
			miPeerCount = 1;
			sent();
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
			await afterFailedMove(e, ctx.onPlansChanged);
		} finally {
			prepBusy = false;
		}
	}

	$effect(() => {
		if (!readOnly) return;
		miPeerCount = prepDraft?.peer_count ?? 1;
		prepNotes.value = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void miPeerCount;
		void prepNotes.value;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ peer_count: miPeerCount, notes: prepNotes.value });
		}, 150);
	});
	onDestroy(() => {
		if (emitTimer) clearTimeout(emitTimer);
	});
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
		<FormField label="Number of peers">
			<div class="chip-row count-chips">
				{#each [1, 2, 3, 4] as n (n)}
					<Chip selected={miPeerCount === n} theirs={readOnly} onclick={() => (miPeerCount = n)}>{n}</Chip>
				{/each}
			</div>
		</FormField>
		<DifficultyPiece view={introductionsView(miPeerCount)} players={ctx.players} />
		<label class="form-label">
			<span class="form-label-text">Their role</span>
			<textarea
				rows={3}
				bind:value={prepNotes.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="Who will they be, at court or beyond it? A spymaster, a smuggler, a wandering prophet?"
				required></textarea>
		</label>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepNotes.value.trim()}>
				{prepBusy ? '…' : 'Prepare to Make Introductions'}
			</button>
		</div>
	</div>
</fieldset>

<style>
	/* A single digit is a short word, so the count chips are held to the tap
	   width. The chip is a child component's element, hence :global. */
	.count-chips :global(.chip) {
		min-width: var(--size-tap);
	}
</style>
