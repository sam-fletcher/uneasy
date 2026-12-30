<!--
  MuteSheet.svelte — the bell's sheet: how long to mute for.

  Three lengths, each acting at once and naming the day it ends. While a mute
  runs, "Unmute" stands above them as the main button, and the lengths count
  from now (DECISIONS, "Quieter reminders").

  It takes its words (title, sentence, notes) so that a mute with a different
  reach can use it. It sends nothing itself: the caller does, holds `pending`
  while the request is out and closes the sheet when it has worked. The buttons
  are off meanwhile, so a second tap can't send a second one.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { MUTE_LENGTHS, muteEnd, untilWords, type MuteDays } from '#lib/notifications/muteWords.js';

	interface Props {
		open: boolean;
		onClose: () => void;
		title: string;
		/** What is being muted, and what still gets through. */
		sentence: string;
		/** The small print under the lengths, a paragraph each. */
		notes: readonly string[];
		/** A mute is running: offer Unmute, and the lengths as a new mute from now. */
		muted: boolean;
		pending: boolean;
		/** The last change failed. */
		error?: string;
		onPick: (days: MuteDays) => void;
		onUnmute: () => void;
	}

	const { open, onClose, title, sentence, notes, muted, pending, error, onPick, onUnmute }: Props = $props();

	// The days are counted from the moment the sheet opens.
	const now = $derived(open ? Date.now() : 0);
</script>

<RetinueSheet {open} {onClose}>
	<h3 class="sheet-title">{title}</h3>
	<div class="mute-sheet">
		<p class="sentence">{sentence}</p>
		{#if error}<ErrorText message={error} />{/if}
		{#if muted}
			<button type="button" class="action-btn primary unmute" disabled={pending} onclick={onUnmute}>Unmute</button>
			<p class="small">Or mute from now for:</p>
		{/if}
		<div class="lengths">
			{#each MUTE_LENGTHS as { days, label } (days)}
				<button type="button" class="action-btn secondary length" disabled={pending} onclick={() => onPick(days)}>
					<span>{label}</span>
					<span class="end">{untilWords(muteEnd(days, now), now)}</span>
				</button>
			{/each}
		</div>
		{#each notes as note (note)}
			<p class="small">{note}</p>
		{/each}
	</div>
</RetinueSheet>

<style>
	.mute-sheet {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.mute-sheet p {
		margin: 0;
	}
	/* A table's title can be one long unbroken word. */
	.sentence {
		overflow-wrap: anywhere;
	}
	.small {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.unmute,
	.length {
		align-self: stretch;
	}
	.lengths {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	/* The length on the left, the day it ends on the right. */
	.length {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.end {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.length:disabled .end {
		color: inherit;
	}
</style>
