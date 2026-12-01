<!-- Demand/CompleteDemand.svelte
  The preparer's Complete, once the draft (make) or the counter-demand (mar) is in.
-->
<script lang="ts">
	import { completePlan, type Plan } from '$lib/api';
	import type { PlanContext } from '../types';

	let { ctx, plan, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);

	let resBusy = $state(false);
	async function onComplete() {
		if (resBusy) return;
		resBusy = true; error = '';
		try {
			await completePlan(plan.id);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not complete plan.';
		} finally { resBusy = false; }
	}
</script>

<button class="action-btn primary" onclick={onComplete} disabled={resBusy}>
	{resBusy ? '…' : 'Complete plan'}
</button>
