<!-- A stand-in for SimultaneousRevealInput in liaiseDelayCopy.test.ts: says what the reveal widget is handed
     (who the ballot is drawn as, and which seats the real viewer fills) instead of drawing a ballot. -->
<script lang="ts">
	let {
		currentPlayerID,
		viewerSeats,
		actingAs,
	}: {
		currentPlayerID: number;
		viewerSeats?: number[];
		actingAs?: number[];
		[k: string]: unknown;
	} = $props();
</script>

<p>drawnAs={currentPlayerID}</p>
<p>viewerSeats={viewerSeats === undefined ? 'none' : JSON.stringify(viewerSeats)}</p>
<p>actingAs={actingAs === undefined ? 'none' : JSON.stringify(actingAs)}</p>
