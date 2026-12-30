<!-- MakeWar/DelayReveal.svelte
  Per-participant die-face reveal that sets the war's delay (ceil average).
  Non-participants see this block only as a "waiting…" note; the join
  buttons live in WarStatus.
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import SimultaneousRevealInput from '../SimultaneousRevealInput.svelte';
	import DelayThresholdNote from '../shared/DelayThresholdNote.svelte';

	let {
		delayRevealID,
		currentPlayerID,
		amParticipant,
		revealParticipants,
		currentRow,
		endingMode,
		slotSpent,
		players,
		preparerID,
		viewerSeats,
	}: {
		delayRevealID: number;
		currentPlayerID: number | null;
		amParticipant: boolean;
		revealParticipants: { player_id: number; name_id: number }[];
		currentRow: number;
		endingMode: string | null;
		slotSpent: boolean;
		players: Player[];
		preparerID: number;
		/** Inside a watcher's copy: the seats the real viewer fills (see SimultaneousRevealInput). */
		viewerSeats?: number[];
	} = $props();

	let reveal = $state<ReturnType<typeof SimultaneousRevealInput> | null>(null);
	/** The reveal's answer (SimultaneousRevealInput); a viewer with no vote says nothing. */
	export function speaksFor(words: string): boolean {
		return reveal?.speaksFor(words) ?? false;
	}
</script>

<div class="choices-section">
	<p class="choices-note">The row delay is the average of each participant's choice, rounded up.</p>
	<!-- Everyone sees the line, participant or not: the faces are chosen rather
	     than rolled, so overflowing row 13 is a decision the table is making. -->
	<DelayThresholdNote {currentRow} {endingMode} {slotSpent} {players} {preparerID} />
	{#if amParticipant && currentPlayerID != null}
		<SimultaneousRevealInput
			bind:this={reveal}
			revealID={delayRevealID}
			{currentPlayerID}
			{players}
			participants={revealParticipants}
			{viewerSeats}
			prompt=""
		/>
	{/if}
</div>
