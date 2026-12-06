<!-- plans/shared/DelayThresholdNote.svelte
  The line every Make War / Clandestinely Liaise delay reveal is played
  against: how high the average may go before the plan lands past row 13, and
  what happens if it does.

  The faces are CHOSEN, not rolled (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md, the
  2026-07-27 ruling), which is what makes overflow avoidable rather than
  arbitrary — so the threshold has to be stated outright. Submission is
  simultaneous, so no one participant can guarantee the average; everyone can
  still know the line.

  Renders nothing while nothing can overflow: the delay is ceil(average of d6
  faces), which caps at 6, so a row with six or more rows left behind it has no
  reachable overflow to warn about.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import { FINAL_ROW } from '../shared';
	import Notice from '#lib/components/shared/Notice.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	let {
		currentRow,
		endingMode,
		slotSpent,
		players,
		preparerID,
	}: {
		currentRow: number;
		/** game.ending_mode — null until the table's row 7 → 8 vote settles it. */
		endingMode: string | null;
		/** Whether the PREPARER's one Explosive Finale plan is already spent.
		 *  It is their slot the collapse would spend, not the submitter's. */
		slotSpent: boolean;
		/** The roster and the preparer, so their name is drawn by <PlayerName>. */
		players: Player[];
		preparerID: number;
	} = $props();

	/** The highest delay that still fits on the record. */
	const maxDelay = $derived(FINAL_ROW - currentRow);

	/** ceil(avg) caps at 6, so below this there is nothing to warn about. */
	const canOverflow = $derived(maxDelay < 6);
</script>

<!-- What happens past the line. A snippet, not a string, because it names the preparer. -->
{#snippet outcome()}
	{#if endingMode === 'explosive_finale' && !slotSpent}
		under an Explosive Finale it collapses onto row {FINAL_ROW} instead, and that spends <PlayerName
			{players}
			id={preparerID}
		/>'s one Explosive Finale plan.
	{:else if endingMode === 'explosive_finale'}
		<PlayerName {players} id={preparerID} />'s Explosive Finale plan is already spent, so there is nowhere for it to go
		— the plan falls through and you need to choose something else.
	{:else}
		nothing may be placed there, so the plan falls through and you need to choose something else.
	{/if}
{/snippet}

{#if canOverflow}
	<!-- A warning: an overflow here costs either the bonus plan or the whole
	     declaration. A mark and orange words, no box. -->
	<Notice tone="warning">
		{#if maxDelay < 1}
			<span class="delay-threshold-head">There is no room left on the record.</span>
			Any delay at all lands past row {FINAL_ROW}: {@render outcome()}
		{:else}
			<span class="delay-threshold-head">Keep the average at {maxDelay} or below.</span>
			The delay is everyone's face averaged and rounded up. Anything higher lands past row {FINAL_ROW}: {@render outcome()}
		{/if}
	</Notice>
{/if}

<style>
	.delay-threshold-head {
		display: block;
	}
</style>
