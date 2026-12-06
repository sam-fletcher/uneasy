<!-- Demand/DemandBanner.svelte
  What the demand does to this plan: plain rules, so no box and no colour. Who makes the
  preparer's choices, who receives what the plan would give them, and what each of the
  other two options drew (or that it had no effect on this plan).
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import LogMark from '../../LogMark.svelte';
	import type { Plan, Player } from '#lib/api/index.js';
	import { TARGET_SLOT } from '#lib/plans/buffets.js';
	import { PLAN_SHORT } from '../shared';
	import type { OverlayScene } from './overlayScene';

	let {
		plan,
		players,
		scene,
	}: {
		plan: Plan;
		players: Player[];
		scene: OverlayScene;
	} = $props();

	// Only mounted with a demand in hand.
	const demand = $derived(scene.demand!);
	const winners = $derived(scene.winners);
	const actors = $derived(scene.actors);
</script>

<!-- A target-plan name in a sentence from buffets.ts: the preparer's name is a PlayerName,
     the rest of the text is plain. -->
{#snippet namedPreparer(text: string)}
	{#each text.split(TARGET_SLOT) as part, i (i)}{#if i > 0}<PlayerName
				{players}
				id={plan.preparer_id}
			/>{/if}{part}{/each}
{/snippet}

<!-- What the demand does to this plan: plain rules, so no box and no colour. -->
<div class="demand-summary">
	<p class="choices-header demand-banner-header">
		<span class="demand-mark" aria-hidden="true"><LogMark family="demand" /></span>
		<span>Demand from <PlayerName {players} id={demand.preparer_id} /></span>
	</p>
	<ul class="demand-winners">
		{#if actors.deciderID !== plan.preparer_id}
			<li>
				{#if scene.amDecider}You{:else}<PlayerName {players} id={actors.deciderID} />{/if}
				will {@render namedPreparer(scene.stepsWording.lead)}.
				{#if scene.stepsWording.notes}{@render namedPreparer(scene.stepsWording.notes)}{/if}
			</li>
		{/if}
		{#if scene.keepAssetsLive && actors.recipientID !== plan.preparer_id}
			<li>
				Any assets this plan would have given
				<PlayerName {players} id={plan.preparer_id} />
				go to <PlayerName {players} id={actors.recipientID} /> instead.
			</li>
		{/if}
		{#if winners.control_leverage != null && winners.control_leverage !== plan.preparer_id}
			<li>
				{#if scene.targetRolls}
					<PlayerName {players} id={winners.control_leverage} />
					controls leverage of <PlayerName {players} id={plan.preparer_id} />'s assets on this plan's roll.
				{:else}
					<PlayerName {players} id={winners.control_leverage} />
					drew leverage control, but {PLAN_SHORT[plan.plan_type]} has no roll of its own — that option had no effect here.
				{/if}
			</li>
		{/if}
		{#if winners.keep_or_change_target != null && winners.keep_or_change_target !== plan.preparer_id}
			<li>
				{#if !scene.retargetable}
					<PlayerName {players} id={winners.keep_or_change_target} />
					drew the choice to keep or change a plan's target, but
					{PLAN_SHORT[plan.plan_type]} isn't aimed at anything a demand could redirect — that option had no effect here.
				{:else}
					<PlayerName {players} id={winners.keep_or_change_target} />
					decides whether this plan keeps or changes its target{scene.retargetHoldsRoll &&
					!scene.retargetFinalized &&
					!scene.rollClosed
						? ', and the roll waits until they say'
						: scene.retargetHoldsPlan && !scene.retargetFinalized && !scene.aimClosed
							? ', and the plan waits until they say'
							: ''}.
				{/if}
			</li>
		{/if}
	</ul>
</div>

<style>
	.demand-summary {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	/* The sub-heading names the demand, with the demand's own mark (the log's) in front. */
	.demand-banner-header {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
	}
	.demand-mark {
		display: flex;
		align-items: center;
		flex: none;
		height: 1lh;
		color: var(--color-text-secondary);
	}
	.demand-mark :global(svg) {
		display: block;
		width: 16px;
		height: 16px;
	}
	/* What the demand does is a statement of the rules, so it is plain secondary text. */
	.demand-winners {
		margin: 0;
		padding-left: var(--space-5);
		font-size: var(--text-small);
		line-height: 1.4;
		color: var(--color-text-secondary);
	}
	.demand-winners li + li {
		margin-top: var(--space-2);
	}
</style>
