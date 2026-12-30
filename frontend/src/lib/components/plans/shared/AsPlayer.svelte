<!-- plans/shared/AsPlayer.svelte
  What it wraps is one player's own part, drawn inside a screen that is someone else's: a viewer's
  own moves, live below a watcher's copy. The plan root publishes the player the screen is drawn AS
  and whether it is a copy (screenPlayerContext.ts). Below a copy those are the player being watched
  and "yes", so a part of the viewer's own would name the viewer on its facts instead of saying "your",
  and would mark at-risk cards from the wrong seat. Wrap such a part, once, where it is mounted,
  rather than in each component inside it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { provideScreenPlayer } from '#lib/plans/screenPlayerContext.js';

	let { playerID, children }: { playerID: number | null; children: Snippet } = $props();

	provideScreenPlayer(
		() => playerID,
		() => false,
	);
</script>

{@render children()}
