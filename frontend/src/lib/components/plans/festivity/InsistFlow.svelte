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
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { afterFailedMove, isRefusal } from '#lib/plans/stepError.js';
	import { insistStatus } from '#lib/plans/festivityDraft.svelte.js';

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

	// Another guest's roll, or another's insisted mar, takes this control off the screen, and a fresh one
	// comes back after. So its busy state, and the line of an answer that never came, are kept outside the
	// component (plans/moveStatus). A refusal speaks of the table as it was, and goes with this one.
	const move = $derived(`${plan.id}:${playerID}`);
	const busy = $derived(insistStatus.busy(move));
	let refusal = $state('');
	const error = $derived(refusal || insistStatus.line(move));

	async function insist() {
		const key = move;
		if (!insistStatus.start(key)) return;
		refusal = '';
		try {
			await insistHostMar(plan.id);
			onPlansChanged();
		} catch (e) {
			const text = e instanceof Error ? e.message : 'Could not insist.';
			if (isRefusal(e)) refusal = text;
			else insistStatus.fail(key, text);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			insistStatus.end(key);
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
