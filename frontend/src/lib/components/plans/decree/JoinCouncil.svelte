<!-- Decree/JoinCouncil.svelte
  Join / decline — available once the debate is open and while the council forms, to a
  player who still owes the decision. Exactly one asset may be leveraged to take a seat;
  more can be leveraged once the roll is open, so the picker is capped at one.
-->
<script lang="ts">
	import { joinCouncil, declineCouncil, type Plan } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let selectedAssetIDs = $state<number[]>([]);
	let joinBusy = $state(false);
	// A different plan starts with nothing picked.
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			selectedAssetIDs = [];
		}
	});

	async function submitJoin(p: Plan) {
		if (joinBusy || selectedAssetIDs.length !== 1) return;
		joinBusy = true;
		error = '';
		try {
			await joinCouncil(p.id, selectedAssetIDs);
			selectedAssetIDs = [];
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not join council.';
		} finally {
			joinBusy = false;
		}
	}

	async function submitDecline(p: Plan) {
		if (joinBusy) return;
		joinBusy = true;
		error = '';
		try {
			await declineCouncil(p.id);
			selectedAssetIDs = [];
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not decline.';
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
	<CardPicker
		label="Your un-leveraged assets"
		items={scene.myUnleveragedAssets}
		{players}
		emptyMessage="You have no un-leveraged assets to offer — you can only decline."
		multi
		max={1}
		selectedMulti={selectedAssetIDs}
		onSelectMulti={(ids) => (selectedAssetIDs = ids)}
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
