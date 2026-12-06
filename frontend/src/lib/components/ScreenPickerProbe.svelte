<!-- A stand-in for LazyPlanPanel in PlanPanelScreenPlayer.test.ts: draws a real CardPicker over
     the plan context's assets, so the picker's red is decided by the provider PlanPanel
     publishes. Nothing in the app renders this. -->
<script lang="ts">
	import CardPicker from './plans/CardPicker.svelte';
	import type { PlanContext } from './plans/types';

	let { ctx }: { ctx: PlanContext } = $props();
</script>

<CardPicker
	label="Pick a peer"
	items={ctx.assets}
	players={ctx.players}
	multi
	selectedMulti={[]}
	onSelectMulti={() => {}}
/>
