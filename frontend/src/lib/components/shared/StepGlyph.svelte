<!--
  StepGlyph.svelte — the button a step's line leads with (shared/PushHelp.svelte), drawn as the
  player sees it in their browser or phone, so they can look for it.

  House icon idiom, same as AtGlyph/BellGlyph: 24×24 viewBox, stroke=currentColor, stroke-width 2,
  round caps/joins, colour from the caller. Always decoration: the line's words name the button.
-->
<script lang="ts">
	import type { StepIcon } from '#lib/notifications/push.js';

	let { name, size = 20 }: { name: StepIcon; /** Glyph edge length, in px. */ size?: number } = $props();

	// The circles are arcs, so that each glyph is one path.
	const circle = (x: number, y: number, r: number) =>
		`M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

	const PATHS: Record<StepIcon, string> = {
		// Safari's page menu: three lines, the last one short.
		menu: 'M4 7h16M4 12h16M4 17h10',
		share: 'M12 15V3M8 7l4-4 4 4M8 10H6v11h12V10h-2',
		chevron: 'M6 9l6 6 6-6',
		plus: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zM12 8v8M8 12h8',
		// Chrome's "site information" button: two sliders.
		sliders: `M3 8h9M18 8h3M3 16h3M12 16h9${circle(15, 8, 3)}${circle(9, 16, 3)}`,
		// Chrome's Permissions row: three sliders.
		permissions: 'M3 6h9M16 6h5M14 4v4M3 12h3M10 12h11M8 10v4M3 18h11M18 18h3M16 16v4',
		bell: 'M18 8a6 6 0 0 0-12 0c0 6-3 7-3 7h18s-3-1-3-7M13.7 19a2 2 0 0 1-3.4 0',
		gear: `${circle(12, 12, 6)}${circle(12, 12, 2)}M12 2v4M12 18v4M2 12h4M18 12h4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M19.1 4.9l-2.8 2.8M7.7 16.3l-2.8 2.8`,
		toggle: `M8 6h8a6 6 0 0 1 0 12H8a6 6 0 0 1 0-12z${circle(16, 12, 2)}`,
		lock: 'M7 11h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4',
		cross: 'M6 6l12 12M18 6L6 18',
		dots: `${circle(12, 5, 1)}${circle(12, 12, 1)}${circle(12, 19, 1)}`,
		// Do Not Disturb, and Focus.
		moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z',
		// Chrome's "Install and create shortcut": a screen open at the top right, an arrow down into the
		// gap. Its stand is the thick line below.
		install: 'M11.5 3H5a2 2 0 0 0-2 2v10.5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V15M17 3v9M13.5 8.5L17 12l3.5-3.5',
	};
</script>

<svg
	viewBox="0 0 24 24"
	width={size}
	height={size}
	fill="none"
	stroke="currentColor"
	stroke-width="2"
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
>
	<path d={PATHS[name]} />
	{#if name === 'install'}<path d="M8 20h8" stroke-width="3" />{/if}
</svg>

<style>
	/* The component owns its box: callers are flex containers, and a bare svg
	   there shrinks below its width attribute (HelpGlyph's note). */
	svg {
		display: block;
		flex-shrink: 0;
	}
</style>
