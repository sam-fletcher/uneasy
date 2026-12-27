<!-- MakeWar/WithdrawPeace.svelte
  The proposer takes their open peace terms back, until the vote closes (RULINGS, Make War,
  owner 2026-12-24). A secondary: nobody is waiting on them. Drawn under the terms on the
  proposer's own screen (PeaceFlow), and below the copy for a proposer watching a voter's
  (MakeWarPanel).
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import { withdrawPeace } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';

	let {
		planID,
		proposalID,
		onChanged,
		rereadWar,
		setError,
	}: {
		planID: number;
		proposalID: number;
		onChanged: () => Promise<void> | void;
		/** Reads the war and the assets again, after a move refused for what was sent (a 400). */
		rereadWar: () => void;
		setError: (msg: string) => void;
	} = $props();

	let busy = $state(false);
	async function withdraw() {
		if (busy) return;
		busy = true;
		// Held from the tap: it reports about the terms tapped on, which may be gone by the answer.
		const report = setError;
		report('');
		try {
			await withdrawPeace(planID, proposalID);
			await onChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not withdraw.');
			await afterFailedMove(e, rereadWar);
		} finally {
			busy = false;
		}
	}
</script>

<div class="form-actions">
	<button class="action-btn secondary" onclick={withdraw} disabled={busy}>
		{busy ? '…' : 'Withdraw'}
	</button>
</div>
