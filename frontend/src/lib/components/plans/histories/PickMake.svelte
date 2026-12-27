<!-- Histories/PickMake.svelte
  Make (the preparer): the options are submitted ONE AT A TIME via makeStep (result-many
  in all), each with optional narration folded into its log entry, leaving breathing room
  for chat narration between picks. An in-panel counter shows how many remain; completion
  is gated server-side (make_budget / make_choices_done). break_artifact / invoke_another
  carry their target in the same submit (no separate sub-flow).

  The choice actor picks; everyone else sees the same controls greyed out and inert,
  rather than a bare waiting line. Mounted while a choice remains.
-->
<script lang="ts">
	import { makeStep, type Plan } from '#lib/api/index.js';
	import { destructionWarning } from '#lib/assetRisk.js';
	import CardPicker from '../CardPicker.svelte';
	import FormField from '../FormField.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import type { PlanContext } from '../types';
	import { OPTIONS, BREAK_HINT, type ChronicleScene } from './shared';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';
	import { afterFailedMove, isRefusal } from '#lib/plans/stepError.js';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: ChronicleScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const amChoiceActor = $derived(scene.amChoiceActor);
	const canBreak = $derived(scene.canBreak);

	let makeOption = $state<string>('');
	const narration = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:make`,
	);
	let makeAssetID = $state<number | null>(null);
	let makeMargID = $state<number | null>(null);
	let makeBusy = $state(false);

	// Another player's tear can use up the last marginalia while Break is selected.
	$effect(() => {
		if (canBreak) return;
		if (makeOption === 'break_artifact') {
			makeOption = '';
			makeAssetID = null;
			makeMargID = null;
		}
	});
	const makeNeedsAsset = $derived(makeOption === 'break_artifact' || makeOption === 'invoke_another');
	const makeNeedsMarg = $derived(makeOption === 'break_artifact');
	const makeReady = $derived(
		!!makeOption && (!makeNeedsAsset || makeAssetID != null) && (!makeNeedsMarg || makeMargID != null),
	);
	const makeBreakWarn = $derived(destructionWarning(scene.invokedArtifacts.find((a) => a.id === makeAssetID)));

	// How many choices had landed when this pick was first sent (make-step's `step`). Held
	// while no answer comes, so the same tap after a lost answer is that pick and not the next
	// one: the board may have refreshed by then, and the count with it. An answer from the
	// server, or a different pick, starts afresh.
	let sentStep: number | null = null;
	// The count the last answer gave. The page's own comes from a plan it may not have read
	// again yet, and a next pick sent on that older count reads to the server as the one landed.
	let answeredDone = 0;

	// A different plan starts with nothing picked and nothing counted.
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			makeOption = '';
			makeAssetID = null;
			makeMargID = null;
			sentStep = null;
			answeredDone = 0;
		}
	});

	$effect(() => {
		void [makeOption, makeAssetID, makeMargID];
		sentStep = null;
	});

	async function submitMakeStep(p: Plan) {
		if (makeBusy || !makeReady) return;
		makeBusy = true;
		error = '';
		try {
			const sent = narration.sending();
			sentStep ??= Math.max(scene.makeBudget - scene.makeRemaining, answeredDone);
			const answer = await makeStep(p.id, makeOption, {
				narration: narration.value.trim() || undefined,
				assetID: makeNeedsAsset ? (makeAssetID ?? undefined) : undefined,
				marginaliaID: makeNeedsMarg ? (makeMargID ?? undefined) : undefined,
				step: sentStep,
			});
			answeredDone = answer.choices_done;
			sentStep = null;
			makeOption = '';
			sent();
			makeAssetID = null;
			makeMargID = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not submit choice.';
			// Refused: an answer. No answer (offline) or a server failure may have landed.
			if (isRefusal(e)) sentStep = null;
			// Either way the page may be behind (a pick that landed): without reading it, every tap
			// after a refusal would send the same count and be refused the same way.
			await afterFailedMove(e, onPlansChanged);
		} finally {
			makeBusy = false;
		}
	}
</script>

<p class="choices-note">
	<strong>{scene.makeRemaining}</strong> of {scene.makeBudget}
	choice{scene.makeBudget === 1 ? '' : 's'} remaining — weave them into the scene.
</p>
<!-- The choice actor picks. A watcher's screen is a copy of theirs (copyContext.ts). -->
<fieldset class="resolve-mirror-wrap">
	<div class="plan-form">
		<FormField label="Choose an option">
			<div class="chip-row">
				{#each OPTIONS as opt (opt.key)}
					<Chip
						selected={makeOption === opt.key}
						aria-disabled={opt.key === 'break_artifact' && !canBreak}
						title={opt.key === 'break_artifact' && !canBreak ? BREAK_HINT : undefined}
						onclick={() => {
							if (opt.key === 'break_artifact' && !canBreak) return;
							makeOption = makeOption === opt.key ? '' : opt.key;
							makeAssetID = null;
							makeMargID = null;
						}}
					>
						{opt.label}
					</Chip>
				{/each}
			</div>
		</FormField>
		{#if !canBreak}<p class="choices-note">{BREAK_HINT}</p>{/if}
		{#if makeOption === 'break_artifact'}
			<CardPicker
				label="Invoked artifact to break (tear a marginalia)"
				items={scene.breakableInvoked}
				{players}
				emptyMessage="No intact marginalia on invoked artifacts."
				showOwner
				marginaliaMode
				selectedMarginaliaID={makeMargID}
				onSelectMarginalia={(mID, parent) => {
					makeMargID = mID;
					makeAssetID = parent?.id ?? null;
				}}
			/>
			{#if makeBreakWarn}<Notice>{makeBreakWarn}</Notice>{/if}
		{:else if makeOption === 'invoke_another'}
			<CardPicker
				label="Artifact to invoke"
				items={scene.uninvokedArtifacts}
				{players}
				emptyMessage="No eligible artifacts."
				showOwner
				selected={makeAssetID}
				onSelect={(id) => (makeAssetID = id)}
			/>
		{/if}
		<FormField label="Summary (optional, you can expand in the chat)">
			<textarea
				rows={2}
				bind:value={narration.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="Describe this beat of the scene (optional)"></textarea>
		</FormField>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16). -->
		<button
			class="action-btn primary"
			onclick={() => submitMakeStep(plan)}
			disabled={!amChoiceActor || makeBusy || !makeReady}
		>
			{makeBusy ? '…' : 'Submit choice'}
		</button>
		{#if amChoiceActor}
			<EndsNote
				show={scene.makeRemaining === 1}
				text="This is the last choice. The scene stays open for you to play out; the plan ends when you wrap it."
			/>
		{/if}
	</div>
</fieldset>
