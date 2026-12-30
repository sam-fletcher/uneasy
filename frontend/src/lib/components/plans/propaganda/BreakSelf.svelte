<!-- Propaganda/BreakSelf.svelte
  Mar, break_self: break one of the preparer's own assets — tear a marginalia, or (a blank
  asset, picked with the sentinel id 0) destroy it outright. The player acting works the
  live form; every other player sees the same picker greyed out and inert. With nothing
  left to break, the pick can be skipped.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import { spBreakSelf, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { destructionWarning } from '#lib/assets/assetRisk.js';
	import CardPicker from '../CardPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import { tearOffered } from '../shared';
	import { useUnansweredMove, type SentMove } from '#lib/plans/unansweredMove.svelte.js';
	import { LAST_STEP_TEXT, type PropagandaScene } from './shared';

	let {
		ctx,
		plan,
		scene,
		forfeit,
		forfeitBusy,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: PropagandaScene;
		/** Skip this pick for want of a target (AfterChoices owns the flag its two skips share). */
		forfeit: (step: 'break_self') => void;
		forfeitBusy: boolean;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const amChoiceActor = $derived(scene.amChoiceActor);

	let breakMargID = $state<number | null>(null);
	let breakAssetID = $state<number | null>(null);
	let breakBusy = $state(false);
	// A pick no longer on offer is not a pick.
	const picked = $derived(tearOffered(scene.preparerBreakable, breakAssetID, breakMargID));
	const breakWarn = $derived(picked ? destructionWarning(assets.find((a) => a.id === breakAssetID)) : null);
	const unanswered = useUnansweredMove(() => scene.breakSelfDone);
	async function submitBreakSelf(p: Plan) {
		if (breakBusy || !picked || breakMargID == null || breakAssetID == null) return;
		breakBusy = true;
		error = '';
		let move: SentMove | undefined;
		try {
			const [assetID, margID] = [breakAssetID, breakMargID];
			move = unanswered.send(scene.breakSelfDone, [assetID, margID], () => {
				if (breakAssetID !== assetID || breakMargID !== margID) return;
				breakMargID = null;
				breakAssetID = null;
			});
			await spBreakSelf(p.id, assetID, margID);
			move.taken();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not break asset.';
			move?.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			breakBusy = false;
		}
	}
</script>

{#snippet nothingToBreak()}<PlayerName {players} id={plan.preparer_id} reader possessive start /> assets have nothing left
	to break.{/snippet}

<div class="plan-form">
	<p class="choices-header">Break an asset</p>
	<p class="ft-prompt">
		{#if amChoiceActor}
			Break one of <PlayerName {players} id={plan.preparer_id} reader possessive /> own assets.
		{:else}
			<PlayerName {players} id={plan.preparer_id} /> breaks one of their own assets.
		{/if}
		{#if scene.breakSelfPicked > 1}{scene.breakSelfPicked - scene.breakSelfDone} of {scene.breakSelfPicked} remaining.{/if}
	</p>
	<CardPicker
		label="Marginalium to tear"
		items={scene.preparerBreakable}
		{players}
		emptyMessage={nothingToBreak}
		marginaliaMode
		selectedMarginaliaID={picked ? breakMargID : null}
		selectedAssetID={picked ? breakAssetID : null}
		onSelectMarginalia={(mID, parent) => {
			breakMargID = mID;
			breakAssetID = parent?.id ?? null;
		}}
	/>
	{#if breakWarn}<Notice>{breakWarn}</Notice>{/if}
	{#if scene.preparerBreakable.length === 0}
		<p class="choices-note muted">Nothing left to break — this pick has no valid target.</p>
		{#if amChoiceActor}
			<button class="action-btn primary" onclick={() => forfeit('break_self')} disabled={forfeitBusy}>
				{forfeitBusy ? '…' : 'Skip — no valid targets'}
			</button>
			<EndsNote show={scene.stepsOwed === scene.breakSelfPicked - scene.breakSelfDone} text={LAST_STEP_TEXT} />
		{/if}
	{:else if amChoiceActor}
		<button class="action-btn primary" onclick={() => submitBreakSelf(plan)} disabled={breakBusy || !picked}>
			{breakBusy ? '…' : 'Break asset'}
		</button>
		<EndsNote show={scene.stepsOwed === 1} text={LAST_STEP_TEXT} />
	{/if}
</div>
