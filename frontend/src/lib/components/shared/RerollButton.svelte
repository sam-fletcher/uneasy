<!--
  RerollButton.svelte — the "another one" button: the house secondary (deep-gold
  outline, no fill; shared/actionButton.css) made square at the touch minimum
  around its two-arrows icon. SuggestionPicker (an example for a text field) and
  the scene setup form (a scene idea) both draw it, so there is one reroll.

  A button, not a third grey box beside its neighbours. A watcher's copy of it is
  greyed out and inert like any other button (copyGuard).
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';

	interface Props {
		onclick: () => void;
		disabled?: boolean;
		/** What it does, for the tooltip and the screen reader. */
		label?: string;
	}

	const { onclick, disabled = false, label = 'Another suggestion' }: Props = $props();
</script>

<button
	type="button"
	class="action-btn secondary sp-reroll not-a-move"
	title={label}
	aria-label={label}
	{disabled}
	{onclick}
>
	<svg
		viewBox="0 0 24 24"
		width="18"
		height="18"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4" />
		<path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4" />
	</svg>
</button>

<style>
	/* The house secondary (shared/actionButton.css gives it the outline, the words,
	   the hover, the focus ring and the greyed-out look), made square at the touch
	   minimum around its icon. Two classes, to beat .action-btn's own padding and
	   alignment whichever sheet loads last. */
	.action-btn.sp-reroll {
		flex: none;
		width: var(--size-tap);
		height: var(--size-tap);
		padding: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		align-self: auto;
		transition: border-color 120ms ease;
	}

	/* Reduced motion removes the travel, not the feedback. */
	@media (prefers-reduced-motion: reduce) {
		.action-btn.sp-reroll {
			transition: none;
		}
	}
</style>
