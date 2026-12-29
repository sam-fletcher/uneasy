<!-- Rumors/AfterChoices.svelte
  Resolve, once the choices are committed: what was picked and what each step did, then
  the sub-flows that remain — break_target (marginalia picker on the rumor's subject)
  and hide_source (the actor's own asset picker) — and the preparer's Complete.

  take_asset has no post-commit sub-flow: the transfer happens at consent time, so only
  break_target and hide_source remain here. Their completion is server-authoritative
  (resolution_data counters), so a refresh/remount can't re-prompt — and re-submit — a
  step that already ran.

  The committed state is drawn at full opacity for EVERY viewer, outside the greyed
  picker area; only the actor works the pickers.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { breakTarget, hideSource, forfeitSpreadRumorsStep, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import ChoicesApplied from '../ChoicesApplied.svelte';
	import CompleteButton from '../shared/CompleteButton.svelte';
	import CardPicker from '../CardPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import { destructionWarning } from '#lib/assetRisk.js';
	import { parseResolutionData, tearOffered } from '../shared';
	import { sentUnlessEdited, useUnansweredMove } from '#lib/plans/unansweredMove.svelte.js';
	import type { PlanContext } from '../types';
	import ResolvedSoFar from './ResolvedSoFar.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import {
		countIn,
		hideSourcePrefill,
		hideSourceSendText,
		LAST_STEP_TEXT as lastText,
		type RumorScene,
	} from './shared';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: RumorScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const rollOutcome = $derived(ctx.rollOutcome);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const isActor = $derived(scene.isActor);
	const srData = $derived(scene.srData);

	const existingChoices = $derived((parseResolutionData(plan).make_mar_choices ?? []).map((c) => c.option));
	const btDone = $derived(srData.break_target_done ?? 0);
	const hsDone = $derived(srData.hide_source_done ?? 0);
	const btRemaining = $derived(Math.max(0, countIn(existingChoices, 'break_target') - btDone));
	const hsRemaining = $derived(Math.max(0, countIn(existingChoices, 'hide_source') - hsDone));
	const subflowsDone = $derived(btRemaining === 0 && hsRemaining === 0);
	// Every route here auto-completes the plan the moment nothing is owed, so the
	// submit that leaves nothing owed is the one that ends Spread Rumors.
	const subflowsOwed = $derived(btRemaining + hsRemaining);

	// On a mar, break_target lands on the preparer's main character and take_asset
	// picks from the preparer's assets; on a make they operate on the plan's target
	// asset. btAssetID only feeds the pre-tear destruction warning.
	let btAssetID = $state<number | null>(null);
	let btMargID = $state<number | null>(null);
	let btBusy = $state(false);
	const preparerAssets = $derived(assets.filter((a) => a.owner_id === plan.preparer_id && !a.is_destroyed));
	// A pick no longer on offer is not a pick.
	const btPicked = $derived(tearOffered(scene.btMarginaliaAssets, btAssetID, btMargID));
	// Pre-tear warning for the currently-selected break target.
	const btWarn = $derived(btPicked ? destructionWarning(assets.find((a) => a.id === btAssetID)) : null);
	const btUnanswered = useUnansweredMove(() => btDone);

	async function submitBreakTarget(p: Plan) {
		if (btBusy || !btPicked || btMargID == null) return;
		btBusy = true;
		error = '';
		try {
			const margID = btMargID;
			btUnanswered.sent(btDone, margID, () => {
				if (btMargID !== margID) return;
				btMargID = null;
				btAssetID = null;
			});
			await breakTarget(p.id, margID);
			btUnanswered.answered();
			btMargID = null;
			btAssetID = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not break target.';
			btUnanswered.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			btBusy = false;
		}
	}

	// hide_source: actor hides their own role as source on one of their own
	// assets. Actor = preparer on make, target-asset owner on mar.
	let hsAssetID = $state<number | null>(null);
	let hsBusy = $state(false);
	// A Make Demands winner standing in for the preparer on a make picks one of the
	// PREPARER's assets, not their own (design principle 9).
	const standingIn = $derived(isActor && rollOutcome !== 'mar' && currentPlayerID !== plan.preparer_id);
	// Who can read the secret: whoever writes it, and the shelter whose asset it is on.
	const hideReaders = $derived([...new Set([scene.actorID, scene.shelterID])]);
	const hsAssetOptions = $derived(
		scene.mar ? assets.filter((a) => a.owner_id === scene.targetAssetOwnerID && !a.is_destroyed) : preparerAssets,
	);
	// The box a hide starts from: the sentence the server writes if it is left alone. The
	// rumor is the counter-rumor on a mar, the stated rumor on a make (srRumorText on the server).
	const hsPrefill = $derived(
		hideSourcePrefill(
			(scene.mar ? srData.counter_rumor_text : srData.rumor_text) ?? '',
			standingIn ? (players.find((p) => p.id === scene.shelterID)?.display_name ?? '') : null,
		),
	);
	// Null until the actor types, so the box shows the pre-fill. Local state only: a secret
	// draft is never sent to the table, the plan snapshot or a live draft.
	const hsDraft = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:hidesource`,
		() => hsPrefill,
	);
	const hsText = $derived(hsDraft.value);
	// An asset no longer on offer is not a pick.
	const hsPicked = $derived(hsAssetOptions.some((a) => a.id === hsAssetID) ? hsAssetID : null);
	const hsUnanswered = useUnansweredMove(() => hsDone);
	async function submitHideSource(p: Plan) {
		if (hsBusy || hsPicked == null || hsText.trim() === '') return;
		hsBusy = true;
		error = '';
		try {
			const sent = hsDraft.sending();
			const assetID = hsPicked;
			const text = hideSourceSendText(hsText, hsPrefill);
			const drop = sentUnlessEdited(hsDraft);
			const step = hsUnanswered.sent(
				hsDone,
				[assetID, text],
				() => {
					// Edited words keep the asset picked for them.
					if (drop() && hsAssetID === assetID) hsAssetID = null;
				},
				{ draft: hsDraft },
			);
			const { done } = await hideSource(p.id, assetID, text, step);
			hsUnanswered.answered(done);
			hsAssetID = null;
			// The next hide starts from the full sentence again.
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not hide source.';
			hsUnanswered.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			hsBusy = false;
		}
	}

	// Discharge a depletable step that has remaining picks but no live target —
	// break_target with no intact marginalia, or hide_source with no own asset.
	// The server re-checks no target exists, so this only resolves a genuine
	// dead-end. Without it the plan wedges (completion is now server-gated).
	let forfeitBusy = $state(false);
	async function forfeitStep(p: Plan, step: 'break_target' | 'hide_source') {
		if (forfeitBusy) return;
		forfeitBusy = true;
		error = '';
		try {
			await forfeitSpreadRumorsStep(p.id, step);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not skip step.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			forfeitBusy = false;
		}
	}
</script>

{#snippet hideLabel()}Hide on one of <PlayerName {players} id={scene.shelterID} reader possessive /> assets{/snippet}

<div class="complete-section">
	<!-- Committed state (Tier-1, ADR-006): the picked options and what each
	     step actually did, at full opacity for EVERY viewer, outside the
	     greyed picker area. -->
	<ChoicesApplied choices={existingChoices} options={scene.options} {players} assets={ctx.assets} />
	<ResolvedSoFar {ctx} {plan} {scene} />

	<fieldset class="resolve-mirror-wrap">
		{#if btRemaining > 0}
			<div class="plan-form">
				<p class="choices-header">
					{#if scene.mar}Break <AssetName name={scene.mcName} id={scene.mcAsset?.id} />{:else}Break the target asset{/if}
				</p>
				<p class="choices-note">{btRemaining} remaining.</p>
				<CardPicker
					label="Marginalium to tear"
					items={scene.btMarginaliaAssets}
					{players}
					emptyMessage="Nothing left to break."
					marginaliaMode
					selectedMarginaliaID={btPicked ? btMargID : null}
					selectedAssetID={btPicked ? btAssetID : null}
					onSelectMarginalia={(mID, parent) => {
						btMargID = mID;
						btAssetID = parent?.id ?? null;
					}}
				/>
				{#if btWarn}<Notice>{btWarn}</Notice>{/if}
				{#if isActor}
					{#if scene.btMarginaliaAssets.length === 0}
						<p class="choices-note muted">Nothing left to break — this pick has no valid target.</p>
						<button class="action-btn primary" onclick={() => forfeitStep(plan, 'break_target')} disabled={forfeitBusy}>
							{forfeitBusy ? '…' : 'Skip — no valid targets'}
						</button>
						<EndsNote show={subflowsOwed === btRemaining} text={lastText} />
					{:else}
						<button class="action-btn primary" onclick={() => submitBreakTarget(plan)} disabled={btBusy || !btPicked}>
							{btBusy ? '…' : 'Tear marginalia'}
						</button>
						<EndsNote show={subflowsOwed === 1} text={lastText} />
					{/if}
				{/if}
			</div>
		{/if}

		{#if hsRemaining > 0}
			<div class="plan-form">
				<p class="choices-header">Hide the source</p>
				<p class="choices-note">{hsRemaining} remaining.</p>
				<!-- A fact, one sentence for every seat: the picker below is the instruction. -->
				<p class="choices-note muted">
					One of <PlayerName {players} id={scene.shelterID} reader possessive /> assets will hide the Secret that <PlayerName
						{players}
						id={scene.shelterID}
						reader
					/> spread the rumor.
					{#if !isActor}
						<PlayerName {players} id={scene.shelterID} reader possessive start /> character stays unnamed at court, but the
						table sees it.
					{/if}
				</p>
				<CardPicker
					label={hideLabel}
					items={hsAssetOptions}
					{players}
					selected={hsPicked}
					onSelect={(id) => (hsAssetID = id)}
				/>
				{#if isActor}
					{#if hsAssetOptions.length === 0}
						<p class="choices-note muted">
							None of <PlayerName {players} id={scene.shelterID} reader possessive /> assets can hide the source — this pick
							has no valid target.
						</p>
						<button class="action-btn primary" onclick={() => forfeitStep(plan, 'hide_source')} disabled={forfeitBusy}>
							{forfeitBusy ? '…' : 'Skip — no valid targets'}
						</button>
						<EndsNote show={subflowsOwed === hsRemaining} text={lastText} />
					{:else}
						<!-- A watcher's copy (ctx.copy) draws this box empty and disabled: the secret's
						     words are the actor's, and a copy never shows a draft. -->
						<label class="form-label">
							What the Secret says
							<textarea
								rows={3}
								class="form-textarea"
								maxlength={TEXT_LIMITS.NARRATIVE}
								value={ctx.copy ? '' : hsText}
								oninput={(e) => (hsDraft.value = e.currentTarget.value)}
								disabled={ctx.copy}></textarea>
						</label>
						<!-- Owner ruling, 2026-12-06: the box carries the retinue's who-can-read line, because
						     splitting the source only works if players know each piece is found by taking or
						     breaking its asset. A watcher's copy is left out, from when a copy would have read "you" here. -->
						{#if !ctx.copy}
							<p class="choices-note muted">
								Only {#each hideReaders as readerID, i (readerID)}{i > 0 ? ' and ' : ''}<PlayerName
										{players}
										id={readerID}
										reader
									/>{/each} can read it. Whoever takes or breaks this asset learns it.
							</p>
						{/if}
						<!-- Owner ruling, 2026-12-06, from the book's clarification page (p.69): a player who
						     hides the source several times may split it between assets. -->
						{#if hsRemaining >= 2 && !ctx.copy}
							<p class="choices-note muted">
								You can split the source between <PlayerName {players} id={scene.shelterID} reader possessive /> assets, a
								piece under each.
							</p>
						{/if}
						<button
							class="action-btn primary"
							onclick={() => submitHideSource(plan)}
							disabled={hsBusy || hsPicked == null || hsText.trim() === ''}
						>
							{hsBusy ? '…' : 'Hide source'}
						</button>
						<EndsNote show={subflowsOwed === 1} text={lastText} />
					{/if}
				{/if}
			</div>
		{/if}
	</fieldset>

	<!-- Completion is always the preparer's, even on a mar where the
	     target-asset owner drove the sub-flows. -->
	{#if subflowsDone}
		{#if scene.isPreparer}
			<p class="complete-note">Post any follow-scene narration in the chat, then complete.</p>
			<CompleteButton {ctx} {plan} bind:error />
		{/if}
	{/if}
</div>
