<!--
  StepCell.svelte — an open step's body, in its watcher's-copy switch, that settles in when the
  next one takes its place right after your own move (owner, 2026-12-27, DECISIONS "Motion"):
  yours fades out (100ms, ease-in) and the next rises 8px into its place as it fades in (220ms,
  ease-out, from 80ms). Someone else's arrives faded. Under reduced motion, 120ms fades.

  `step` names the body drawn inside (lib/motion/stepSettle.ts), from the same data as the body,
  so the two change in one update: the old one is copied before the page is redrawn. The new one
  is the live component, usable from its first frame; the copy over it takes no taps.

  Both lie in one grid cell, outside the switch, so the copy is not faded a second time and
  nothing below jumps twice. With no table page above (a test, the style guide) nothing moves.
-->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { copyGuard } from '#lib/copyGuard.js';
	import { ownMove } from '#lib/motion/ownMove.js';
	import { useTableMotion } from '#lib/motion/tableMotion.js';
	import { leavingCopy, settles } from '#lib/motion/stepSettle.js';

	interface Props {
		watching: boolean;
		step?: string;
		/** The body's own class. */
		class?: string;
		/** Set where a change of step replaces everything here and may move what is above it
		 *  (the Shake-Up's tokens panel leaves as a spend opens). A browser anchors the scroll to
		 *  a box that outlives a change, so this one would be held in place and the page jump. */
		releaseScroll?: boolean;
		children: Snippet;
	}
	const { watching, step = '', class: extra = '', releaseScroll = false, children }: Props = $props();

	const gate = useTableMotion();
	let cell = $state<HTMLElement | null>(null);
	let live = $state<HTMLElement | null>(null);

	// Whether the step was the viewer's to act on when their move went out: "takes the place of
	// yours". Asked then, not of the screen at the change, since the row can pass to the next player
	// (and this become a copy) before the plan's data has brought their body.
	let liveAtSend = false;
	$effect(() => ownMove.onSend(() => (liveAtSend = !untrack(() => watching))));

	let drawn = untrack(() => step);
	let leaving: HTMLElement | null = null;
	let ghost: HTMLElement | null = null;

	// Before the page is redrawn: what is in `live` is still the old body.
	$effect.pre(() => {
		const next = step;
		untrack(() => {
			const from = drawn;
			drawn = next;
			if (releaseScroll && from !== next && cell) dropAnchor(cell);
			if (!live || !gate) return;
			if (!settles(from, next, liveAtSend && ownMove.active() && gate.watching())) return;
			const wasCopy = live.parentElement?.getAttribute('data-watching') === 'true';
			leaving = leavingCopy(live, wasCopy);
		});
	});

	// After it: the new body is in `live`.
	$effect(() => {
		void step;
		untrack(() => {
			if (!leaving || !cell || !live) return;
			settle(cell, live, leaving);
			leaving = null;
			// A step that has passed to someone else is no longer theirs to have settled.
			liveAtSend = !watching;
		});
	});

	/** Takes the cell out of the browser's choice of anchor until the change has been painted. */
	function dropAnchor(grid: HTMLElement) {
		grid.style.overflowAnchor = 'none';
		requestAnimationFrame(() => requestAnimationFrame(() => grid.style.removeProperty('overflow-anchor')));
	}

	/** Lays the old body over the new one and starts both moving. A change that comes during another
	 *  drops the older picture and starts again from what is on screen. */
	function settle(grid: HTMLElement, body: HTMLElement, picture: HTMLElement) {
		ghost?.remove();
		ghost = picture;
		grid.append(picture);
		// The body's own dim, if the row got here first, gives way to its arrival.
		delete body.parentElement!.dataset.dimming;
		body.classList.remove('step-rising');
		void body.offsetWidth; // so the class added next starts the animation over
		body.classList.add('step-rising');
		void over(picture).then(() => picture.remove());
		void over(body).then(() => {
			if (ghost === picture) body.classList.remove('step-rising');
		});
	}

	/** Resolves when an element's own animations have ended or been dropped. */
	function over(el: HTMLElement): Promise<unknown> {
		return Promise.allSettled(el.getAnimations().map((a) => a.finished));
	}
</script>

<div class="step-cell" bind:this={cell}>
	<div data-watching={watching} use:copyGuard={watching}>
		<div class="step-live {extra}" bind:this={live}>{@render children()}</div>
	</div>
</div>

<style>
	.step-cell {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}
	.step-live,
	.step-cell > :global(.step-ghost) {
		grid-area: 1 / 1;
		min-width: 0;
	}
	/* `backwards`: nothing is left on the body afterwards, where a transform or an opacity would keep
	   a sheet opened from inside it from covering the screen. */
	.step-cell :global(.step-rising) {
		animation: step-rise 220ms ease-out 80ms backwards;
	}
	.step-cell > :global(.step-ghost) {
		align-self: start;
		pointer-events: none;
		animation: step-leave 100ms ease-in forwards;
	}
	.step-cell > :global(.step-ghost.was-copy) {
		filter: grayscale(var(--watching-grayscale));
		opacity: var(--watching-opacity);
	}
	@keyframes step-rise {
		from {
			translate: 0 8px;
			opacity: 0;
		}
	}
	@keyframes step-leave {
		to {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.step-cell :global(.step-rising) {
			animation: step-fade-in 120ms linear backwards;
		}
		.step-cell > :global(.step-ghost) {
			animation: step-leave 120ms linear forwards;
		}
	}
	@keyframes step-fade-in {
		from {
			opacity: 0;
		}
	}
</style>
