<!-- A stand-in for SimultaneousRevealInput in liaiseDelayCopy.test.ts: says what the reveal widget is handed
     (who the ballot is drawn as, which seats the real viewer fills, and what it asks) instead of drawing a ballot. -->
<script lang="ts">
	let {
		currentPlayerID,
		viewerSeats,
		actingAs,
		prompt,
	}: {
		currentPlayerID: number;
		viewerSeats?: number[];
		actingAs?: number[];
		prompt?: string;
		[k: string]: unknown;
	} = $props();
</script>

<p>drawnAs={currentPlayerID}</p>
<p>viewerSeats={viewerSeats === undefined ? 'none' : JSON.stringify(viewerSeats)}</p>
<p>prompt={prompt ?? 'none'}</p>
<p>actingAs={actingAs === undefined ? 'none' : JSON.stringify(actingAs)}</p>
