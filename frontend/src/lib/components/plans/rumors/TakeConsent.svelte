<!-- Rumors/TakeConsent.svelte
  A take-asset request is open: everything holds until the victim (the asset owner)
  agrees or disagrees. The victim decides; everyone else reads who is being waited on.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { respondTakeConsent, type Plan } from '#lib/api/index.js';
	import type { TakeConsentRequest } from '#lib/plans/resolutionData/spread_rumors.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import { assetName, planActors } from '../shared';
	import type { PlanContext } from '../types';
	import { countIn, type RumorScene } from './shared';
	import { ConsentErrorLine } from './consentError';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import type { RumorPicks } from './picks.svelte';

	let {
		ctx,
		plan,
		scene,
		pendingConsent,
		picks,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: RumorScene;
		pendingConsent: TakeConsentRequest;
		picks: RumorPicks;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// Who ends up holding the assets. On a mar the asker keeps them (the target-asset owner
	// riposting). On a make they are the preparer's gain, so a Make Demands keep_assets winner
	// receives them and a perform_steps stand-in who asked only asks on that player's behalf
	// (mirrors the server's AssetRecipientForPlan in srCommitTakeConsent). Sources, in the
	// rulings file: a stand-in replaces the preparer one-to-one, and keep_assets gives
	// its winner what the preparer would gain (Make Demands); a stand-in makes the choices while
	// the outcome stays the preparer's (design principle 9). Read off the stored request, as
	// the server does, not off the live roll.
	const recipientID = $derived(
		pendingConsent.result === 'mar' ? pendingConsent.requested_by : planActors(plan, ctx.plans).recipientID,
	);
	const isConsentVictim = $derived(currentPlayerID === pendingConsent.victim_id);

	// The panel's error line outlives this screen, so a new request clears an old refusal.
	const errorLine = new ConsentErrorLine();
	$effect(() => {
		if (isConsentVictim && errorLine.shows(pendingConsent)) error = '';
	});

	async function onRespondConsent(p: Plan, agree: boolean) {
		if (picks.busy) return;
		picks.busy = true;
		errorLine.tapped();
		error = '';
		try {
			await respondTakeConsent(p.id, agree, pendingConsent.asset_ids);
			onPlansChanged();
		} catch (e) {
			errorLine.refused(e);
			error = e instanceof Error ? e.message : 'Could not respond.';
			// The request may have lapsed or been replaced: show what stands now.
			await afterFailedMove(e, onPlansChanged);
		} finally {
			picks.busy = false;
		}
	}
</script>

{#if isConsentVictim}
	{const takeCount = $derived(pendingConsent.asset_ids.length)}
	{const breakCount = $derived(countIn(pendingConsent.choices, 'break_target'))}
	{const leverageCount = $derived(countIn(pendingConsent.choices, 'leverage_target'))}
	{const aboutID = $derived(scene.mar ? (scene.mcAsset?.id ?? null) : plan.target_asset_id)}
	{const aboutName = $derived(
		scene.mar
			? (scene.mcAsset?.name ?? null)
			: plan.target_asset_id != null
				? assetName(assets, plan.target_asset_id)
				: null,
	)}

	<!-- Secondary effects hit the rumor's subject (the target asset on a make,
	     the preparer's main character on a mar) but need no
	     consent — kept out of the callout as a plain FYI line. -->
	{#if (breakCount > 0 || leverageCount > 0) && aboutName}
		<p class="choices-note">
			No consent on these — {scene.mar ? 'their counter-rumor' : 'this rumor'}
			also hits <AssetName name={aboutName} id={aboutID} />:
		</p>
		<ul class="effect-fyi">
			{#if breakCount > 0}<li>
					Tears a marginalia{#if breakCount > 1}{' '}(×{breakCount}){/if}
				</li>{/if}
			{#if leverageCount > 0}<li>
					Leverages it{#if leverageCount > 1}{' '}(×{leverageCount}){/if}
				</li>{/if}
		</ul>
	{/if}

	<!-- The callout: the one thing the victim actually decides. -->
	<div class="consent-group">
		{#snippet consentHeader()}<p class="choices-header">Consent needed</p>{/snippet}
		<!-- On a make the owner's yes sends the asset to the keeper; on a mar the asker keeps it. -->
		{#if pendingConsent.result === 'make'}
			<DemandHandBeside {plan} plans={ctx.plans} {players} gain="spread_rumors/step/take_consent">
				{@render consentHeader()}
			</DemandHandBeside>
		{:else}
			{@render consentHeader()}
		{/if}
		<p class="choices-note">
			{#if recipientID === pendingConsent.requested_by}
				<PlayerName {players} id={recipientID} /> wants to take
			{:else}
				<PlayerName {players} id={pendingConsent.requested_by} /> asks to take
			{/if}
			{takeCount === 1 ? 'this asset' : `these ${takeCount} assets`} from <PlayerName
				{players}
				id={pendingConsent.victim_id}
				reader
			/>{#if recipientID !== pendingConsent.requested_by}, for{' '}<PlayerName
					{players}
					id={recipientID}
					reader
				/>{/if}:
		</p>
		<ul class="consent-assets">
			{#each pendingConsent.asset_ids as aid (aid)}
				<li><AssetName {assets} id={aid} /></li>
			{/each}
		</ul>
		<div class="form-actions">
			<button class="action-btn primary" onclick={() => onRespondConsent(plan, true)} disabled={picks.busy}>
				{picks.busy ? '…' : 'Agree'}
			</button>
			<button class="action-btn secondary" onclick={() => onRespondConsent(plan, false)} disabled={picks.busy}>
				Disagree
			</button>
		</div>
		<EndsNote
			show={countIn(pendingConsent.choices, 'break_target') === 0 &&
				countIn(pendingConsent.choices, 'hide_source') === 0}
		>
			If you agree, that is the last step: Spread Rumors resolves. If you disagree, <PlayerName
				{players}
				id={pendingConsent.requested_by}
			/> picks again.
		</EndsNote>
	</div>
{:else}
	<p class="ft-prompt muted">
		Asking <PlayerName {players} id={pendingConsent.victim_id} /> to give up
		{#if pendingConsent.asset_ids.length === 1}<AssetName
				{assets}
				id={pendingConsent.asset_ids[0]}
			/>{:else}{pendingConsent.asset_ids.length} assets{/if}.
	</p>
{/if}

<style>
	/* The take-asset consent, shown to the victim: a group in the open step, not a
	   box. Its heading says what is asked; the group only needs space around it. */
	.consent-group {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.consent-assets {
		margin: 0;
		padding-left: var(--space-4);
		font-size: var(--text-small);
	}

	/* Secondary (no-consent) effects listed above the consent. A rule, not a result. */
	.effect-fyi {
		margin: 0;
		padding-left: var(--space-4);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		line-height: 1.4;
	}
</style>
