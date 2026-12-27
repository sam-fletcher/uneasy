<!-- Festivity/InsistFlow.svelte
  Renders when the current player holds an IOU from rolling make. The book
  (p.61) lets them "insist that the host choose one option from the mar list at
  any time" — the HOST chooses which, so there is nothing to pick here: one
  button, one use. The guest's leverage is *when* they insist.

  The host answers on their pending-mar card (HostPendingMar).
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import { insistHostMar, type Plan, type Player } from '#lib/api/index.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { useReader } from '#lib/screenPlayerContext.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { afterFailedMove } from '#lib/plans/stepError.js';

	let {
		plan,
		players,
		playerID,
		onPlansChanged,
	}: {
		plan: Plan;
		players: Player[];
		/** Whose insist this is: the guest holding it. */
		playerID: number;
		onPlansChanged: () => void;
	} = $props();

	// That guest reads "you"; a watcher's copy names them (design principle 10).
	const readerID = useReader();

	let busy = $state(false);
	let error = $state('');

	async function insist() {
		if (busy) return;
		busy = true;
		error = '';
		try {
			await insistHostMar(plan.id);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not insist.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			busy = false;
		}
	}
</script>

<div class="insist-flow">
	<p class="choices-note muted">
		You can insist at any point that the host take a Mar — they choose which. {#if readerID() === playerID}You only get
			one, so pick your moment.{:else}<PlayerName {players} id={playerID} /> only gets one. Pick your moment.{/if}
	</p>
	{#if error}<ErrorText message={error} variant="panel" />{/if}
	<button class="action-btn secondary" onclick={insist} disabled={busy}>
		{busy ? '…' : 'Insist the host take a Mar'}
	</button>
</div>

<style>
	.insist-flow {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
</style>
