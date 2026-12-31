<!--
  LedgerTurn.svelte — words that turn over like a ledger line when they change while the player
  watches (owner, 2026-12-11, "Motion"): the old line lifts 8px and fades (160ms, ease-in), the
  new one rises into its place from 8px below (220ms, ease-out, starting 100ms in), always
  upward. Both lie in one grid cell, so they cross without the heading changing height. Under
  reduced motion they crossfade in place.

  `words` is what the line reads as: a new `value` with the same words is redrawn in place.
  A newly mounted line arrives still. When it turns, and whether it turns at all, is
  lib/motion/turn.ts's call. The leaving layer is hidden from a screen reader, which gets no
  motion, and `inert`: nothing on a line that is going can be focused or pressed.
-->
<script lang="ts" generics="T">
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import { createTurn, type TurnFrame } from '#lib/motion/turn.js';
	import { useTableMotion } from '#lib/motion/tableMotion.js';

	interface Props {
		value: T;
		words: string;
		children: Snippet<[T]>;
	}
	const { value, words, children }: Props = $props();

	let frame = $state.raw<TurnFrame<T>>({ current: untrack(() => value), leaving: null });
	const turn = untrack(() =>
		createTurn<T>(value, words, {
			gate: useTableMotion(),
			draw: (next) => (frame = next),
			after: (ms, fn) => {
				const timer = setTimeout(fn, ms);
				return () => clearTimeout(timer);
			},
		}),
	);
	$effect.pre(() => {
		const [v, w] = [value, words];
		untrack(() => turn.update(v, w));
	});
	onDestroy(() => turn.destroy());
</script>

<!-- No whitespace between the tags: the line's text is read exactly (by a screen reader, and by
     tests that anchor on its first word). -->
<span class={['turn', { turning: frame.leaving !== null }]}>
	{#if frame.leaving !== null}<span class="layer leaving" aria-hidden="true" inert>
			{@render children(frame.leaving)}
		</span>{/if}<span class="layer current">{@render children(frame.current)}</span>
</span>

<style>
	.turn {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}
	.layer {
		grid-area: 1 / 1;
		min-width: 0;
	}
	.turning > .leaving {
		animation: lift 160ms ease-in both;
	}
	.turning > .current {
		animation: rise 220ms ease-out 100ms both;
	}
	@keyframes lift {
		to {
			translate: 0 -8px;
			opacity: 0;
		}
	}
	@keyframes rise {
		from {
			translate: 0 8px;
			opacity: 0;
		}
	}
	/* Fades only: the two lines cross in place. */
	@media (prefers-reduced-motion: reduce) {
		.turning > .leaving {
			animation: fade-out 120ms linear both;
		}
		.turning > .current {
			animation: fade-in 120ms linear both;
		}
	}
	@keyframes fade-out {
		to {
			opacity: 0;
		}
	}
	@keyframes fade-in {
		from {
			opacity: 0;
		}
	}
</style>
