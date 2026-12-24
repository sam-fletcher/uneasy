<!-- A stand-in for LazyPlanPanel in PlanPanelScreenPlayer.test.ts: draws a real CardPicker over
     the plan context's assets, and a fact naming the screen player, so the picker's red and who
     reads "you" are both decided by the provider PlanPanel publishes. Nothing in the app renders
     this. -->
<script lang="ts">
	import CardPicker from './plans/CardPicker.svelte';
	import PlayerName from './shared/PlayerName.svelte';
	import type { PlanContext } from './plans/types';

	let { ctx }: { ctx: PlanContext } = $props();
</script>

<p data-testid="fact">Peer of <PlayerName players={ctx.players} id={ctx.currentPlayerID} reader /></p>

<CardPicker
	label="Pick a peer"
	items={ctx.assets}
	players={ctx.players}
	multi
	selectedMulti={[]}
	onSelectMulti={() => {}}
/>
