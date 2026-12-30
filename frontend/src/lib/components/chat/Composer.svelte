<!--
	Composer.svelte — the message box and Send, and what belongs to the field: the "is writing" signal,
	Enter and ↑, and focus. The words and who says them are lib/chat/chatBoxState's.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import type { Asset, Player, Scene, ScenePeerView } from '#lib/api/index.js';
	import type { ChatBox } from '#lib/chat/chatBoxState.svelte.js';
	import ComposerField from '#lib/components/chat/ComposerField.svelte';
	import SendGlyph from '#lib/components/SendGlyph.svelte';

	interface Props {
		box: ChatBox;
		/** The assets named lately, which the "#" list shows first. */
		recentNamed: number[];
		currentPlayerID: number | null;
		players: Player[];
		assets: Asset[];
		activeScene: Scene | null;
		activeScenePeers: ScenePeerView[];
		/** A message went into the queue. */
		onSent: () => void;
		/** ↑ in an empty box: the panel says whether there is a message to edit, and starts it. */
		onArrowUp: (e: KeyboardEvent) => void;
	}

	const {
		box,
		recentNamed,
		currentPlayerID,
		players,
		assets,
		activeScene,
		activeScenePeers,
		onSent,
		onArrowUp,
	}: Props = $props();

	// The field itself (the box that grows, the grey frame, the list) is
	// chat/ComposerField, shared with the edit field.
	let composer = $state<ReturnType<typeof ComposerField> | null>(null);
	export function focus() {
		composer?.focus();
	}

	let lastTypingSent = 0;
	let typingStopTimeout: ReturnType<typeof setTimeout> | null = null;

	function onInput() {
		const now = Date.now();
		if (now - lastTypingSent > 2500) {
			window.dispatchEvent(
				new CustomEvent('uneasy:typing', { detail: { typing: true, speakingAsAssetID: box.speakingAsAssetID } }),
			);
			lastTypingSent = now;
		}
		if (typingStopTimeout) clearTimeout(typingStopTimeout);
		typingStopTimeout = setTimeout(stopTyping, 2000);
	}

	function stopTyping() {
		if (typingStopTimeout) clearTimeout(typingStopTimeout);
		typingStopTimeout = null;
		lastTypingSent = 0;
		window.dispatchEvent(new CustomEvent('uneasy:typing', { detail: { typing: false } }));
	}

	function send() {
		if (!box.send()) return;
		// A send starts the next message over: an Escape on the last one's "@" must
		// not keep the list shut for this one's.
		composer?.resetMentions();
		stopTyping();
		onSent();
	}

	// Keys the list did not take. Enter sends; ↑ in an empty box is the panel's (an edit of your
	// latest message).
	function onComposeKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			void send();
			return;
		}
		if (e.key === 'ArrowUp') onArrowUp(e);
	}
</script>

<!-- Focus must survive a send, so you can fire off several messages in a
     row the way you would in Discord. Two rules keep it there:
     1. The textarea is never `disabled` — disabling a focused element
        blurs it, and on mobile that blur closes the soft keyboard, which
        a later programmatic .focus() can't reopen (it's past the user
        gesture). A second Enter finds the box empty.
     2. The Send and @ buttons swallow mousedown's default, so clicking them
        never moves focus off the textarea — otherwise the button ends up
        focused, then goes disabled as the box empties, and focus falls to <body>.
     The keyboard still opens only when the box is tapped, never on arrival
     (docs/style/components/chat-feed.md; the chat design ruling). -->
<div class="compose-row">
	<ComposerField
		bind:this={composer}
		recentIDs={recentNamed}
		bind:value={() => box.words, box.setWords}
		bind:picks={() => box.picks, box.setPicks}
		affix={box.affix}
		speakingAsAssetID={box.speakingAsAssetID}
		{currentPlayerID}
		{players}
		{assets}
		scene={activeScene}
		scenePeers={activeScenePeers}
		oninput={onInput}
		onkey={onComposeKey}
	/>
	<!-- Greyed out (the house button's disabled look) until there is something
	     to send: it says "nothing to do yet" without spending the main
	     button's deep gold. It never waits for an earlier message. -->
	<button
		type="button"
		class="action-btn primary send"
		aria-label="Send"
		onmousedown={(e) => e.preventDefault()}
		onclick={send}
		disabled={!box.words.trim()}
	>
		<span class="send-glyph"><SendGlyph size={20} /></span>
	</button>
</div>

<style>
	/* The row aligns to the bottom, so Send stays at the foot of a box that has
	   grown to five lines. */
	.compose-row {
		display: flex;
		gap: var(--space-2);
		align-items: flex-end;
	}

	/* The house main button, a 44px square with the plane in it. It greys out by
	   itself while disabled (actionButton.css), which is how Send reads "nothing to
	   send". While a send is in flight the plane dims in place of a "…". */
	.send {
		flex: none;
		align-self: flex-end;
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--size-tap);
		height: var(--size-tap);
		min-width: var(--size-tap);
		padding: 0;
	}
	.send-glyph {
		display: flex;
	}
</style>
