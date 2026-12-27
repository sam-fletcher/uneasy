<!-- Courtiers/FairTrade.svelte
  Before any roll: the fair trade. The target may name one of the preparer's peers to
  receive in exchange for the targeted peer (the offer); the preparer then accepts (the
  peers swap with no roll) or declines (it goes on to the dice). Shown until the trade is
  settled or the roll opens.

  The choosers (the target for the offer, the preparer for the answer) work live forms.
  Everyone else sees that chooser's own screen, as a copy (round 16: the panel is drawn as
  the first player the game waits on, ctx.currentPlayerID), so there is nothing here that is
  only for a watcher.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { fairTrade, type Plan } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import MainCharacterNote from '../shared/MainCharacterNote.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';
	import type { PlanContext } from '../types';
	import type { CourtiersScene } from './shared';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: CourtiersScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const onRollCreated = $derived(ctx.onRollCreated);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let ftOfferedAssetID = $state<number | null>(null);
	let ftOfferBusy = $state(false);
	let ftDecideBusy = $state(false);
	// The peer picked for the offer, so the line under its button can say whose main character it is.
	const offeredPeer = $derived(ftOfferedAssetID == null ? null : assets.find((a) => a.id === ftOfferedAssetID));

	// A refused answer (the offer changed, a peer moved) makes the table page load again
	// (#lib/api/tableBehind), so it shows the table as it now is.
	async function onFTOffer(p: Plan) {
		if (!ftOfferedAssetID || ftOfferBusy) return;
		ftOfferBusy = true;
		error = '';
		try {
			await fairTrade(p.id, { action: 'offer', offered_asset_id: ftOfferedAssetID });
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not make fair trade offer.';
		} finally {
			ftOfferBusy = false;
		}
	}

	async function onFTAccept(p: Plan) {
		if (ftDecideBusy) return;
		ftDecideBusy = true;
		error = '';
		try {
			await fairTrade(p.id, { action: 'accept', offered_asset_id: scene.ftAssetID ?? undefined });
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not accept fair trade.';
		} finally {
			ftDecideBusy = false;
		}
	}

	async function onFTDecline(p: Plan) {
		if (ftDecideBusy) return;
		ftDecideBusy = true;
		error = '';
		try {
			const res = await fairTrade(p.id, { action: 'decline', offered_asset_id: scene.ftAssetID ?? undefined });
			if (res.roll) onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not decline fair trade.';
		} finally {
			ftDecideBusy = false;
		}
	}
</script>

<!-- What accepting the fair trade does. "The peers swap" only while the preparer is who receives the
     targeted peer: a keep-assets winner takes that side in their place, and the offered peer still
     goes to the target. Ends with the connective, so both sentences that use it read on. -->
{#snippet acceptClause()}{#if scene.peerGoesTo === plan.preparer_id}the peers swap and{:else}<AssetName
			{assets}
			id={plan.target_asset_id}
		/> goes to <PlayerName {players} id={scene.peerGoesTo} /> and <AssetName {assets} id={scene.ftAssetID} /> goes to <PlayerName
			{players}
			id={plan.target_player_id}
		/>, and{/if}{/snippet}

{#if scene.ftAssetID == null}
	<!-- No offer yet -->
	{#if scene.isTarget}
		<div class="ft-section">
			<p class="ft-prompt">
				<PlayerName {players} id={plan.preparer_id} /> wants
				<AssetName {assets} id={plan.target_asset_id} />. You may name one of their peers to receive in exchange — a
				fair trade.
			</p>
			<CardPicker
				label="Peer to receive in trade"
				items={scene.preparerIntactPeers}
				{players}
				emptyMessage="The preparer has no peers to trade."
				selected={ftOfferedAssetID}
				onSelect={(id) => (ftOfferedAssetID = id)}
			/>
			<button class="action-btn primary" onclick={() => onFTOffer(plan)} disabled={!ftOfferedAssetID || ftOfferBusy}>
				{ftOfferBusy ? '…' : 'Propose trade'}
			</button>
			<MainCharacterNote asset={offeredPeer} {players} />
		</div>
	{:else if scene.isPreparer && scene.preparerIntactPeers.length === 0}
		<!-- The target can't name one of the preparer's peers if there are
		     none; let the preparer proceed straight to the roll. -->
		<p class="ft-prompt">
			{#if readsAsYou(ctx, plan.preparer_id)}You have{:else}<PlayerName {players} id={plan.preparer_id} /> has{/if} no peers
			for <PlayerName {players} id={plan.target_player_id} /> to request in trade.
		</p>
		<button class="action-btn primary" onclick={() => onFTDecline(plan)} disabled={ftDecideBusy}>
			{ftDecideBusy ? '…' : 'Proceed to dice roll'}
		</button>
	{/if}
{:else}
	<!-- Offer has been made. Preparer decides. -->
	{#if scene.isPreparer}
		<div class="ft-section">
			<p class="ft-prompt">
				<PlayerName {players} id={plan.target_player_id} /> will hand over
				<AssetName {assets} id={plan.target_asset_id} /> if you give them
				<AssetName {assets} id={scene.ftAssetID} />.
			</p>
			<div class="form-actions">
				<DemandHandBeside {plan} plans={ctx.plans} {players} gain="exchange_courtiers/step/fair_trade_accept">
					<button class="action-btn primary" onclick={() => onFTAccept(plan)} disabled={ftDecideBusy}>
						{ftDecideBusy ? '…' : 'Accept — exchange without rolling'}
					</button>
				</DemandHandBeside>
				<button class="action-btn secondary" onclick={() => onFTDecline(plan)} disabled={ftDecideBusy}>
					{ftDecideBusy ? '…' : 'Decline — proceed to dice roll'}
				</button>
			</div>
			<EndsNote>
				Accepting ends the plan with no roll: {@render acceptClause()} Exchange Courtiers resolves. Declining goes on to the
				dice.
			</EndsNote>
		</div>
	{/if}
{/if}
