<!-- Demand/LeverageForm.svelte
  The control_leverage winner's form: how many of the target preparer's non-destroyed
  assets are leveraged onto the target plan's roll. A plan with no roll of the preparer's
  own gets the "dud" note instead of a picker.

  The backend silently skips assets already on the roll, so we don't need to fetch the roll
  to filter — show all of the target preparer's intact assets. Unsupported (no open roll,
  plan resolved, etc.) → backend 409.

  ZERO IS A REAL SUBMISSION, not an empty form: "none of them do, possibly guaranteeing its
  failure" is one of the two outcomes the rules single out as the most dramatic. So the
  finalize button always renders and is never disabled at zero — including when the
  preparer has no intact assets at all, where finalizing is the only way to stop holding
  the roll open.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import { demandLeverage, type Plan, type Player, type Asset } from '$lib/api';
	import { PLAN_SHORT } from '../shared';
	import CardPicker from '../CardPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { OverlayScene } from './overlayScene';

	let { plan, players, assets, scene, selectedLeverageIDs = $bindable([]) }: {
		plan: Plan;
		players: Player[];
		assets: Asset[];
		scene: OverlayScene;
		/** The picks, held by the overlay: the form shows only while this plan's roll is open, so
		 *  a roll that blinks out of context (a socket reconnect) must not take them with it. */
		selectedLeverageIDs?: number[];
	} = $props();

	let leverageBusy = $state(false);
	let leverageError = $state('');

	const leverageableTargetAssets = $derived(
		assets.filter(a => a.owner_id === plan.preparer_id && !a.is_destroyed),
	);

	async function submitLeverage() {
		if (leverageBusy) return;
		leverageBusy = true; leverageError = '';
		try {
			await demandLeverage(plan.id, selectedLeverageIDs);
			selectedLeverageIDs = [];
		} catch (e) {
			leverageError = e instanceof Error ? e.message : 'Could not leverage assets.';
		} finally { leverageBusy = false; }
	}
</script>

<div class="demand-form">
	<p class="choices-header">Leverage on the roll</p>
	{#if !scene.targetRolls}
		<!-- D7: nothing of the preparer's to leverage into. The rules expect
		     the four options to land unevenly, so name the dud instead of
		     offering a picker the server would refuse. -->
		<p class="choices-note">
			{PLAN_SHORT[plan.plan_type]} resolves without a roll of
			<PlayerName {players} id={plan.preparer_id} />'s own, so there is nothing
			here to leverage. This option drew a dud.
		</p>
	{:else}
		{#if scene.leverageFinalized}
			<p class="choices-note">
				Your leverage decision is in — the roll is no longer held for you.
			</p>
		{:else}
			<p class="choices-note">
				Commit as much or as little of <PlayerName {players} id={plan.preparer_id} />'s
				assets as you like. Leveraging none is a real move: it can guarantee the roll fails.
			</p>
		{/if}
		{#if leverageError}<ErrorText message={leverageError} variant="panel" />{/if}
		<CardPicker
			label="Pick any number of assets"
			items={leverageableTargetAssets}
			{players}
			emptyMessage="No leverageable assets on the target preparer."
			ownerLabel={(a) => a.is_leveraged ? 'already leveraged' : undefined}
			multi
			selectedMulti={selectedLeverageIDs}
			onSelectMulti={(ids) => (selectedLeverageIDs = ids)}
		/>
		<div class="step-actions stacking">
			<button class="action-btn primary" onclick={submitLeverage} disabled={leverageBusy}>
				{#if leverageBusy}
					…
				{:else if selectedLeverageIDs.length === 0}
					Leverage none — let the roll fail
				{:else}
					Leverage {selectedLeverageIDs.length} asset{selectedLeverageIDs.length === 1 ? '' : 's'}
				{/if}
			</button>
		</div>
		<EndsNote show={!scene.leverageFinalized}
			text="Submitting settles your leverage. Any other hold on the roll, and everyone readying, are separate." />
	{/if}
</div>

<style>
	.demand-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
</style>
