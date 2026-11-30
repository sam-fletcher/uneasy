<!-- duel/BoutsLine.svelte
  The bouts' one finished line, once they end, above the roll's line:

      Bouts: hal won 2 dice, ivy won 4, 2 lost on a tie

  Before this the bouts left no trace in the step's facts. The preparer is named
  first, as the left column is; the tie clause is left out when no dice were lost.
  The words come from `boutsSummary` (./shared.ts), which has the tests.
-->
<script lang="ts">
	import type { DuelBout, Player } from '$lib/api';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import LogMark from '../../LogMark.svelte';
	import FinishedStep from '../shared/FinishedStep.svelte';
	import { boutsSummary } from './shared';

	let { players, preparerID, targetID, bouts }: {
		players: Player[];
		preparerID: number | null;
		targetID: number | null;
		bouts: DuelBout[];
	} = $props();

	const won = $derived(boutsSummary(bouts, preparerID));
</script>

<FinishedStep>
	{#snippet mark()}<LogMark family="roll" />{/snippet}
	Bouts: <PlayerName {players} id={preparerID} /> {won.prep}, <PlayerName {players} id={targetID} /> {won.targ}{#if won.lost}, {won.lost}{/if}
</FinishedStep>
