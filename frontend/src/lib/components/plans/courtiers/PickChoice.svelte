<!-- Courtiers/PickChoice.svelte
  The make/mar choice. EC picks exactly one option (single-select), so a choice replaces
  any prior selection rather than toggling it on/off.

  The choice actor picks (the preparer on a make, the target on a mar, or the Make Demands
  winner standing in); everyone else watches a copy of it (plans/copyContext.ts), in the
  third person.
-->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { makeChoice, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import MakeMarPicker from '../MakeMarPicker.svelte';
	import type { PlanContext } from '../types';
	import type { CourtiersScene } from './shared';
	import { parseResolutionData } from '../shared';

	let {
		ctx,
		plan,
		scene,
		outcome,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: CourtiersScene;
		outcome: 'make' | 'mar';
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// The demand hand. A make moves the targeted peer to the keeper whichever option is picked, so it
	// is one hand for the step, and only while the peer has yet to move: an accepted fair trade has
	// already moved it (applyExchangeCourtiersMake skips the transfer then). On a mar only the fair
	// trade brings a peer in; a riposte or forfeit gives the target the requested peer.
	const peerYetToMove = $derived(parseResolutionData(plan).exchange_courtiers?.fair_trade_accepted !== true);
	const demand = $derived({
		plan,
		plans: ctx.plans,
		players,
		...(outcome === 'make' && peerYetToMove ? { stepGain: 'exchange_courtiers/step/make' as const } : {}),
		...(outcome === 'mar'
			? {
					optionGain: (key: string) =>
						key === 'fair_trade' ? ('exchange_courtiers/mar/fair_trade' as const) : undefined,
				}
			: {}),
	});

	let selectedChoices = $state<string[]>([]);
	let choicesBusy = $state(false);

	function selectChoice(key: string) {
		selectedChoices = [key];
	}

	async function onApplyChoices(p: Plan) {
		if (choicesBusy) return;
		choicesBusy = true;
		error = '';
		try {
			await makeChoice(p.id, outcome, selectedChoices);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not apply choices.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			choicesBusy = false;
		}
	}
</script>

<MakeMarPicker
	{outcome}
	options={scene.pickerOptions}
	selected={selectedChoices}
	busy={choicesBusy}
	single
	{demand}
	slots={{ players, ids: { preparer: plan.preparer_id, target: plan.target_player_id } }}
	disabledKeys={scene.disabledChoiceKeys}
	lockReason={scene.choiceLockReason}
	onToggle={selectChoice}
	onSubmit={() => onApplyChoices(plan)}
	endsText={selectedChoices.length > 0 && !selectedChoices.includes('messy') && !selectedChoices.includes('riposte')
		? 'No step is left after this pick, so Exchange Courtiers resolves when you apply it.'
		: null}
>
	{#snippet header()}
		{#if outcome === 'make'}
			<p class="choices-note">
				<PlayerName {players} id={plan.preparer_id} reader start /> beat the difficulty{#if scene.choiceMargin != null}{' '}by
					{scene.choiceMargin}{/if} — the targeted peer (<AssetName {assets} id={plan.target_asset_id} />) will be
				transferred to <PlayerName {players} id={scene.peerGoesTo} reader />.
			</p>
		{:else}
			<p class="choices-note">
				<PlayerName {players} id={plan.preparer_id} reader possessive start /> plan was marred{#if scene.choiceMargin != null}{' '}by
					{scene.choiceMargin}{/if}{#if scene.choiceActor}{' '}— choose how you respond.{:else}.{/if}
			</p>
		{/if}
	{/snippet}
</MakeMarPicker>
