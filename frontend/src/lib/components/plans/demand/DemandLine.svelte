<!-- Demand/DemandLine.svelte
  The demand as one finished line, after the preparation line and before the roll's:

      ☞ sol's demand: sol makes ravi's choices and keeps the assets       ⌄

  Open it lists the four draws and who holds each; a draw that does nothing on this plan reads
  "N/A". It is a record, so it is third person on every screen (design principle 10), and it
  reads the same before and after the winner uses a draw: it says who holds what. The hand is the
  demand's own mark, in red (DemandHandMark).
-->
<script lang="ts">
	import type { Plan, Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import DemandHandMark from '#lib/components/shared/DemandHandMark.svelte';
	import FinishedStep from '../shared/FinishedStep.svelte';
	import { demandLineFacts, type DemandClause } from './demandLine';

	let { plan, plans, players }: { plan: Plan; plans: Plan[]; players: Player[] } = $props();

	const facts = $derived(demandLineFacts(plan, plans));
</script>

{#snippet clauseWords(clause: DemandClause)}
	{#if clause === 'choices'}makes <PlayerName {players} id={plan.preparer_id} />'s choices{:else if clause === 'assets'}keeps
		the assets{:else if clause === 'leverage'}sets <PlayerName {players} id={plan.preparer_id} />'s leverage{:else}chooses
		the target{/if}
{/snippet}

{#if facts}
	<FinishedStep>
		{#snippet mark()}<DemandHandMark />{/snippet}
		<PlayerName {players} id={facts.demanderID} />'s demand:
		{#if facts.demanderClauses.length === 0}nothing changes here{:else}<PlayerName
				{players}
				id={facts.demanderID}
			/>{' '}{#each facts.demanderClauses as clause, i (clause)}{#if i > 0}{' '}and{' '}{/if}{@render clauseWords(
					clause,
				)}{/each}{/if}
		{#snippet detail()}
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
		{/snippet}
	</FinishedStep>
{/if}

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
