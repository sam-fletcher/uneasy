<!--
  RecordLink.svelte — the words "Laws, rumors and tones" under a writing field, which open the
  table's laws, rumors and tones in a peek (DECISIONS "Laws, rumors and tones while writing",
  owner, 2026-12-12; canvas LR5, LR6). It goes under every field that states a new fact of the
  fiction which later play must keep to: a law (a treaty included), a rumor, a marginalia, a
  Seek Answers truth or truthful answer, Spread Propaganda's changes to society, a scene's
  situation (Chronicle Histories' scene from the past too). The test: does it state something new
  that later play has to agree with? Not an asset's name, a secret, a question, chat, a roll's
  narration (how you act, not what is so) or a scene's line for the Public Record.
  <RecordField> places it; nothing else draws it.

  It looks and behaves as a pressable asset name does (inlineText.css), at the label size and
  not italic, since italic means an asset. Its `aria-expanded` is what keeps it working in a
  watcher's copy (#lib/plans/copyGuard), and `nameMouseDown` what keeps the phone keyboard up.

  Its tap box hangs down from the text, 24px tall, without taking any room: an exception to
  the 44px rule. The text sits at the top of the box, since the field is just above.
-->
<script lang="ts">
	import '#lib/components/shared/inlineText.css';
	import {
		closePeek,
		nameClick,
		nameKeyDown,
		nameMouseDown,
		openedPeek,
		togglePeek,
		useAssetPeek,
		useAssetPeekLayer,
	} from '#lib/peek/assetPeek.svelte.js';

	const data = useAssetPeek();
	const layer = useAssetPeekLayer();

	const uid = $props.id();
	const peekID = `${uid}-peek`;
	let el = $state<HTMLElement>();
	const expanded = $derived(el != null && openedPeek()?.anchor === el);

	function press(keyboard: boolean) {
		if (!el || layer == null) return;
		togglePeek({ kind: 'record', layer, anchor: el, id: peekID, keyboard });
	}

	// The link goes (its step moves on) with its card open.
	$effect(() => {
		const node = el;
		if (!node) return;
		return () => {
			if (openedPeek()?.anchor === node) closePeek();
		};
	});
</script>

{#if data && layer != null}
	<span
		bind:this={el}
		class="record-link"
		class:open={expanded}
		role="button"
		tabindex="0"
		data-record-peek
		aria-expanded={expanded}
		aria-controls={expanded ? peekID : undefined}
		onclick={(e) => nameClick(e, press)}
		onkeydown={(e) => nameKeyDown(e, press)}
		onmousedown={nameMouseDown}
	>
		Laws, rumors and tones
	</span>
{/if}

<style>
	.record-link {
		position: relative;
		flex: none;
		color: var(--color-text-secondary);
		font-size: var(--text-label);
		font-style: normal;
		font-weight: 400;
		white-space: nowrap;
	}
	/* The tap box: from the top of the words down into the space below, never up into the field.
	   The words are far wider than the 44px it must also be. */
	.record-link::after {
		content: '';
		position: absolute;
		top: 0;
		right: 0;
		left: 0;
		/* 24px, WCAG 2.2's AA floor. */
		height: var(--space-5);
	}
</style>
