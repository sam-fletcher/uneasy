<!-- plans/shared/AsPlayer.svelte
  What it wraps is one player's own part, drawn inside a screen that is someone else's: a viewer's
  own moves, live below a watcher's copy. The plan root publishes the player the screen is drawn AS
  (screenPlayerContext.ts), which there is the player being watched, so a part of the viewer's own
  would read their names ("your", on a name that knows its reader) and their at-risk cards from the
  wrong seat. Wrap such a part, once, where it is mounted, rather than in each component inside it.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { provideScreenPlayer } from '#lib/screenPlayerContext.js';

	let { playerID, children }: { playerID: number | null; children: Snippet } = $props();

	provideScreenPlayer(() => playerID);
</script>

{@render children()}
