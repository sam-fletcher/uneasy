<!--
	MessageSheet.svelte — what you can do with one chat message (owner, 2026-12-05 and
	2026-12-23, "Editing a chat message"; boards CH1-23).

	It opens on a long-press on a phone, and from the "⋯" on a message for a mouse
	and a keyboard: the same sheet either way. The title says whose message it is
	and when ("Your message · 9:40", or the speaker's name); under it the message's
	text, so you can see what you pressed; then the actions: Edit, Copy text, Unread
	from here, and Delete last. Edit and Delete are offered on your own messages
	while the rules allow (#lib/chatEdit `messageRights`); when one isn't, a faint
	line says why, in the refusal's words. Copy text and Unread from here are on
	every message.

	Delete asks once: the actions give way to a question and the two answers.

	It is the house sheet (RetinueSheet), so it closes the way every sheet does:
	Escape, a tap outside, the close button, a swipe down, and phone Back. It
	covers the Chat column on the table page, and the screen on a phone.
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import RetinueSheet from '#lib/components/RetinueSheet.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
		/** "Your message · 9:40", or "Lord Bram · 9:40". */
		heading: string;
		/** The message as it is drawn (tokens as names, Says quoted). It follows the
		 *  post: an edit made while the sheet is open shows here at once. */
		text: string;
		canEdit: boolean;
		canDelete: boolean;
		/** Why Edit or Delete is missing from your own message, or null. */
		why: string | null;
		/** The delete request is out. */
		deleting: boolean;
		/** Why the last delete failed. */
		error: string;
		onEdit: () => void;
		onCopy: () => void;
		onUnread: () => void;
		onDelete: () => void;
	}

	let {
		open,
		onClose,
		heading,
		text,
		canEdit,
		canDelete,
		why,
		deleting,
		error,
		onEdit,
		onCopy,
		onUnread,
		onDelete,
	}: Props = $props();

	let confirming = $state(false);
	$effect(() => {
		if (!open) confirming = false;
	});
</script>

<RetinueSheet {open} {onClose}>
	<div class="message-sheet">
		<h3 class="sheet-title">{heading}</h3>
		<p class="sheet-text">{text}</p>
		{#if confirming && canDelete}
			<p class="sheet-question">Delete this message? Its words are erased.</p>
			{#if error}<ErrorText message={error} />{/if}
			<div class="step-actions">
				<button
					type="button"
					class="action-btn primary"
					aria-busy={deleting ? 'true' : 'false'}
					disabled={deleting}
					onclick={onDelete}
				>
					Delete
				</button>
				<button type="button" class="action-btn secondary" onclick={() => (confirming = false)}>Cancel</button>
			</div>
		{:else}
			<div class="sheet-actions">
				{#if canEdit}
					<button type="button" class="tap-row" onclick={onEdit}>Edit</button>
				{/if}
				<button type="button" class="tap-row" onclick={onCopy}>Copy text</button>
				<button type="button" class="tap-row" onclick={onUnread}>Unread from here</button>
				{#if canDelete}
					<button type="button" class="tap-row" onclick={() => (confirming = true)}>Delete</button>
				{/if}
			</div>
			<!-- The reason line stands in for a refused delete's error: they say the same. -->
			{#if why}
				<p class="sheet-why">{why}</p>
			{:else if error}
				<ErrorText message={error} />
			{/if}
		{/if}
	</div>
</RetinueSheet>

<style>
	/* What was pressed, in the chat's own type. A long message scrolls inside its
	   box rather than pushing the actions off a phone's screen. */
	.sheet-text {
		margin: 0 0 var(--space-3);
		max-height: 7.5em;
		overflow-y: auto;
		font-family: var(--font-serif);
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--color-text-secondary);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}
	.sheet-actions {
		display: flex;
		flex-direction: column;
	}
	.sheet-actions :global(.tap-row:first-child) {
		border-top: 1px solid var(--color-border);
	}
	.sheet-actions :global(.tap-row) {
		font-size: var(--text-body);
		color: var(--color-text);
	}
	.sheet-question {
		margin: 0 0 var(--space-3);
		font-size: var(--text-body);
		color: var(--color-text);
	}
	.sheet-why {
		margin: var(--space-3) 0 0;
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
</style>
