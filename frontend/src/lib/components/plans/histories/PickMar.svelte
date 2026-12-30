<!-- Histories/PickMar.svelte
  Mar: every player (the preparer included) picks one option from the make list, during
  the scene, and submits via marChoice. Mounted for a player who has not yet submitted.
-->
<script lang="ts">
	import { marChoice, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { destructionWarning } from '#lib/assets/assetRisk.js';
	import CardPicker from '../CardPicker.svelte';
	import FormField from '../FormField.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import type { PlanContext } from '../types';
	import { OPTIONS, BREAK_HINT, type ChronicleScene } from './shared';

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

	const canBreak = $derived(scene.canBreak);

	let marSelected = $state<string>('');
	let marAssetID = $state<number | null>(null);
	let marMargID = $state<number | null>(null);
	let marBusy = $state(false);

	// Another player's tear can use up the last marginalia while Break is selected.
	$effect(() => {
		if (canBreak) return;
		if (marSelected === 'break_artifact') {
			marSelected = '';
			marAssetID = null;
			marMargID = null;
		}
	});
	const marNeedsAsset = $derived(marSelected === 'break_artifact' || marSelected === 'invoke_another');
	const marNeedsMarg = $derived(marSelected === 'break_artifact');
	const marReady = $derived(
		!!marSelected && (!marNeedsAsset || marAssetID != null) && (!marNeedsMarg || marMargID != null),
	);
	// Destruction warning for the selected mar break target.
	const marBreakWarn = $derived(destructionWarning(scene.invokedArtifacts.find((a) => a.id === marAssetID)));

	async function submitMarChoice(p: Plan) {
		if (marBusy || !marReady) return;
		marBusy = true;
		error = '';
		try {
			await marChoice(
				p.id,
				marSelected,
				marNeedsAsset && marAssetID != null ? marAssetID : undefined,
				marNeedsMarg && marMargID != null ? marMargID : undefined,
			);
			marSelected = '';
			marAssetID = null;
			marMargID = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not submit mar choice.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			marBusy = false;
		}
	}
</script>

<div class="plan-form">
	<FormField label="Your choice">
		<div class="chip-row">
			{#each OPTIONS as opt (opt.key)}
				<Chip
					selected={marSelected === opt.key}
					aria-disabled={opt.key === 'break_artifact' && !canBreak}
					title={opt.key === 'break_artifact' && !canBreak ? BREAK_HINT : undefined}
					onclick={() => {
						if (opt.key === 'break_artifact' && !canBreak) return;
						marSelected = marSelected === opt.key ? '' : opt.key;
						marAssetID = null;
						marMargID = null;
					}}
				>
					{opt.label}
				</Chip>
			{/each}
		</div>
	</FormField>
	{#if !canBreak}<p class="choices-note">{BREAK_HINT}</p>{/if}
	{#if marSelected === 'break_artifact'}
		<CardPicker
			label="Invoked artifact to break (tear a marginalia)"
			items={scene.breakableInvoked}
			{players}
			emptyMessage="No intact marginalia on invoked artifacts."
			showOwner
			marginaliaMode
			selectedMarginaliaID={marMargID}
			onSelectMarginalia={(mID, parent) => {
				marMargID = mID;
				marAssetID = parent?.id ?? null;
			}}
		/>
		{#if marBreakWarn}<Notice>{marBreakWarn}</Notice>{/if}
	{:else if marSelected === 'invoke_another'}
		<CardPicker
			label="Artifact to invoke"
			items={scene.uninvokedArtifacts}
			{players}
			emptyMessage="No eligible artifacts."
			showOwner
			selected={marAssetID}
			onSelect={(id) => (marAssetID = id)}
		/>
	{/if}
	<button class="action-btn primary" onclick={() => submitMarChoice(plan)} disabled={marBusy || !marReady}>
		{marBusy ? '…' : 'Submit choice'}
	</button>
	<EndsNote
		show={scene.marRequired > 0 && scene.marEntries.length === scene.marRequired - 1}
		text="This is the last choice needed. The scene stays open for the table to play out; the plan ends when it is wrapped."
	/>
</div>
