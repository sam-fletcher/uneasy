<!-- ReAimPlanCard.svelte
  One plan to aim a Make Demands at again: "<preparer>'s Seek Answers", with the preparer's
  note under it. The title is a snippet because it names the preparer; its own component so
  a render test can reach it (the Re-Aim panel loads its options after it mounts).
-->
<script lang="ts">
	import type { Plan, Player } from '#lib/api/index.js';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { PLAN_SHORT } from './shared';

	let {
		plan,
		players,
		picked,
		onPick,
	}: {
		plan: Plan;
		players: Player[];
		picked: boolean;
		onPick: () => void;
	} = $props();
</script>

{#snippet title()}<PlayerName {players} id={plan.preparer_id} />'s {PLAN_SHORT[plan.plan_type] ??
		plan.plan_type}{/snippet}
<OptionCard
	{title}
	description={plan.preparation_notes ? `“${plan.preparation_notes}”` : undefined}
	selected={picked}
	onclick={onPick}
/>
