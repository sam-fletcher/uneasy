<!--
  Fetches a plan's panel behind its preparation form, so it is in hand for what follows (a delay
  vote, the plan resolving). Draws nothing, and nothing waits on it. A failure is left for
  LazyPlanPanel to report when the panel is needed; Safari keeps it failed until a reload.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import type { PlanType } from '#lib/api/types.js';
	import { loadPanel } from './registry';

	let { planType }: { planType: PlanType } = $props();

	onMount(() => {
		loadPanel(planType).catch(() => {});
	});
</script>
