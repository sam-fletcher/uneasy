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
	import DemandRows from './DemandRows.svelte';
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
			<DemandRows {facts} {players} />
		{/snippet}
	</FinishedStep>
{/if}
