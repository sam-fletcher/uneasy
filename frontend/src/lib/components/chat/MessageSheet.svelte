<!--
	MessageSheet.svelte — what you can do with one chat message (owner, 2026-12-05,
	"Editing a chat message"; boards CH1-23).

	It opens on a long-press on a phone, and from the "⋯" on a message for a mouse
	and a keyboard: the same sheet either way. The title says whose message it is
	and when ("Your message · 9:40", or the speaker's name); under it the message's
	text, so you can see what you pressed; then the actions. Edit is offered on your
	own latest message only. Copy text and Unread from here are on every message.

	It is the house sheet (RetinueSheet), so it closes the way every sheet does:
	Escape, a tap outside, the close button, a swipe down, and phone Back. It
	covers the Chat column on the table page, and the screen on a phone.
-->
<script lang="ts">
	import '$lib/components/shared/tapRow.css';
	import RetinueSheet from '$lib/components/RetinueSheet.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
		/** "Your message · 9:40", or "Lord Bram · 9:40". */
		heading: string;
		/** The message as it is drawn (tokens as names, Says quoted). It follows the
		 *  post: an edit made while the sheet is open shows here at once. */
		text: string;
		/** Your own latest message: the only one that can be edited. */
		canEdit: boolean;
		onEdit: () => void;
		onCopy: () => void;
		onUnread: () => void;
	}

	let { open, onClose, heading, text, canEdit, onEdit, onCopy, onUnread }: Props = $props();
</script>

<RetinueSheet {open} {onClose}>
	<div class="message-sheet">
		<h3 class="sheet-title">{heading}</h3>
		<p class="sheet-text">{text}</p>
		<div class="sheet-actions">
			{#if canEdit}
				<button type="button" class="tap-row" onclick={onEdit}>Edit</button>
			{/if}
			<button type="button" class="tap-row" onclick={onCopy}>Copy text</button>
			<button type="button" class="tap-row" onclick={onUnread}>Unread from here</button>
		</div>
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
</style>
