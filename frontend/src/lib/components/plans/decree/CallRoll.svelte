<!-- Decree/CallRoll.svelte
  Step 4: the signatory closes the debate (only once it's open and every eligible player
  has decided), which opens the dice roll for the council.
-->
<script lang="ts">
	import { callRoll, type Plan } from '#lib/api/index.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';
	import { isRefusal } from '#lib/plans/stepError.js';

	let {
		ctx,
		plan,
		scene,
		reportFor,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** Writes the panel's error line, for the step the request was sent from. */
		reportFor: () => (text: string) => void;
	} = $props();

	const onRollCreated = $derived(ctx.onRollCreated);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let callBusy = $state(false);
	async function submitCallRoll(p: Plan) {
		if (callBusy) return;
		callBusy = true;
		const report = reportFor();
		report('');
		try {
			const res = await callRoll(p.id);
			if (res.roll) onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not call the roll.');
			if (isRefusal(e)) onPlansChanged();
		} finally {
			callBusy = false;
		}
	}
</script>

<div class="plan-form">
	{#if scene.pendingDeciderIDs.length === 0}
		<p class="ft-prompt">The council is final. Discuss the decree in the chat, then call for the roll.</p>
	{/if}
	<button
		class="action-btn primary"
		onclick={() => submitCallRoll(plan)}
		disabled={callBusy || scene.pendingDeciderIDs.length > 0}
	>
		{callBusy ? '…' : 'End the debate'}
	</button>
	<EndsNote text="This ends the debate and opens the dice roll for the council." />
</div>
