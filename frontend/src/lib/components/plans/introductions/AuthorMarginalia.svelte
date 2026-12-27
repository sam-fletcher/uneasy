<!-- Introductions/AuthorMarginalia.svelte
  Mar: the marginalia this player owes for one peer — the broken_arrival author and the
  other_retinue recipient (the note goes to the new owner). Mounted once per peer owed, each
  with its own words, so what is written for one newcomer is never sent for another. The
  newcomer is a creation, so the shared AssetCreationForm draws them with their name fixed
  (as the arrival does, plans/introductions/Arrival.svelte).
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { introductionsMarginalia, type DraftPeer, type Plan } from '#lib/api/index.js';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';
	import type { PlanContext } from '../types';
	import type { IntroductionsScene } from './shared';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';

	let {
		ctx,
		plan,
		scene,
		draft,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: IntroductionsScene;
		/** The newcomer this form describes. */
		draft: DraftPeer;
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
		() => `${plan.id}:author:${draft.id}`,
	);
	let authorBusy = $state(false);
	const o = $derived(scene.outcomeFor(draft.id));
	async function submitAuthor() {
		if (authorBusy || !authorText.value.trim()) return;
		authorBusy = true;
		error = '';
		try {
			const sent = authorText.sending();
			await introductionsMarginalia(plan.id, draft.id, authorText.value.trim());
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not write marginalia.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			authorBusy = false;
		}
	}
</script>

<div class="plan-form">
	<p class="ft-prompt">
		{#if o?.outcome === 'other_retinue'}
			<AssetName name={draft.name} /> is joining <PlayerName {players} id={ctx.currentPlayerID} reader possessive /> retinue.
			Write the marginalia that defines them.
		{:else}
			<AssetName name={draft.name} /> arrives, but isn't who <PlayerName {players} id={plan.preparer_id} />
			thought they were. Write the marginalia that says who they really are.
		{/if}
	</p>
	<AssetCreationForm
		{gameID}
		assetType="peer"
		name={draft.name}
		bind:marginalia={authorText.value}
		fixedName={draft.name}
		disabled={authorBusy}
	/>
	<div class="form-actions">
		<button class="action-btn primary" onclick={submitAuthor} disabled={authorBusy || !authorText.value.trim()}>
			{authorBusy ? '…' : 'Write marginalia'}
		</button>
	</div>
	<EndsNote show={authorEndsPlan}>
		{#if readsAsYou(ctx, ctx.currentPlayerID)}You are{:else}<PlayerName {players} id={ctx.currentPlayerID} /> is{/if} the
		last one the plan is waiting on: Make Introductions resolves when you submit.
	</EndsNote>
</div>
