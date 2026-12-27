<!-- Decree/JoinCouncil.svelte
  Join / decline — available once the debate is open and while the council forms, to a
  player who still owes the decision. Exactly one asset may be leveraged to take a seat;
  more can be leveraged once the roll is open, so the picker is capped at one.
-->
<script lang="ts">
	import { joinCouncil, declineCouncil, type Plan } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';
	import { afterFailedMove } from '#lib/plans/stepError.js';

	let {
		ctx,
		plan,
		scene,
		reportFor,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** Writes the panel's error line, for the step the request was sent from. */
		reportFor: () => (text: string) => void;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let pickedIDs = $state<number[]>([]);
	// A pick whose card has gone (leveraged or destroyed since) is dropped: kept, it would hold the
	// one seat with no card to show for it, every other card shut and Join still lit.
	const selectedAssetIDs = $derived(pickedIDs.filter((id) => scene.myUnleveragedAssets.some((a) => a.id === id)));
	let joinBusy = $state(false);
	// A different plan starts with nothing picked.
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			pickedIDs = [];
		}
	});

	async function submitJoin(p: Plan) {
		if (joinBusy || selectedAssetIDs.length !== 1) return;
		joinBusy = true;
		const report = reportFor();
		report('');
		try {
			await joinCouncil(p.id, selectedAssetIDs);
			pickedIDs = [];
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not join council.');
			await afterFailedMove(e, onPlansChanged);
		} finally {
			joinBusy = false;
		}
	}

	async function submitDecline(p: Plan) {
		if (joinBusy) return;
		joinBusy = true;
		const report = reportFor();
		report('');
		try {
			await declineCouncil(p.id);
			pickedIDs = [];
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not decline.');
			await afterFailedMove(e, onPlansChanged);
		} finally {
			joinBusy = false;
		}
	}
</script>

<div class="plan-form">
	<div class="decree-title-block">
		<p class="choices-header">Join the council</p>
		<p class="ft-prompt">
			Leverage one of your assets to join the debate. It becomes a die you can use in the roll, to help or to interfere.
		</p>
	</div>
	{#snippet assetsLabel()}<PlayerName {players} id={ctx.currentPlayerID} reader possessive start /> un-leveraged assets{/snippet}
	{#snippet noAssets()}{#if readsAsYou(ctx, ctx.currentPlayerID)}You have no un-leveraged assets to offer — you can only
			decline.{:else}<PlayerName {players} id={ctx.currentPlayerID} /> has no un-leveraged assets to offer, and can only decline.{/if}{/snippet}
	<CardPicker
		label={assetsLabel}
		items={scene.myUnleveragedAssets}
		{players}
		emptyMessage={noAssets}
		multi
		max={1}
		selectedMulti={selectedAssetIDs}
		onSelectMulti={(ids) => (pickedIDs = ids)}
	/>
	<div class="form-actions">
		{#if scene.myUnleveragedAssets.length > 0}
			<button
				class="action-btn primary"
				onclick={() => submitJoin(plan)}
				disabled={joinBusy || selectedAssetIDs.length !== 1}
			>
				{joinBusy ? '…' : 'Join'}
			</button>
		{/if}
		<button class="action-btn secondary" onclick={() => submitDecline(plan)} disabled={joinBusy}>
			{joinBusy ? '…' : 'Decline'}
		</button>
	</div>
</div>
