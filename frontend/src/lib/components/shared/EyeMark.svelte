<!--
  EyeMark.svelte — the secrets eye. Open: a secret you can read. Struck: secrets hidden from
  you. The asset card's shut row and the asset peek draw it; the drawing takes the text
  colour, and the words that say what it means are the caller's.
-->
<script lang="ts">
	let { struck = false, size = 15 }: { struck?: boolean; size?: number } = $props();
</script>

<svg
	class="eye-mark"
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
	<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
	<circle cx="12" cy="12" r="3" />
	{#if struck}<line x1="3" y1="21" x2="21" y2="3" />{/if}
</svg>
