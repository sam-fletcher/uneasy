<!--
	VoiceToggle.svelte — Says | Does: how a peer's words read (owner, 2026-12-05).

	A radiogroup of two, so the arrow keys move between them and one is in the tab
	order. It is the message box's toggle and the edit field's: both show it only
	while the words are a peer's. A tap on it keeps the focus in the text field
	beside it (mousedown's default is swallowed), since Says / Does is used
	mid-sentence.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import type { Voice } from '#lib/chatMentions.js';

	let { voice = $bindable('says') }: { voice: Voice } = $props();

	const btns: Partial<Record<Voice, HTMLButtonElement>> = {};
	// Arrow keys move between the two radios, as a radiogroup's do, and the focus
	// follows the choice.
	function onKey(e: KeyboardEvent) {
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
		e.preventDefault();
		voice = voice === 'says' ? 'does' : 'says';
		void tick().then(() => btns[voice]?.focus());
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions, a11y_interactive_supports_focus -->
<div
	class="voice-toggle"
	role="radiogroup"
	aria-label="How the peer speaks"
	onmousedown={(e) => e.preventDefault()}
>
	{#each ['says', 'does'] as const as v (v)}
		<button
			type="button"
			class="voice-opt"
			role="radio"
			aria-checked={voice === v}
			tabindex={voice === v ? 0 : -1}
			onclick={() => { voice = v; }}
			bind:this={btns[v]}
			onkeydown={onKey}
		>{v === 'says' ? 'Says' : 'Does'}</button>
	{/each}
</div>

<style>
	/* Two radios in one control's frame. The chosen one wears the pick's mark: the
	   bright gold border (the second pixel an inset shadow) and gold text. */
	.voice-toggle {
		display: flex;
		flex: none;
	}
	.voice-opt {
		min-width: var(--size-tap);
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		border: 1px solid var(--color-border-control);
		background: var(--color-surface);
		color: var(--color-text-secondary);
		font: inherit;
		font-size: var(--text-small);
		cursor: pointer;
	}
	.voice-opt:first-child { border-radius: var(--radius-control) 0 0 var(--radius-control); }
	/* One shared hairline between the two: the second leaves its left edge to the first. */
	.voice-opt:last-child { border-radius: 0 var(--radius-control) var(--radius-control) 0; border-left-width: 0; }
	.voice-opt[aria-checked='true'] {
		position: relative;
		border-color: var(--color-you);
		box-shadow: inset 0 0 0 1px var(--color-you);
		color: var(--color-you);
	}
	.voice-opt:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
</style>
