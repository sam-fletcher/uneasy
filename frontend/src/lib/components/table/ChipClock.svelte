<!--
  ChipClock.svelte — the clock on a player chip (PlayerRow), in a window of its own at the
  chip's right end: from the end of the name, over the 4px gap and the clock, to the chip's
  inner edge. The clock never shows outside it and never crosses the name (owner, 2026-12-11,
  "Motion").

  A change the player watches moves (lib/motion/chipClock, watchGate):
    arriving  the chip opens (150ms, ease-in-out), then the clock slides in from the window's
              left edge and settles (200ms, ease-out). On the viewer's own chip it then bounces
              three times, each lower (6, 3, 1px, 530ms in all).
    leaving   the clock slides out through the chip's rounded end (150ms, ease-in), then the chip
              closes (150ms).
  The chip's width eases, so its neighbours move only as it does. Anything nobody watched is
  drawn at rest, and while a phase change is being read the clock holds (the page is half-read). Under reduced motion the clock fades where it stands (120ms) and the chip takes
  its new width in one step, before the clock fades in and after it has faded out.

  The window is absent when there is no clock, and as wide as the chip's padding when closed, so
  an idle chip is exactly as before; open, it adds the gap and the clock (20px).

  ANOTHER PLAYER WHO HAS MUTED THE TABLE, or every table, shows a struck bell in the clock's
  place, the same size and grey, moving as the clock does (owner, 2026-12-25: DECISIONS, "Quieter reminders"). Your
  own chip keeps the gold clock: it is how you know it's your move.
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import ClockMark from '#lib/components/shared/ClockMark.svelte';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import { createChipClock, restingClock, type ClockFrame } from '#lib/motion/chipClock.js';
	import { useTableMotion } from '#lib/motion/tableMotion.js';

	interface Props {
		/** The game is waiting on this player. */
		waiting: boolean;
		/** The viewer's own chip: the bright gold clock, and it bounces on arrival. */
		isMe: boolean;
		/** This player has muted the table, or every table. Drawn only on another's chip. */
		muted?: boolean;
	}
	const { waiting, isMe, muted = false }: Props = $props();

	// The glyph a leaving mark slides out as is the one it was: the page drops the mute mark as
	// the player leaves the waited-on set, and a bell must not turn into a clock on its way out.
	let bell = $state(untrack(() => muted && !isMe));
	$effect.pre(() => {
		if (waiting) bell = muted && !isMe;
	});

	let frame = $state.raw<ClockFrame>(untrack(() => restingClock(waiting)));
	const clock = untrack(() =>
		createChipClock(waiting, {
			gate: useTableMotion(),
			isMe: () => isMe,
			draw: (next) => (frame = next),
			after: (ms, fn) => {
				const timer = setTimeout(fn, ms);
				return () => clearTimeout(timer);
			},
		}),
	);
	$effect.pre(() => {
		const next = waiting;
		untrack(() => clock.set(next));
	});
	onDestroy(() => clock.destroy());
</script>

{#if frame.phase !== 'off'}
	<span class="clock-window" data-phase={frame.phase}>
		<span class="slide">
			<span class={['hop', { bounce: frame.bounce }]}>
				{#if bell}
					<span class="muted-mark" aria-hidden="true"><BellGlyph size={16} struck /></span>
				{:else}
					<ClockMark tone={isMe ? 'you' : 'other'} />
				{/if}
			</span>
		</span>
	</span>
{/if}

<style>
	/* The window: after the chip's gap (cancelled by the margin) to its inner edge (the margin
	   takes back the chip's right padding). Open, it is the gap, the clock and that padding;
	   closed, just the padding. The padding is the chip's own: PlayerRow narrows it at five
	   players and says so in --row-chip-pad, which the window inherits. */
	.clock-window {
		--clock-size: 1rem;
		--pad: var(--row-chip-pad, var(--space-3));
		--closed: var(--pad);
		--open: calc(var(--space-1) + var(--clock-size) + var(--pad));
		display: flex;
		align-items: center;
		align-self: stretch;
		box-sizing: border-box;
		width: var(--open);
		margin-left: calc(-1 * var(--space-1));
		margin-right: calc(-1 * var(--pad));
		padding-left: var(--space-1);
		overflow: hidden;
		/* The chip's rounded end, so a leaving clock goes out through it. */
		border-radius: 0 var(--radius-chip) var(--radius-chip) 0;
	}
	.slide,
	.hop {
		display: flex;
		flex: none;
	}
	/* The clock's grey for another player. The strike is cut in the chip's own fill. */
	.muted-mark {
		display: flex;
		color: var(--color-text-secondary);
	}

	/* Arriving: the window opens, then the clock slides in from its left edge. */
	[data-phase='in'] {
		transition: width 150ms ease-in-out;
	}
	[data-phase='in'] > .slide {
		transition: translate 200ms ease-out 150ms;
	}
	@starting-style {
		[data-phase='in'] {
			width: var(--closed);
		}
		[data-phase='in'] > .slide {
			translate: calc(-1 * (var(--space-1) + var(--clock-size))) 0;
		}
	}
	/* Leaving: the clock slides out to the right, then the window closes. */
	[data-phase='out'] {
		width: var(--closed);
		transition: width 150ms ease-in-out 150ms;
	}
	[data-phase='out'] > .slide {
		translate: calc(var(--clock-size) + var(--pad)) 0;
		transition: translate 150ms ease-in;
	}

	/* On your own chip, once it has slid in (150 + 200ms): three bounces, each lower. */
	.bounce {
		animation: bounce 530ms 350ms;
	}
	@keyframes bounce {
		0% {
			translate: 0 0;
			animation-timing-function: ease-out;
		}
		20% {
			translate: 0 -6px;
			animation-timing-function: ease-in;
		}
		40% {
			translate: 0 0;
			animation-timing-function: ease-out;
		}
		55% {
			translate: 0 -3px;
			animation-timing-function: ease-in;
		}
		70% {
			translate: 0 0;
			animation-timing-function: ease-out;
		}
		85% {
			translate: 0 -1px;
			animation-timing-function: ease-in;
		}
		100% {
			translate: 0 0;
		}
	}

	/* Fades only: no slide, no bounce, and the chip takes its width in one step, before the
	   clock fades in and after it has faded out. */
	@media (prefers-reduced-motion: reduce) {
		[data-phase='in'] {
			transition: none;
		}
		[data-phase='in'] > .slide {
			transition: opacity 120ms linear;
		}
		[data-phase='out'] {
			transition: width 0s 120ms;
		}
		[data-phase='out'] > .slide {
			translate: none;
			opacity: 0;
			transition: opacity 120ms linear;
		}
		@starting-style {
			[data-phase='in'] {
				width: var(--open);
			}
			[data-phase='in'] > .slide {
				translate: none;
				opacity: 0;
			}
		}
		.bounce {
			animation: none;
		}
	}
</style>
