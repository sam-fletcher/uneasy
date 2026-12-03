<!-- Duel/PrepForm.svelte
  Prep: pick a challenger, choose arms vs wits, describe the location.
-->
<script lang="ts">
	import '$lib/components/shared/actionButton.css';
	import { onDestroy } from 'svelte';
	import { preparePlan } from '$lib/api';
	import DifficultyList from '../DifficultyList.svelte';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { targetPlayerRank, viewAtStop } from '$lib/plans/difficulty';
	import FormField from '../FormField.svelte';
	import DuelTermsFields from './DuelTermsFields.svelte';
	import { playersExcept } from '../shared';
	import type { PlanContext } from '../types';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);
	// The viewer is not the preparer (a copy of the preparer's form, drawn AS them: PlanPanel's
	// copyOfID, so `ctx.currentPlayerID` is the preparer). Decided from the real viewer, so it
	// stays: only the preparer owns the form's state and emits the live draft; everyone else
	// reads the broadcast draft, and its picks are drawn grey (`theirs`). It does not make the
	// controls inert (copyGuard does, on the whole preparation step) or change a word on the screen.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as {
		target_player_id?: number | null;
		duel_type?: 'arms' | 'wits';
		notes?: string;
	} | null);

	let prepTargetPlayerID = $state<number | null>(null);
	let prepDuelType = $state<'arms' | 'wits'>('arms');
	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');

	// `currentPlayerID` is the preparer on every screen, a copy included (PlanPanel).
	const otherPlayers = $derived(playersExcept(players, currentPlayerID));
	// One row per player the preparer can challenge, each with the difficulty it would be:
	// the challenged player's esteem from the hard end (the piece opens on the chosen one).
	const targetRows = $derived(otherPlayers.map(p => {
		const source = targetPlayerRank('propose_duel', p.id, ctx.rankings);
		return { id: p.id, view: source && viewAtStop(source) };
	}));

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (prepTargetPlayerID == null) { prepError = 'Pick a challenger.'; return; }
		if (!prepNotes.trim()) { prepError = 'Describe the location of the duel.'; return; }
		prepBusy = true; prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'propose_duel',
				target_player_id: prepTargetPlayerID,
				duel_type: prepDuelType,
				preparation_notes: prepNotes.trim(),
			});
			prepTargetPlayerID = null;
			prepDuelType = 'arms';
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
		} finally { prepBusy = false; }
	}

	$effect(() => {
		if (!readOnly) return;
		prepTargetPlayerID = prepDraft?.target_player_id ?? null;
		prepDuelType = prepDraft?.duel_type ?? 'arms';
		prepNotes = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void prepTargetPlayerID; void prepDuelType; void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({
				target_player_id: prepTargetPlayerID,
				duel_type: prepDuelType,
				notes: prepNotes,
			});
		}, 150);
	});
	onDestroy(() => { if (emitTimer) clearTimeout(emitTimer); });
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
		<FormField label="Challenger">
			<DifficultyList
				items={targetRows}
				{players}
				selected={prepTargetPlayerID}
				onSelect={(id) => (prepTargetPlayerID = prepTargetPlayerID === id ? null : id)}
				theirs={readOnly}
			>
				{#snippet title(id)}<PlayerName {players} {id} label fixed />{/snippet}
			</DifficultyList>
		</FormField>
		<DuelTermsFields bind:duelType={prepDuelType} bind:place={prepNotes} theirs={readOnly} />
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep}
				disabled={prepBusy || prepTargetPlayerID == null || !prepNotes.trim()}>
				{prepBusy ? '…' : 'Prepare Propose Duel'}
			</button>
		</div>
	</div>
</fieldset>
