<!-- MakeWar/PrepForm.svelte
  Declare-war prep: pick one or more enemies + notes (required).
-->
<script lang="ts">
	import '$lib/components/shared/actionButton.css';
	import { onDestroy } from 'svelte';
	import { preparePlan } from '$lib/api';
	import PlayerChips from '../PlayerChips.svelte';
	import FormField from '../FormField.svelte';
	import { playersExcept } from '../shared';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const focusPlayerID = $derived(ctx.focusPlayerID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(ctx.prepDraft as {
		enemy_ids?: number[];
		notes?: string;
	} | null);

	let enemyIDs = $state<Set<number>>(new Set());
	let prepNotes = $state('');
	let prepBusy = $state(false);
	let prepError = $state('');

	// The player whose prep form this is. The preparer's own form is the viewer's;
	// a watcher's read-only mirror is the focus player's, so the chips are the ones
	// the preparer chooses from, not the watcher's.
	const draftPreparerID = $derived(readOnly ? focusPlayerID : currentPlayerID);
	const otherPlayers = $derived(playersExcept(players, draftPreparerID));

	function toggleEnemy(id: number) {
		const next = new Set(enemyIDs);
		if (next.has(id)) next.delete(id); else next.add(id);
		enemyIDs = next;
	}

	async function submitPrep() {
		if (prepBusy) return;
		if (enemyIDs.size === 0) { prepError = 'Pick at least one enemy.'; return; }
		if (!prepNotes.trim()) { prepError = 'Preparation notes are required.'; return; }
		prepBusy = true; prepError = '';
		try {
			await preparePlan(gameID, {
				plan_type: 'make_war',
				enemy_player_ids: [...enemyIDs],
				preparation_notes: prepNotes.trim(),
			});
			enemyIDs = new Set();
			prepNotes = '';
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
		} finally { prepBusy = false; }
	}

	$effect(() => {
		if (!readOnly) return;
		enemyIDs = new Set(prepDraft?.enemy_ids ?? []);
		prepNotes = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void enemyIDs; void prepNotes;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({ enemy_ids: [...enemyIDs], notes: prepNotes });
		}, 150);
	});
	onDestroy(() => { if (emitTimer) clearTimeout(emitTimer); });
</script>

<fieldset class="plan-form-fieldset" disabled={readOnly}>
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
		<FormField label="Declare war on (one or more)">
			<PlayerChips
				players={otherPlayers}
				isActive={(p) => enemyIDs.has(p.id)}
				onSelect={(p) => toggleEnemy(p.id)}
				{readOnly}
			/>
		</FormField>
		<label class="form-label">
			Motivation
				<textarea rows={2} bind:value={prepNotes} class="form-textarea" maxlength={TEXT_LIMITS.NARRATIVE}
					placeholder="Casus belli, opening move, rally cry, et cetera" required></textarea>
		</label>
		<p class="choices-note muted">
			Once declared, all involved players reveal a die face to set the delay (average rounded up).
			Other players may join either side whenever the Public Record advances.
		</p>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep}
				disabled={readOnly || prepBusy || enemyIDs.size === 0 || !prepNotes.trim()}>
				{prepBusy ? '…' : 'Prepare Make War'}
			</button>
		</div>
	</div>
</fieldset>
