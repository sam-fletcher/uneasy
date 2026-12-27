<!-- Demand/LeverageForm.svelte
  The control_leverage winner's form: how many of the target preparer's non-destroyed
  assets are leveraged onto the target plan's roll. A plan with no roll of the preparer's
  own gets the "dud" note instead of a picker.

  All of the target preparer's intact assets are shown; an already-leveraged one can't be
  picked, because it gives no die (book p.19; the server refuses it). The decision is made
  once (book p.67; RULINGS, Make Demands), so once it is stored the picker gives way to a note.

  ZERO IS A REAL SUBMISSION, not an empty form: "none of them do, possibly guaranteeing its
  failure" is one of the two outcomes the rules single out as the most dramatic. So the
  finalize button always renders and is never disabled at zero — including when the
  preparer has no intact assets at all, where finalizing is the only way to stop holding
  the roll open.
-->
<script lang="ts">
	import { afterFailedMove, isRefusal } from '#lib/plans/stepError.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { demandLeverage, type Plan, type Player, type Asset } from '#lib/api/index.js';
	import { PLAN_SHORT, DEMAND_FORM_LABELS } from '../shared';
	import CardPicker from '../CardPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { OverlayScene } from './overlayScene';

	let {
		plan,
		players,
		assets,
		scene,
		selectedLeverageIDs = $bindable([]),
		onPlansChanged,
	}: {
		plan: Plan;
		players: Player[];
		assets: Asset[];
		scene: OverlayScene;
		/** The picks, held by the overlay: the form shows only while this plan's roll is open, so
		 *  a roll that blinks out of context (a socket reconnect) must not take them with it. */
		selectedLeverageIDs?: number[];
		/** Reads the plans and assets again, after a move refused for what was sent (a 400). */
		onPlansChanged: () => void;
	} = $props();

	let leverageBusy = $state(false);
	let leverageError = $state('');

	const targetAssets = $derived(assets.filter((a) => a.owner_id === plan.preparer_id && !a.is_destroyed));
	// A pick that has since been leveraged or destroyed drops out of the count and the send.
	const picked = $derived(selectedLeverageIDs.filter((id) => targetAssets.some((a) => a.id === id && !a.is_leveraged)));

	// What a refused send named. The reread can grey one of those cards and so drop it from the
	// picks, which turns the button into another decision, perhaps the final "none", under the
	// same finger. So the button then waits for a choice to be touched, while there is one.
	let refusedPicks = $state<number[] | null>(null);
	const pickDropped = $derived(
		targetAssets.some((a) => !a.is_leveraged) && (refusedPicks?.some((id) => !picked.includes(id)) ?? false),
	);

	async function submitLeverage() {
		if (leverageBusy) return;
		leverageBusy = true;
		leverageError = '';
		const sent = [...picked];
		try {
			await demandLeverage(plan.id, sent);
			selectedLeverageIDs = [];
		} catch (e) {
			leverageError = e instanceof Error ? e.message : 'Could not leverage assets.';
			if (isRefusal(e)) refusedPicks = sent;
			await afterFailedMove(e, onPlansChanged);
		} finally {
			leverageBusy = false;
		}
	}
</script>

<div class="demand-form">
	<p class="choices-header">{DEMAND_FORM_LABELS.control_leverage}</p>
	{#if !scene.targetRolls}
		<!-- D7: nothing of the preparer's to leverage into. The rules expect
		     the four options to land unevenly, so name the dud instead of
		     offering a picker the server would refuse. -->
		<p class="choices-note">
			{PLAN_SHORT[plan.plan_type]} resolves without a roll of
			<PlayerName {players} id={plan.preparer_id} />'s own, so there is nothing here to leverage. This option drew a
			dud.
		</p>
	{:else if scene.leverageFinalized}
		<p class="choices-note">
			<PlayerName {players} id={scene.winners.control_leverage ?? null} reader possessive start /> leverage decision is in
			— the roll is no longer held for <PlayerName {players} id={scene.winners.control_leverage ?? null} reader />.
		</p>
		{#if leverageError}<ErrorText message={leverageError} variant="panel" />{/if}
	{:else}
		<p class="choices-note">
			Commit as much or as little of <PlayerName {players} id={plan.preparer_id} />'s assets as you like. Leveraging
			none is a real move: it can guarantee the roll fails.
		</p>
		{#if leverageError}<ErrorText message={leverageError} variant="panel" />{/if}
		<CardPicker
			label="Pick any number of assets"
			items={targetAssets}
			{players}
			emptyMessage="No leverageable assets on the target preparer."
			ownerLabel={(a) => (a.is_leveraged ? 'already leveraged' : undefined)}
			unavailable={(a) => a.is_leveraged}
			multi
			selectedMulti={picked}
			onSelectMulti={(ids) => {
				leverageError = '';
				refusedPicks = null;
				selectedLeverageIDs = ids;
			}}
		/>
		<div class="step-actions stacking">
			<button class="action-btn primary" onclick={submitLeverage} disabled={leverageBusy || pickDropped}>
				{#if leverageBusy}
					…
				{:else if picked.length === 0}
					Leverage none — let the roll fail
				{:else}
					Leverage {picked.length} asset{picked.length === 1 ? '' : 's'}
				{/if}
			</button>
		</div>
		<EndsNote
			text="Submitting settles your leverage: you can't change it afterwards. Any other hold on the roll, and everyone readying, are separate."
		/>
	{/if}
</div>
