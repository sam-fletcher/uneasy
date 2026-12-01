<!-- Courtiers/FairTrade.svelte
  Before any roll: the fair trade. The target may name one of the preparer's peers to
  receive in exchange for the targeted peer (the offer); the preparer then accepts (the
  peers swap with no roll) or declines (it goes on to the dice). Shown until the trade is
  settled or the roll opens.

  The choosers (the target for the offer, the preparer for the answer) work live forms;
  everyone else is shown what is being chosen among, greyed out and inert, or told what
  each answer leads to.
-->
<script lang="ts">
	import AssetName from '$lib/components/shared/AssetName.svelte';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { fairTrade, type Plan } from '$lib/api';
	import CardPicker from '../CardPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { CourtiersScene } from './shared';

	let { ctx, plan, scene, error = $bindable('') }: {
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

	async function onFTOffer(p: Plan) {
		if (!ftOfferedAssetID || ftOfferBusy) return;
		ftOfferBusy = true; error = '';
		try {
			await fairTrade(p.id, { action: 'offer', offered_asset_id: ftOfferedAssetID });
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not make fair trade offer.';
		} finally { ftOfferBusy = false; }
	}

	async function onFTAccept(p: Plan) {
		if (ftDecideBusy) return;
		ftDecideBusy = true; error = '';
		try {
			await fairTrade(p.id, { action: 'accept' });
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not accept fair trade.';
		} finally { ftDecideBusy = false; }
	}

	async function onFTDecline(p: Plan) {
		if (ftDecideBusy) return;
		ftDecideBusy = true; error = '';
		try {
			const res = await fairTrade(p.id, { action: 'decline' });
			if (res.roll) onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not decline fair trade.';
		} finally { ftDecideBusy = false; }
	}
</script>

<!-- What accepting the fair trade does. "The peers swap" only while the preparer is who receives the
     targeted peer: a keep-assets winner takes that side in their place, and the offered peer still
     goes to the target. Ends with the connective, so both sentences that use it read on. -->
{#snippet acceptClause()}{#if scene.peerGoesTo === plan.preparer_id}the peers swap and{:else}<AssetName {assets} id={plan.target_asset_id} /> goes to <PlayerName {players} id={scene.peerGoesTo} /> and <AssetName {assets} id={scene.ftAssetID} /> goes to <PlayerName {players} id={plan.target_player_id} />, and{/if}{/snippet}

<!-- What the target is choosing among, shown to the players waiting on them: the
     preparer's peers, greyed out and inert. Built from the public retinue; the
     target's own pick is local state nobody else is sent. -->
{#snippet tradeMirror()}
	<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
		<CardPicker
			label="Peer to receive in trade"
			items={scene.preparerIntactPeers}
			{players}
			emptyMessage="The preparer has no peers to trade."
			selected={null}
			readOnly
		/>
	</fieldset>
{/snippet}

<!-- What the preparer's answer does, for the players waiting on it. The answer is two
     buttons, not a pick, so a watcher is not given a greyed copy of them (a button only
     its actor can press is left out, not shown dead): they are told what each leads to. -->
{#snippet answersNote()}
	<p class="ft-prompt muted">
		If <PlayerName {players} id={plan.preparer_id} /> accepts, {@render acceptClause()} Exchange Courtiers
		resolves with no roll. If <PlayerName {players} id={plan.preparer_id} /> declines, it goes on to the dice.
	</p>
{/snippet}

{#if scene.ftAssetID == null}
	<!-- No offer yet -->
	{#if scene.isTarget}
		<div class="ft-section">
			<p class="ft-prompt">
				<PlayerName {players} id={plan.preparer_id} /> wants
				<AssetName {assets} id={plan.target_asset_id} />. You may name
				one of their peers to receive in exchange — a fair trade.
			</p>
			<CardPicker
				label="Peer to receive in trade"
				items={scene.preparerIntactPeers}
				{players}
				emptyMessage="The preparer has no peers to trade."
				selected={ftOfferedAssetID}
				onSelect={(id) => (ftOfferedAssetID = id)}
			/>
			<button class="action-btn primary" onclick={() => onFTOffer(plan)}
				disabled={!ftOfferedAssetID || ftOfferBusy}>
				{ftOfferBusy ? '…' : 'Propose trade'}
			</button>
		</div>
	{:else if scene.isPreparer}
		{#if scene.preparerIntactPeers.length === 0}
			<!-- The target can't name one of the preparer's peers if there are
			     none; let the preparer proceed straight to the roll. -->
			<p class="ft-prompt">
				You have no peers for <PlayerName {players} id={plan.target_player_id} /> to
				request in trade.
			</p>
			<button class="action-btn primary" onclick={() => onFTDecline(plan)} disabled={ftDecideBusy}>
				{ftDecideBusy ? '…' : 'Proceed to dice roll'}
			</button>
		{:else}
			{@render tradeMirror()}
		{/if}
	{:else}
		{#if scene.preparerIntactPeers.length === 0}
			<p class="ft-prompt muted">
				<PlayerName {players} id={plan.preparer_id} /> has no peers to trade for
				<AssetName {assets} id={plan.target_asset_id} />, so the plan goes on to the dice roll.
			</p>
		{:else}
			{@render tradeMirror()}
		{/if}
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
			<div class="ft-actions">
				<button class="action-btn primary" onclick={() => onFTAccept(plan)} disabled={ftDecideBusy}>
					{ftDecideBusy ? '…' : 'Accept — exchange without rolling'}
				</button>
				<button class="action-btn secondary" onclick={() => onFTDecline(plan)} disabled={ftDecideBusy}>
					{ftDecideBusy ? '…' : 'Decline — proceed to dice roll'}
				</button>
			</div>
			<EndsNote>Accepting ends the plan with no roll: {@render acceptClause()} Exchange Courtiers resolves. Declining goes on to the dice.</EndsNote>
		</div>
	{:else if scene.isTarget}
		<p class="ft-prompt">
			You asked for <AssetName {assets} id={scene.ftAssetID} /> in exchange.
		</p>
		{@render answersNote()}
	{:else}
		<p class="ft-prompt muted">
			<PlayerName {players} id={plan.target_player_id} /> asked for <AssetName {assets} id={scene.ftAssetID} />
			in exchange.
		</p>
		{@render answersNote()}
	{/if}
{/if}
