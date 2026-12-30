<!--
	UnsentRow.svelte — the line under a message of yours that did not get through (DECISIONS "Your
	own chat message, from the tap"; boards OM1-30, 32, 41, 43): what happened, and the one thing to
	do about it. The rest is in the message's sheet (UnsentSheet).
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import type { UnsentRow } from '#lib/chat/chatUnsent.js';

	interface Props {
		row: UnsentRow;
		onSendAgain: (id: string) => void;
		onEdit: (id: string) => void;
	}

	let { row, onSendAgain, onEdit }: Props = $props();
</script>

<div class="unsent-row">
	<ErrorText message={row.text} />
	{#if row.button === 'send'}
		<!-- Swallows mousedown as Send does, so the message box keeps its focus. -->
		<button
			type="button"
			class="action-btn secondary"
			onmousedown={(e) => e.preventDefault()}
			onclick={() => onSendAgain(row.messageID)}
		>
			Send again
		</button>
	{:else if row.button === 'edit'}
		<button type="button" class="action-btn secondary" onclick={() => onEdit(row.messageID)}>Edit</button>
	{/if}
</div>

<style>
	/* Directly under its message: the feed's gap is taken back. The same height with a button or
	   without, so a row changing what it offers moves nothing. */
	.unsent-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: var(--size-tap);
		margin-top: calc(-1 * var(--space-2));
	}
	.unsent-row :global(.error-text) {
		flex: 1;
		min-width: 0;
		margin: 0;
	}
	.unsent-row .action-btn {
		flex: none;
		white-space: nowrap;
	}
</style>
