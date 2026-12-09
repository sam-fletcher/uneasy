<!-- shared/OwnSettled.svelte
  The viewer's own part of a step, settled, drawn beside a watcher's copy (round 16: "done sees the first
  remaining player's copy with their own part settled"). A player who has finished a step the game still
  waits on others for sees the next waitee's screen as a copy, and their own pick would otherwise be
  nowhere. It is the viewer's own, so it is never faded with the copy around it (`data-watching='off'`, app.css).
  Decide whether to draw it from `viewerOf(ctx)` and the viewer's own payload, never the player the copy
  is drawn as.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	let { children }: { children: Snippet } = $props();
</script>

<div data-watching="off" class="own-settled"><p class="choices-note">{@render children()}</p></div>
