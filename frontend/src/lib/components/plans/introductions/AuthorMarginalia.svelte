<!-- Introductions/AuthorMarginalia.svelte
  Mar: the marginalia this player owes for a peer — the broken_arrival author and the
  other_retinue recipient (the note goes to the new owner). One form per peer owed; the
  form's marginalia is shared, as there is only one open at a time in practice. The
  newcomer is a creation, so the shared AssetCreationForm draws them with their name fixed
  (as the arrival does, plans/introductions/Arrival.svelte).
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { introductionsMarginalia, type Plan } from '#lib/api/index.js';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { IntroductionsScene } from './shared';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: IntroductionsScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// The submit that takes the outcomes still owed on writing to zero is the ending one.
	const authorEndsPlan = $derived(scene.unresolvedDrafts.length === 0 && scene.outcomesAwaitingWriting === 1);

	const authorText = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:author`,
	);
	let authorBusy = $state(false);
	async function submitAuthor(draftID: string) {
		if (authorBusy || !authorText.value.trim()) return;
		authorBusy = true;
		error = '';
		try {
			const sent = authorText.sending();
			await introductionsMarginalia(plan.id, draftID, authorText.value.trim());
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not write marginalia.';
		} finally {
			authorBusy = false;
		}
	}
</script>

{#each scene.myAuthorDrafts as d (d.id)}
	{@const o = scene.outcomeFor(d.id)}
	<div class="plan-form">
		<p class="ft-prompt">
			{#if o?.outcome === 'other_retinue'}
				<AssetName name={d.name} /> is joining your retinue. Write the marginalia that defines them.
			{:else}
				<AssetName name={d.name} /> arrives, but isn't who <PlayerName {players} id={plan.preparer_id} />
				thought they were. Write the marginalia that says who they really are.
			{/if}
		</p>
		<AssetCreationForm
			{gameID}
			assetType="peer"
			name={d.name}
			bind:marginalia={authorText.value}
			fixedName={d.name}
			disabled={authorBusy}
		/>
		<div class="form-actions">
			<button
				class="action-btn primary"
				onclick={() => submitAuthor(d.id)}
				disabled={authorBusy || !authorText.value.trim()}
			>
				{authorBusy ? '…' : 'Write marginalia'}
			</button>
		</div>
		<EndsNote
			show={authorEndsPlan}
			text="You are the last one the plan is waiting on: Make Introductions resolves when you submit."
		/>
	</div>
{/each}
