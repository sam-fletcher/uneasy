<!-- Demand/CompleteDemand.svelte
  The preparer's Complete, once the draft (make) or the counter-demand (mar) is in.
-->
<script lang="ts">
	import type { Plan } from '#lib/api/index.js';
	import CompleteButton from '../shared/CompleteButton.svelte';
	import type { PlanContext } from '../types';

	let {
		ctx,
		plan,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();
</script>

<CompleteButton {ctx} {plan} bind:error />
