<!-- Courtiers/PrepForm.svelte
  Prep: the target player, the target peer (one of theirs) and the preparation note.
  The Buffet sits outside the fieldset; its toggle and tabs only read, so they stay live in a
  watcher's copy (copyGuard leaves a disclosure alone).
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '$lib/api';
	import CardPicker from '../CardPicker.svelte';
	import DifficultyList from '../DifficultyList.svelte';
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { targetPlayerRank, viewAtStop } from '$lib/plans/difficulty';
	import FormField from '../FormField.svelte';
	import Buffet from '../shared/Buffet.svelte';
	import { playersExcept } from '../shared';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import MainCharacterNote from '../shared/MainCharacterNote.svelte';
	import { EC_BUFFET_TABS } from './shared';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const assets = $derived(ctx.assets);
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
		target_asset_id?: number | null;
		notes?: string;
	} | null);

	let ecTargetPlayerID = $state<number | null>(null);
	let ecTargetAssetID = $state<number | null>(null);
	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');
	// The target peer picked, so the line under the button can say whose main character it is.
	const targetPeer = $derived(ecTargetAssetID == null ? null : assets.find(a => a.id === ecTargetAssetID));
	// The chips are the ones the preparer chooses from. `currentPlayerID` is the preparer on
	// every screen, a watcher's copy included (PlanPanel draws it AS them), so there is
	// nothing to pick between.
	const otherPlayers = $derived(playersExcept(players, currentPlayerID));
	// One row per player the preparer can aim at, each with the difficulty it would be:
	// the target's power from the hard end (the piece opens on the chosen one).
	const targetRows = $derived(otherPlayers.map(p => {
		const source = targetPlayerRank('exchange_courtiers', p.id, ctx.rankings);
		return { id: p.id, view: source && viewAtStop(source) };
	}));
	const ecTargetPlayerAssets = $derived(
		ecTargetPlayerID != null
			? assets.filter(a => a.owner_id === ecTargetPlayerID && a.asset_type === 'peer' && !a.is_destroyed)
			: []
	);

	// Pre-select the first other player so peer cards appear without an extra
	// tap. Switching player clears any peer selection (single target overall).
	// Skip in read-only — the draft sync below is authoritative for viewers.
	$effect(() => {
		if (readOnly) return;
		if (ecTargetPlayerID == null && otherPlayers.length > 0) {
			ecTargetPlayerID = otherPlayers[0].id;
		}
	});

	function selectTargetPlayer(pid: number) {
		if (ecTargetPlayerID === pid) return;
		ecTargetPlayerID = pid;
		ecTargetAssetID = null;
	}

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (!prepNotes.trim()) { prepError = 'Preparation notes are required.'; return; }
		prepBusy = true;
		prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'exchange_courtiers',
				target_player_id: ecTargetPlayerID,
				target_asset_id: ecTargetAssetID,
				preparation_notes: prepNotes.trim(),
			});
			ecTargetPlayerID = null;
			ecTargetAssetID = null;
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
		} finally {
			prepBusy = false;
		}
	}

	$effect(() => {
		if (!readOnly) return;
		ecTargetPlayerID = prepDraft?.target_player_id ?? null;
		ecTargetAssetID = prepDraft?.target_asset_id ?? null;
		prepNotes = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void ecTargetPlayerID; void ecTargetAssetID; void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({
				target_player_id: ecTargetPlayerID,
				target_asset_id: ecTargetAssetID,
				notes: prepNotes,
			});
		}, 150);
	});
	onDestroy(() => { if (emitTimer) clearTimeout(emitTimer); });
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}

		<FormField label="Target player">
			<DifficultyList
				items={targetRows}
				{players}
				selected={ecTargetPlayerID}
				onSelect={selectTargetPlayer}
				theirs={readOnly}
			>
				{#snippet title(id)}<PlayerName {players} {id} label fixed />{/snippet}
			</DifficultyList>
		</FormField>

		{#if ecTargetPlayerID != null}
			<CardPicker
				label="Target peer"
				items={ecTargetPlayerAssets}
				{players}
				emptyMessage="This player has no peers to exchange."
				selected={ecTargetAssetID}
				onSelect={(id) => (ecTargetAssetID = id)}
				theirs={readOnly}
			/>
		{/if}

		<label class="form-label">
			Preparation
			<textarea rows={2} bind:value={prepNotes} class="form-textarea" maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="How are you planning to take them into your retinue?" required></textarea>
		</label>

		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep}
				disabled={prepBusy || !ecTargetPlayerID || !ecTargetAssetID || !prepNotes.trim()}>
				{prepBusy ? '…' : 'Prepare Exchange Courtiers'}
			</button>
			<MainCharacterNote asset={targetPeer} {currentPlayerID} {players} />
		</div>
	</div>
</fieldset>
<!-- Outside the fieldset; a disclosure still opens in a copy (copyGuard). -->
<Buffet tabs={EC_BUFFET_TABS} />
