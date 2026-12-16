<!-- Demand/DraftPicker.svelte
  Make: the draft. The demander and the target plan's preparer alternate picking one of
  the four options, the higher power rank first. The player whose turn it is picks from
  option cards; everyone else sees that same screen as a copy (the panel is drawn as the
  player the game waits on, so there is no board of its own for a watcher). All four cards
  stay in place: a taken one is greyed, disabled, and says who holds it. Once all four
  are taken, who holds which.
-->
<script lang="ts">
	import { isRefusal } from '#lib/plans/stepError.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import SlotText from '#lib/components/shared/SlotText.svelte';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import { draftChoice, type Plan } from '#lib/api/index.js';
	import { DEMAND_OPTIONS, pickAfterTap, type DemandOption } from '../shared';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import { optionParts, type DemandScene } from './shared';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DemandScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let tappedOption = $state<DemandOption | null>(null);
	let draftBusy = $state(false);
	// A tapped option someone else has since taken is no longer a pick.
	const pickedOption = $derived(
		scene.draftCards.some((c) => c.option === tappedOption && c.takenBy == null) ? tappedOption : null,
	);

	// A refusal's reason stays through the reread it starts, until the next tap or until the
	// viewer's own turn comes round again. The real viewer's turn, not the screen's: once the
	// turn has passed, this screen is drawn as a copy of the next picker's.
	const myTurn = $derived(scene.nextPickerID != null && scene.nextPickerID === (ctx.viewerID ?? currentPlayerID));
	let wasMyTurn: boolean | null = null;
	$effect(() => {
		if (myTurn && wasMyTurn === false) error = '';
		wasMyTurn = myTurn;
	});

	async function submitDraftPick() {
		if (pickedOption == null || draftBusy) return;
		draftBusy = true;
		error = '';
		try {
			await draftChoice(plan.id, pickedOption);
			tappedOption = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not record draft pick.';
			// A refusal can mean this page missed a pick, so read the draft again.
			if (isRefusal(e)) onPlansChanged();
		} finally {
			draftBusy = false;
		}
	}
</script>

<div class="choices-section">
	<p class="choices-header">The draft</p>
	<p class="choices-note">{scene.draftChoices.length} of 4 picked.</p>
	<!-- No line per pick: finished steps sit above the open step's heading, never under it
	     (owner ruling, 2026-11-30). The four cards stay in place: a taken one is greyed and says
	     who holds it, so the count above is a quick read beside them, not the only word on what is taken. -->

	{#if !scene.draftComplete}
		{#if scene.amNextPicker}
			{#if scene.allRemainingInert}
				<p class="choices-note">None of what's left does anything against this plan — pick whichever.</p>
			{/if}
			<div class="option-list">
				{#each scene.draftCards as v (v.option)}
					{@const opt = v.option}
					{@const parts = optionParts(opt)}
					{@const line = scene.optionLine(opt)}
					{#snippet effect()}<SlotText text={line} {players} ids={scene.slotIDs} />{/snippet}
					{#if v.takenBy != null}
						<!-- Taken: someone else's pick, greyed (theirs) and not tappable. "you" is the
						     screen's own player, so a watcher's copy reads as the picker's screen does. -->
						{#snippet takenBy()}Taken by {#if v.takenBy === currentPlayerID}you{:else}<PlayerName
									{players}
									id={v.takenBy}
									label
								/>{/if}{/snippet}
						<OptionCard
							title={parts.title}
							description={line ? effect : undefined}
							reason={takenBy}
							selected
							theirs
							disabled
						/>
					{:else}
						<OptionCard
							title={parts.title}
							description={line ? effect : undefined}
							selected={pickedOption === opt}
							aria-disabled={v.disabled}
							onclick={() => {
								error = '';
								tappedOption = pickAfterTap(pickedOption, v);
							}}
						/>
					{/if}
				{/each}
			</div>
			<button class="action-btn primary" onclick={submitDraftPick} disabled={draftBusy || pickedOption == null}>
				{draftBusy ? '…' : 'Pick option'}
			</button>
			<EndsNote
				show={scene.draftChoices.length === 3}
				text="This is the last pick: the draft ends and Make Demands resolves when you submit."
			/>
		{/if}
	{:else}
		<p class="choices-note">
			Draft complete. The cross-cutting effects (leverage, retarget, perform-steps, keep-assets) now apply to the target
			plan.
		</p>
		<ul class="resolved-so-far-list">
			{#each DEMAND_OPTIONS as opt (opt)}
				<li>
					{opt.replace(/_/g, ' ')}:
					<PlayerName {players} id={scene.winners[opt] ?? null} />
				</li>
			{/each}
		</ul>
	{/if}
</div>
