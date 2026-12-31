<!-- MakeWar/SurrenderClaims.svelte
  Per-claim asset pickers for surrendered opponents' remaining assets.
  Only renders when the current player holds at least one open claim.
-->
<script lang="ts">
	import EndsNote from '../shared/EndsNote.svelte';
	import '../planPanel.css';
	import { takeSurrenderAsset, type Asset, type Player, type WarStateResponse } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { afterFailedMove } from '#lib/plans/stepError.js';

	type Claim = WarStateResponse['open_claims'][number];

	let {
		claims,
		planID,
		players,
		assets,
		onChanged,
		rereadWar,
		setError,
	}: {
		claims: Claim[];
		planID: number;
		players: Player[];
		assets: Asset[];
		onChanged: () => Promise<void> | void;
		/** Reads the war and the assets again, after a move refused for what was sent (a 400). */
		rereadWar: () => void;
		setError: (msg: string) => void;
	} = $props();

	let claimAssetByClaim = $state<Record<number, number | null>>({});
	let claimBusy = $state(false);

	function targetAssetsFor(surrenderedID: number): Asset[] {
		return assets.filter((a) => a.owner_id === surrenderedID && !a.is_destroyed);
	}

	// The pick, while it is still theirs to lose: an asset another claimant took, or one destroyed
	// since, is not offered and so is not picked.
	function pickedFor(claimID: number, surrenderedID: number): number | null {
		const id = claimAssetByClaim[claimID] ?? null;
		return targetAssetsFor(surrenderedID).some((a) => a.id === id) ? id : null;
	}

	async function submitClaim(claimID: number, surrenderedID: number) {
		if (claimBusy) return;
		const assetID = pickedFor(claimID, surrenderedID);
		if (assetID == null) return;
		claimBusy = true;
		setError('');
		try {
			await takeSurrenderAsset(planID, surrenderedID, assetID);
			claimAssetByClaim = { ...claimAssetByClaim, [claimID]: null };
			await onChanged();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Could not take the asset.');
			await afterFailedMove(e, rereadWar);
		} finally {
			claimBusy = false;
		}
	}
</script>

<div class="choices-section">
	<p class="choices-header">Spoils of war</p>
	{#each claims as c (c.id)}
		{const claimable = $derived(targetAssetsFor(c.surrendered_id))}
		{const picked = $derived(pickedFor(c.id, c.surrendered_id))}
		<div class="plan-form">
			{#snippet pickLabel()}<PlayerName {players} id={c.surrendered_id} /> surrendered. Pick one of their assets to take{/snippet}
			<CardPicker
				label={pickLabel}
				items={claimable}
				{players}
				emptyMessage="No assets left to take."
				selected={picked}
				onSelect={(id) => (claimAssetByClaim = { ...claimAssetByClaim, [c.id]: id })}
			/>
			<button
				class="action-btn primary"
				onclick={() => submitClaim(c.id, c.surrendered_id)}
				disabled={claimBusy || picked == null}
			>
				{claimBusy ? '…' : 'Take'}
			</button>
			<EndsNote text="Play goes on once every battle cost is paid and every surrender's spoils are taken." />
		</div>
	{/each}
</div>
