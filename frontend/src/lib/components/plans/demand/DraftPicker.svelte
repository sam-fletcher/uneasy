<!-- Demand/DraftPicker.svelte
  Make: the draft. The demander and the target plan's preparer alternate picking one of
  the four options, the higher power rank first. The player whose turn it is picks from
  option cards; everyone else sees the four cards greyed out and inert, in the third
  person. Once all four are taken, who holds which.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import SlotText from '$lib/components/shared/SlotText.svelte';
	import OptionCard from '$lib/components/shared/OptionCard.svelte';
	import { draftChoice, type Plan } from '$lib/api';
	import { DEMAND_OPTIONS, pickAfterTap, type DemandOption } from '../shared';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import { optionParts, type DemandScene } from './shared';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: DemandScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let pickedOption = $state<DemandOption | null>(null);
	let draftBusy = $state(false);

	async function submitDraftPick() {
		if (pickedOption == null || draftBusy) return;
		draftBusy = true; error = '';
		try {
			await draftChoice(plan.id, pickedOption);
			pickedOption = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not record draft pick.';
		} finally { draftBusy = false; }
	}
</script>

<div class="choices-section">
	<p class="choices-header">The draft</p>
	<p class="choices-note">{scene.draftChoices.length} of 4 picked.</p>
	<!-- No line per pick: finished steps sit above the open step's heading, never under it
	     (owner ruling, 2026-11-30), and the cards below already say what is taken. -->

	{#if !scene.draftComplete}
		{#if scene.amNextPicker}
			{#if scene.allRemainingInert}
				<p class="choices-note">None of what's left does anything against this plan — pick whichever.</p>
			{/if}
			<div class="option-list">
				{#each scene.optionViews as v (v.option)}
					{@const opt = v.option}
					{@const parts = optionParts(opt)}
					{@const line = scene.optionLine(opt)}
					{#snippet effect()}<SlotText text={line} {players} ids={scene.slotIDs} />{/snippet}
					<OptionCard
						title={parts.title}
						description={line ? effect : undefined}
						selected={pickedOption === opt}
						aria-disabled={v.disabled}
						onclick={() => { pickedOption = pickAfterTap(pickedOption, v); }}
					/>
				{/each}
			</div>
			<button class="action-btn primary" onclick={submitDraftPick}
				disabled={draftBusy || pickedOption == null}>
				{draftBusy ? '…' : 'Pick option'}
			</button>
			<EndsNote show={scene.draftChoices.length === 3}
				text="This is the last pick: the draft ends and Make Demands resolves when you submit." />
		{:else}
			<!-- Everyone else sees the board the next player picks from: the four cards,
			     greyed out and inert, in the third person. The options still on offer carry
			     the same per-target lines as the picker's; a taken one says who holds it.
			     Built from the draft's picks (in resolution_data) and the target plan, both
			     public; the next picker's own tap is local state nobody else is sent. -->
			<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
				{#if scene.allRemainingInert}
					<p class="choices-note">None of what's left does anything against this plan.</p>
				{/if}
				<div class="option-list">
					{#each DEMAND_OPTIONS as opt (opt)}
						{@const parts = optionParts(opt)}
						{@const holder = scene.winners[opt]}
						{#snippet takenBy()}Taken by <PlayerName {players} id={holder} />{/snippet}
						{@const line = scene.optionLine(opt)}
						{#snippet effect()}<SlotText text={line} {players} ids={scene.slotIDs} />{/snippet}
						{#if holder != null}
							<OptionCard title={parts.title} description={takenBy}
								selected theirs={holder !== currentPlayerID} disabled />
						{:else}
							<OptionCard title={parts.title} disabled description={line ? effect : undefined} />
						{/if}
					{/each}
				</div>
				<!-- The picker's button, drawn greyed out and inert (round 16: the actor's
				     buttons are drawn, never dropped). -->
				<button class="action-btn primary" disabled>Pick option</button>
			</fieldset>
		{/if}
	{:else}
		<p class="choices-note">
			Draft complete. The cross-cutting effects (leverage,
			retarget, perform-steps, keep-assets) now apply to the target plan.
		</p>
		<ul class="resolved-so-far-list">
			{#each DEMAND_OPTIONS as opt}
				<li>
					{opt.replace(/_/g, ' ')}:
					<PlayerName {players} id={scene.winners[opt] ?? null} />
				</li>
			{/each}
		</ul>
	{/if}
</div>
