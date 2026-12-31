<!-- Introductions/ResolvePeer.svelte
  Mar: the actor settles the next peer's fate — one of four outcomes, each handed out to
  one peer only (rulebook p.52), so the ones already used are greyed, each with the peer it went to. Depending
  on the fate: who joins whose retinue, who writes who they really are, or (broken
  journey) the two descriptions. Mounted for the actor while any peer is unresolved.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import { introductionsMar, type Plan } from '#lib/api/index.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import SuggestionPicker from '../../SuggestionPicker.svelte';
	import PlayerChips from '../PlayerChips.svelte';
	import NewcomerMarHint from '../NewcomerMarHint.svelte';
	import FormField from '../FormField.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import { playersExcept } from '../shared';
	import type { PlanContext } from '../types';
	import { MI_MAR_OPTIONS, type IntroductionsScene } from './shared';
	import { sendingAll, useSavedPlanText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import { afterFailedMove } from '#lib/plans/stepError.js';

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

	// The peer being settled: the first without a fate.
	const d = $derived(scene.unresolvedDrafts[0]);
	const usedOutcomes = $derived(scene.usedOutcomes);

	// What is picked here is for the newcomer in front. However another comes to be there (this
	// one settled here, in another tab, or learnt by the reread after a refusal) the picks start
	// over: a pick made for one is never sent for another. (A `$derived` can be assigned, and is
	// made again when what it reads changes.)
	const peerID = $derived(d?.id);
	function blankFor<T>(_peer: string | undefined, blank: T): T {
		return blank;
	}

	// The chip the preparer tapped is only honoured while it is still free, which
	// also moves the selection off a just-used default.
	let marPicked = $derived(blankFor(peerID, 'other_retinue'));
	const marOutcome = $derived(
		usedOutcomes.has(marPicked) ? (MI_MAR_OPTIONS.find((o) => !usedOutcomes.has(o.key))?.key ?? marPicked) : marPicked,
	);
	const resolveEndsPlan = $derived(
		scene.unresolvedDrafts.length === 1 &&
			scene.outcomesAwaitingWriting === 0 &&
			marOutcome !== 'other_retinue' &&
			marOutcome !== 'broken_arrival',
	);
	// Why the last tapped, already-used chip is unavailable (aria-disabled chips
	// stay tappable so the reason shows on touch — style guide).
	let usedNotice = $derived(blankFor(peerID, ''));
	function pickOutcome(key: string) {
		if (usedOutcomes.has(key)) {
			const label = MI_MAR_OPTIONS.find((o) => o.key === key)?.label ?? key;
			usedNotice = `${label} is already taken by another peer — each new peer gets a different outcome.`;
			return;
		}
		usedNotice = '';
		marPicked = key;
	}
	let marTargetPlayer = $derived(blankFor<number | null>(peerID, null));
	// Broken journey's two texts, per peer.
	const marText = useSavedPlanText(
		() => ctx,
		() => (d ? `${plan.id}:mar:${d.id}:text` : null),
	);
	const marJourneyText = useSavedPlanText(
		() => ctx,
		() => (d ? `${plan.id}:mar:${d.id}:journey` : null),
	);
	let marBusy = $state(false);
	const marReady = $derived(
		((marOutcome === 'other_retinue' || marOutcome === 'broken_arrival') && marTargetPlayer != null) ||
			marOutcome === 'delayed' ||
			(marOutcome === 'broken_journey' && !!marText.value.trim() && !!marJourneyText.value.trim()),
	);
	async function submitMar(draftID: string) {
		if (marBusy) return;
		marBusy = true;
		error = '';
		try {
			const params: {
				draft_id: string;
				outcome: string;
				target_player_id?: number;
				text?: string;
				journey_text?: string;
			} = { draft_id: draftID, outcome: marOutcome };
			if (marOutcome === 'other_retinue' || marOutcome === 'broken_arrival') {
				params.target_player_id = marTargetPlayer ?? undefined;
			}
			if (marOutcome === 'broken_journey') {
				params.text = marText.value.trim();
				params.journey_text = marJourneyText.value.trim();
			}
			const sent = sendingAll(marText, marJourneyText);
			await introductionsMar(plan.id, params);
			// Taken: the button must not stay live if the page still shows this newcomer. If it
			// has moved on already, what is picked now is the next one's.
			if (d?.id === draftID) {
				marPicked = 'other_retinue';
				usedNotice = '';
				marTargetPlayer = null;
			}
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not resolve peer.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			marBusy = false;
		}
	}
</script>

<div class="plan-form">
	<p class="ft-prompt">
		Resolve <AssetName name={d.name} />
		({scene.unresolvedDrafts.length} remaining):
	</p>
	<div class="chip-row">
		{#each MI_MAR_OPTIONS as opt (opt.key)}
			{const used = $derived(usedOutcomes.has(opt.key))}
			{const receiver = $derived(usedOutcomes.get(opt.key))}
			<!-- Owner ruling 2026-12-03 (Make Introductions): a fate already given is greyed,
			     with its reason naming the peer who received it. Not struck through: that
			     means destroyed or cancelled in this app. -->
			{#snippet fate()}
				<Chip
					selected={marOutcome === opt.key}
					aria-disabled={used ? true : undefined}
					onclick={() => pickOutcome(opt.key)}
				>
					{used && receiver ? `${opt.label} · ${receiver}` : opt.label}
				</Chip>
			{/snippet}
			<!-- The fates that bring the newcomer to the preparer's retinue, now or (delayed) later. -->
			{#if opt.key === 'broken_arrival'}
				<DemandHandBeside {plan} plans={ctx.plans} {players} gain="make_introductions/mar/broken_arrival">
					{@render fate()}
				</DemandHandBeside>
			{:else if opt.key === 'delayed'}
				<DemandHandBeside {plan} plans={ctx.plans} {players} gain="make_introductions/mar/delayed">
					{@render fate()}
				</DemandHandBeside>
			{:else if opt.key === 'broken_journey'}
				<DemandHandBeside {plan} plans={ctx.plans} {players} gain="make_introductions/mar/broken_journey">
					{@render fate()}
				</DemandHandBeside>
			{:else}
				{@render fate()}
			{/if}
		{/each}
	</div>
	{#if usedNotice}
		<p class="form-hint" role="status">{usedNotice}</p>
	{/if}
	{#if marOutcome === 'other_retinue' || marOutcome === 'broken_arrival'}
		<FormField label={marOutcome === 'other_retinue' ? 'Joins which retinue' : 'Who writes their marginalia'}>
			<PlayerChips
				players={playersExcept(players, plan.preparer_id)}
				isActive={(p) => marTargetPlayer === p.id}
				onSelect={(p) => (marTargetPlayer = p.id)}
			/>
		</FormField>
		<NewcomerMarHint outcome={marOutcome} {players} preparerID={plan.preparer_id} />
	{:else if marOutcome === 'delayed'}
		<p class="form-hint">
			A d6 decides how many rows they spend on the road. Past row 13 and they never arrive at all.
		</p>
	{:else if marOutcome === 'broken_journey'}
		<!-- The newcomer is a creation, so the shared form draws them with their name fixed
		     (as Arrival does). The torn note isn't part of the form: it is one more field
		     under it, in the same field style. -->
		<AssetCreationForm
			{gameID}
			assetType="peer"
			name={d.name}
			bind:marginalia={marText.value}
			fixedName={d.name}
			disabled={marBusy}
		/>
		<FormField label="What the journey cost them (arrives torn)">
			<RecordField>
				<SuggestionPicker
					suggestions={[]}
					bind:value={marJourneyText.value}
					placeholder="The mark of an arduous journey…"
					maxlength={TEXT_LIMITS.MARGINALIA}
					multiline
					disabled={marBusy}
				/>
			</RecordField>
		</FormField>
	{/if}
	<button class="action-btn primary" onclick={() => submitMar(d.id)} disabled={marBusy || !marReady}>
		{marBusy ? '…' : 'Resolve peer'}
	</button>
	<EndsNote show={resolveEndsPlan} text="This is the last newcomer: Make Introductions resolves when you submit." />
</div>
