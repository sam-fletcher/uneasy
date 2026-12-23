<!-- Demand/DemandRows.svelte
  The four draws of a demand and who holds each: "Choices after the roll", "Keeps the assets",
  "Leverage on the roll", "The target", a draw that does nothing on this plan reading "N/A".

  One component for the two places that list them (the open finished line, DemandLine, and the card
  every red hand opens, peek/DemandCard), so the rows are the same words in both (owner, 2026-12-19,
  docs/decisions/screen-anatomy/a-demand-on-someone-elses-plan.md, "Every hand opens the same card").
  A record, so it names players and never says "you" (design principle 10).
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { DemandLineFacts } from './demandLine';

	let { facts, players }: { facts: DemandLineFacts; players: Player[] } = $props();
</script>

<ul class="demand-rows">
	{#each facts.rows as row (row.clause)}
		<li>
			<span class="row-label">{row.label}</span>
			<span class="row-holder">
				{#if row.na}N/A{:else}<PlayerName {players} id={row.holderID} />{/if}
			</span>
		</li>
	{/each}
</ul>

<style>
	.demand-rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: var(--text-small);
	}
	.demand-rows li {
		display: flex;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.row-label {
		color: var(--color-text-secondary);
	}
	.row-holder {
		text-align: right;
	}
</style>
