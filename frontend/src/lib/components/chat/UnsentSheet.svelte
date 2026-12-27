<!--
	UnsentSheet.svelte — what you can do with a message of yours that did not get through (DECISIONS
	"Your own chat message, from the tap"; boards OM1-33, 42): Send again, Put back in the message
	box, Copy text, Delete. It opens as a message's sheet does, by a tap, a long-press or the "⋯".

	When the server may have the message after all, Delete and Put back ask first. A refused one has
	no Send again (it would only be refused again).
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import '#lib/components/chat/messageSheet.css';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
		/** The message as it is drawn. */
		text: string;
		/** The server may have it (chatOutbox `maybeSaved`). */
		uncertain: boolean;
		/** Open on Put back's question: the row's Edit, on a message that may be saved. */
		askPutBack: boolean;
		canSend: boolean;
		canPutBack: boolean;
		onSendAgain: () => void;
		onPutBack: () => void;
		onCopy: () => void;
		onDelete: () => void;
	}

	let {
		open,
		onClose,
		text,
		uncertain,
		askPutBack,
		canSend,
		canPutBack,
		onSendAgain,
		onPutBack,
		onCopy,
		onDelete,
	}: Props = $props();

	// The question up, if one is: set afresh each time the sheet opens or closes.
	let asking = $derived<'delete' | 'putback' | null>(open && askPutBack ? 'putback' : null);

	// Cancel goes back to the rows, or shuts a sheet that opened on the question.
	function cancel() {
		if (askPutBack) onClose();
		else asking = null;
	}
</script>

<RetinueSheet {open} {onClose}>
	<div class="message-sheet">
		<h3 class="sheet-title">Your message · not sent</h3>
		<p class="sheet-text">{text}</p>
		{#if asking === 'delete'}
			<p class="sheet-question">
				Delete this message? It may already have reached the table. If it did, it will show in the chat, and you can
				delete it there.
			</p>
			<div class="step-actions">
				<button type="button" class="action-btn primary" onclick={onDelete}>Delete</button>
				<button type="button" class="action-btn secondary" onclick={cancel}>Cancel</button>
			</div>
		{:else if asking === 'putback'}
			<p class="sheet-question">
				Put this back in the message box? It may already have reached the table. If it did, sending it again after a
				change will post it twice.
			</p>
			<div class="step-actions">
				<button type="button" class="action-btn primary" onclick={onPutBack}>Put back</button>
				<button type="button" class="action-btn secondary" onclick={cancel}>Cancel</button>
			</div>
		{:else}
			<div class="sheet-actions">
				{#if canSend}
					<button type="button" class="tap-row" onclick={onSendAgain}>Send again</button>
				{/if}
				{#if canPutBack}
					<button type="button" class="tap-row" onclick={() => (uncertain ? (asking = 'putback') : onPutBack())}>
						Put back in the message box
					</button>
				{/if}
				<button type="button" class="tap-row" onclick={onCopy}>Copy text</button>
				<button type="button" class="tap-row" onclick={() => (uncertain ? (asking = 'delete') : onDelete())}>
					Delete
				</button>
			</div>
		{/if}
	</div>
</RetinueSheet>
