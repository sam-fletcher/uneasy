<!-- duel/BoutsLine.svelte
  The bouts' one finished line, once they end, above the roll's line:

      Bouts: hal won 2 dice, ivy won 4, 2 lost on a tie

  Before this the bouts left no trace in the step's facts. The preparer is named
  first, as the left column is; the tie clause is left out when no dice were lost.
  The words come from `boutsSummary` (./shared.ts), which has the tests.

  The line is cut with an ellipsis at 375px, and the tie clause is the part that
  gets cut. So when dice were lost, the line opens to the one full sentence that
  says what the tie did. The final roll does not repeat it: its copy is only the
  take. Owner question: should a finished line that can truncate wrap instead?
-->
<script lang="ts">
	import type { DuelBout, Player } from '$lib/api';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import LogMark from '../../LogMark.svelte';
	import FinishedStep from '../shared/FinishedStep.svelte';
	import { boutsSummary, computeAccumulated } from './shared';

	let { players, preparerID, targetID, bouts, open = false }: {
		players: Player[];
		preparerID: number | null;
		targetID: number | null;
		bouts: DuelBout[];
		/** Start with the tie sentence open (the tests pin it; the play area leaves it shut). */
		open?: boolean;
	} = $props();

	const won = $derived(boutsSummary(bouts, preparerID));
	// Dice still set aside once every bout is over: the final bout's tie lost them.
	const lost = $derived(computeAccumulated(bouts, preparerID).pending.length);
</script>

{#snippet tieSentence()}
	The final bout was a tie, so the {lost} {lost === 1 ? 'die' : 'dice'} set aside
	{lost === 1 ? 'was' : 'were'} won by nobody and {lost === 1 ? 'drops' : 'drop'} out of the roll.
{/snippet}

<FinishedStep {open} detail={lost > 0 ? tieSentence : undefined}>
	{#snippet mark()}<LogMark family="roll" />{/snippet}
	Bouts: <PlayerName {players} id={preparerID} /> {won.prep}, <PlayerName {players} id={targetID} /> {won.targ}{#if won.lost}, {won.lost}{/if}
</FinishedStep>
