<!-- Seek/MarPenalty.svelte
  Sub-step: the mar penalty — describe a flaw in some of the preparer's OWN resource
  assets. Listed last so the make-list tasks are settled before this consequence. It
  blocks completion until satisfied; progress is tracked by the server
  (mar_self_flaws_applied), so a refetch after each break is all it needs.
-->
<script lang="ts">
	import { breakResource, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import type { SentMove } from '#lib/plans/unansweredMove.svelte.js';
	import CardPicker from '../CardPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import { destructionWarning } from '#lib/assets/assetRisk.js';
	import { tearOffered } from '../shared';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { PlanContext } from '../types';
	import { forfeitStep, LAST_STEP_TEXT as lastText, type SeekScene } from './shared';
	import type { SeekDrafts } from './drafts.svelte';

	let {
		ctx,
		plan,
		scene,
		drafts,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: SeekScene;
		drafts: SeekDrafts;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const canSubflow = $derived(scene.amChoiceActor);
	// The penalty owed is the shortfall capped at the resources that could be flawed (RULINGS, Seek
	// Answers), so when it was capped the two numbers differ. The count named then is what can be
	// flawed now, which stays true as the breaks are made.
	const shortfall = $derived(scene.marPenalty?.shortfall ?? 0);
	const flawable = $derived(scene.penaltyResources.length);
	let maBusy = $state(false);
	// A pick no longer on offer is not a pick.
	const picked = $derived(tearOffered(scene.penaltyResources, drafts.maAssetID, drafts.maMargID));
	// Destruction warning for the currently-selected break target.
	const maWarn = $derived(picked ? destructionWarning(assets.find((a) => a.id === drafts.maAssetID)) : null);

	// Penalty self-flaw: like breaking a make-list resource but progress is tracked by the
	// server (mar_self_flaws_applied), so we just refetch after each break.
	async function submitPenaltyFlaw(p: Plan) {
		if (maBusy || !picked || drafts.maAssetID == null || drafts.maMargID == null) return;
		maBusy = true;
		error = '';
		let move: SentMove | undefined;
		try {
			const [assetID, margID] = [drafts.maAssetID, drafts.maMargID];
			move = drafts.owed.penalty.send(scene.done.penalty, [assetID, margID], () => {
				if (drafts.maAssetID !== assetID || drafts.maMargID !== margID) return;
				drafts.maAssetID = null;
				drafts.maMargID = null;
			});
			await breakResource(p.id, assetID, margID);
			move.taken();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not flaw the resource.';
			move?.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			maBusy = false;
		}
	}
</script>

<!-- The mar penalty (flaw your own resources) is listed last so the
     make-list tasks are settled before this consequence. -->
<div class="plan-form">
	<p class="choices-header">
		Describe a flaw in <PlayerName {players} id={plan.preparer_id} reader possessive /> own resource assets
	</p>
	<p class="choices-note">
		{#if scene.marRequired >= shortfall}
			The plan marred by {scene.marRequired}, so break {scene.marRequired} of <PlayerName
				{players}
				id={plan.preparer_id}
				reader
				possessive
			/> own resources.
		{:else if flawable > 0}
			The plan marred by {shortfall}, but only {flawable} of <PlayerName
				{players}
				id={plan.preparer_id}
				reader
				possessive
			/> resources can still be flawed.
		{:else}
			<!-- The empty picker below says none is left. -->
			The plan marred by {shortfall}.
		{/if}
	</p>
	{#snippet noResources()}None of <PlayerName {players} id={plan.preparer_id} reader possessive /> resources can be broken.{/snippet}
	<CardPicker
		label="Choose a marginalia to tear"
		items={scene.penaltyResources}
		{players}
		emptyMessage={noResources}
		marginaliaMode
		selectedMarginaliaID={picked ? drafts.maMargID : null}
		selectedAssetID={picked ? drafts.maAssetID : null}
		onSelectMarginalia={(mID, parent) => {
			drafts.maMargID = mID;
			drafts.maAssetID = parent?.id ?? null;
		}}
	/>
	{#if maWarn}<Notice>{maWarn}</Notice>{/if}
	{#if canSubflow}
		{#if scene.penaltyResources.length === 0}
			<!-- The empty picker above says whose resources are out; this says what it means for the penalty. -->
			<p class="choices-note muted">This penalty can't be applied.</p>
			<button
				class="action-btn primary"
				onclick={() => forfeitStep(drafts, plan.id, 'mar_penalty', onPlansChanged, (m) => (error = m))}
				disabled={drafts.forfeitBusy}
			>
				{drafts.forfeitBusy ? '…' : 'Skip — no valid targets'}
			</button>
			<EndsNote show={scene.totalOwed === scene.marRemaining} text={lastText} />
		{:else}
			<button class="action-btn primary" onclick={() => submitPenaltyFlaw(plan)} disabled={maBusy || !picked}>
				{#if maBusy}…{:else}Break <PlayerName {players} id={plan.preparer_id} reader possessive /> resource{/if}
			</button>
			<EndsNote show={scene.totalOwed === 1} text={lastText} />
		{/if}
	{/if}
</div>
