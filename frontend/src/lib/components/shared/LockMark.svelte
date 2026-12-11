<!--
  LockMark.svelte — the padlock: a track picked but not yet public.

  Drawn at the size of the text it stands in (12px), in the text's own colour, so a grey line gets a
  grey lock (the claim sheet's padlock line, the board's "+94" on a box and under it). Decorative:
  the words beside it say what is sealed.
-->
<svg class="lock-mark" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
	<rect x="2" y="5.5" width="8" height="5.5" rx="1" fill="currentColor" />
	<path d="M4 5.5V4a2 2 0 0 1 4 0v1.5" fill="none" stroke="currentColor" stroke-width="1.3" />
</svg>

<style>
	.lock-mark {
		flex-shrink: 0;
		align-self: center;
	}
</style>
