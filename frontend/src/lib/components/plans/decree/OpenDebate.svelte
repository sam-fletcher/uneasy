<!-- Decree/OpenDebate.svelte
  Step 1 of the council meeting: the preparer finalizes the decree's text and opens the
  debate (which posts the proposed law to the chat). Everyone else is told it is being
  finalized.

  A textbox pre-populated with the drafted decree; the preparer edits it as desired.
  The text is the step's own: it is on screen exactly while the debate is unopened.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { startDebate, type Plan } from '$lib/api';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let debateDraft = $state('');
	let debateDraftSeeded = $state<number | null>(null);
	$effect(() => {
		if (scene.debateStarted) return;
		if (debateDraftSeeded !== plan.id) {
			debateDraft = scene.lawText || (plan.preparation_notes ?? '');
			debateDraftSeeded = plan.id;
		}
	});
	let debateBusy = $state(false);
	async function submitStartDebate(p: Plan) {
		if (debateBusy || !debateDraft.trim()) return;
		debateBusy = true; error = '';
		try {
			await startDebate(p.id, debateDraft.trim());
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not open the debate.';
		} finally { debateBusy = false; }
	}
</script>

{#if scene.isPreparer}
	<div class="plan-form">
		<div class="decree-title-block">
			<p class="choices-header">The decree</p>
			<p class="ft-prompt">
				Decide the text of the law you're proposing, then open the debate.
			</p>
		</div>
		<label class="form-label">
			<textarea rows={4} bind:value={debateDraft} class="form-textarea" maxlength={TEXT_LIMITS.LONG_TEXT}
				placeholder="The decree's text…"></textarea>
		</label>
		<button class="action-btn primary"
			onclick={() => submitStartDebate(plan)}
			disabled={debateBusy || !debateDraft.trim()}>
			{debateBusy ? '…' : 'Open the debate'}
		</button>
	</div>
{:else}
	<p class="choices-note muted">
		<PlayerName {players} id={plan.preparer_id} /> is finalizing the decree…
	</p>
{/if}
