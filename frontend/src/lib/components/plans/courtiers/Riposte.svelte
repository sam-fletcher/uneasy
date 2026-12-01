<!-- Courtiers/Riposte.svelte
  Mar, "riposte": the target takes the requested peer, and the preparer (or a Make Demands
  winner standing in) may break one of its marginalia first or surrender it intact. A peer
  that could not survive a break can only be surrendered. Everyone else is told what the
  riposte is over, and shown the notes that could be torn, greyed out and inert.
-->
<script lang="ts">
	import AssetName from '$lib/components/shared/AssetName.svelte';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { ecRiposteBreak, type Plan } from '$lib/api';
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

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let riposteMargID = $state<number | null>(null);
	let riposteBusy = $state(false);
	// marginaliaID null = skip the break and surrender the peer intact.
	async function submitRiposte(p: Plan, marginaliaID: number | null) {
		if (riposteBusy) return;
		riposteBusy = true; error = '';
		try {
			await ecRiposteBreak(p.id, marginaliaID);
			riposteMargID = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not break peer.';
		} finally { riposteBusy = false; }
	}
</script>

{#if scene.amChoiceActor}
	<div class="messy-break-section">
		<p class="ft-prompt">
			{#if scene.isPreparer}
				Riposte: <PlayerName {players} id={plan.target_player_id} /> takes
				your <AssetName name={scene.requestedPeerName} />.{#if scene.canBreakFirst}{' '}You may break it first, or surrender it intact.{/if}
			{:else}
				Riposte: <PlayerName {players} id={plan.target_player_id} /> takes
				<PlayerName {players} id={plan.preparer_id} />'s <AssetName name={scene.requestedPeerName} />.{#if scene.canBreakFirst}{' '}As the
				Make Demands winner you decide whether to break it first or surrender it intact.{:else}{' '}As the
				Make Demands winner you surrender it.{/if}
			{/if}
		</p>
		{#if scene.canBreakFirst}
			<CardPicker
				label="Marginalium to break"
				items={scene.requestedPeerMarginalia}
				{players}
				emptyMessage="This peer has no marginalia to break."
				marginaliaMode
				selectedMarginaliaID={riposteMargID}
				onSelectMarginalia={(mID) => (riposteMargID = mID)}
			/>
		{:else}
			<!-- Not a picker with nothing in it: tearing the last note would destroy
			     the peer, and a destroyed peer can't be surrendered. -->
			<p class="choices-note muted">
				<AssetName name={scene.requestedPeerName} /> {scene.requestedPeerNotes === 0
					? 'has no marginalia to tear'
					: 'has one marginalia left, and tearing it would destroy the peer'},
				so it can only be surrendered intact.
			</p>
		{/if}
		<div class="ft-actions">
			{#if scene.canBreakFirst}
				<button class="action-btn primary" onclick={() => submitRiposte(plan, riposteMargID)}
					disabled={!riposteMargID || riposteBusy}>
					{riposteBusy ? '…' : 'Break, then surrender'}
				</button>
			{/if}
			<button class="action-btn {scene.canBreakFirst ? 'secondary' : 'primary'}" onclick={() => submitRiposte(plan, null)}
				disabled={riposteBusy}>
				{riposteBusy ? '…' : 'Surrender intact'}
			</button>
		</div>
		<EndsNote text="Either choice is the last step: Exchange Courtiers resolves when you submit." />
	</div>
{:else}
	<p class="ft-prompt muted">
		The riposte is over <AssetName name={scene.requestedPeerName} />.
	</p>
	<!-- The notes they could tear first, greyed out and inert. Nothing to mirror
	     when the peer could not survive a break: the line is all there is. -->
	{#if scene.canBreakFirst}
		<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
			<CardPicker
				label="Marginalium to break"
				items={scene.requestedPeerMarginalia}
				{players}
				emptyMessage="This peer has no marginalia to break."
				marginaliaMode
				selectedMarginaliaID={null}
				readOnly
			/>
		</fieldset>
	{/if}
{/if}
