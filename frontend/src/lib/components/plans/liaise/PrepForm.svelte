<!-- Liaise/PrepForm.svelte
  Prep: a liaison is a meeting between two SPECIFIC peers — one from each player's
  retinue — picked here. The preparer selects both (and is nudged to agree the
  partner's pick in chat first), and says where they meet.
-->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { preparePlan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPrepText } from '#lib/savedText.svelte.js';
	import PlayerChips from '../PlayerChips.svelte';
	import CardPicker from '../CardPicker.svelte';
	import { playersExcept, ownerIntactAssets, playerName } from '../shared';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import FormField from '../FormField.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	let { ctx }: { ctx: PlanContext } = $props();

	const gameID = $derived(ctx.gameID);
	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlanPrepared = $derived(ctx.onPlanPrepared);

	// A watcher draws the broadcast draft and owns no state: see `readOnly` in types.ts.
	const readOnly = $derived(ctx.readOnly);
	const prepDraft = $derived(
		ctx.prepDraft as {
			partner_id?: number | null;
			notes?: string;
			preparer_peer_id?: number | null;
			partner_peer_id?: number | null;
		} | null,
	);

	let clPartnerID = $state<number | null>(null);
	let clPreparerPeerID = $state<number | null>(null);
	let clPartnerPeerID = $state<number | null>(null);
	const prepNotes = useSavedPrepText(() => ctx, 'clandestinely_liaise');
	let prepBusy = $state(false);
	let prepError = $state('');

	// `currentPlayerID` is the preparer on every screen, a copy included (PlanPanel), so the
	// lists are the preparer's. A line saying whose something is reads "you" to them and names
	// them in a copy (design principle 10).
	const otherPlayers = $derived(playersExcept(players, currentPlayerID));

	// The peers the preparer could bring to the meeting (intact, owned).
	const preparerPeers = $derived(ownerIntactAssets(assets, currentPlayerID).filter((a) => a.asset_type === 'peer'));
	const prepPartnerPeers = $derived(ownerIntactAssets(assets, clPartnerID).filter((a) => a.asset_type === 'peer'));

	// Drop a partner-peer pick if the partner changes (it belonged to the old one).
	$effect(() => {
		void clPartnerID;
		if (clPartnerPeerID != null && !prepPartnerPeers.some((p) => p.id === clPartnerPeerID)) {
			clPartnerPeerID = null;
		}
	});

	const prepSubmittable = $derived(
		clPartnerID != null && clPreparerPeerID != null && clPartnerPeerID != null && !!prepNotes.value.trim(),
	);

	async function submitPrep() {
		// A copy's button is inert (copyGuard); this is the belt over it: a watcher never submits.
		if (readOnly || prepBusy) return;
		if (clPartnerID == null) {
			prepError = 'Pick a partner.';
			return;
		}
		if (clPreparerPeerID == null) {
			prepError = 'Pick your meeting peer.';
			return;
		}
		if (clPartnerPeerID == null) {
			prepError = "Pick your partner's meeting peer.";
			return;
		}
		if (!prepNotes.value.trim()) {
			prepError = 'Preparation notes are required.';
			return;
		}
		prepBusy = true;
		prepError = '';
		try {
			const sent = prepNotes.sending();
			await preparePlan(gameID, {
				plan_type: 'clandestinely_liaise',
				target_player_id: clPartnerID,
				preparer_peer_id: clPreparerPeerID,
				partner_peer_id: clPartnerPeerID,
				preparation_notes: prepNotes.value.trim(),
			});
			clPartnerID = null;
			clPreparerPeerID = null;
			clPartnerPeerID = null;
			sent();
			onPlanPrepared();
		} catch (e) {
			prepError = e instanceof Error ? e.message : 'Could not prepare plan.';
			await afterFailedMove(e, ctx.onPlansChanged);
		} finally {
			prepBusy = false;
		}
	}

	$effect(() => {
		if (!readOnly) return;
		clPartnerID = prepDraft?.partner_id ?? null;
		clPreparerPeerID = prepDraft?.preparer_peer_id ?? null;
		clPartnerPeerID = prepDraft?.partner_peer_id ?? null;
		prepNotes.value = prepDraft?.notes ?? '';
	});
	let emitTimer: ReturnType<typeof setTimeout> | null = null;
	$effect(() => {
		if (readOnly) return;
		void clPartnerID;
		void clPreparerPeerID;
		void clPartnerPeerID;
		void prepNotes.value;
		if (emitTimer) clearTimeout(emitTimer);
		emitTimer = setTimeout(() => {
			emitTimer = null;
			ctx.emitPrepDraft({
				partner_id: clPartnerID,
				preparer_peer_id: clPreparerPeerID,
				partner_peer_id: clPartnerPeerID,
				notes: prepNotes.value,
			});
		}, 150);
	});
	onDestroy(() => {
		if (emitTimer) clearTimeout(emitTimer);
	});
</script>

<fieldset class="plan-form-fieldset">
	<div class="plan-form">
		{#if prepError}<ErrorText message={prepError} variant="panel" />{/if}
		<FormField label="Partner">
			<PlayerChips
				players={otherPlayers}
				isActive={(p) => clPartnerID === p.id}
				onSelect={(p) => (clPartnerID = clPartnerID === p.id ? null : p.id)}
				theirs={readOnly}
			/>
		</FormField>
		<p class="choices-note muted">A liaison is a meeting between two specific peers, one from each of you.</p>
		<p class="choices-note muted">Tip: discuss the choice with the other player in the chat first.</p>
		{#snippet ownPeerLabel()}<PlayerName {players} id={currentPlayerID} reader possessive start /> meeting peer{/snippet}
		<CardPicker
			label={ownPeerLabel}
			items={preparerPeers}
			{players}
			emptyMessage="You have no peer to bring to the meeting."
			selected={clPreparerPeerID}
			theirs={readOnly}
			onSelect={(id) => (clPreparerPeerID = id)}
		/>
		{#if clPartnerID != null}
			<CardPicker
				label="Partner's meeting peer"
				items={prepPartnerPeers}
				{players}
				emptyMessage={readsAsYou(ctx, currentPlayerID)
					? 'Your partner has no peer to bring to the meeting.'
					: `${playerName(players, clPartnerID)} has no peer to bring to the meeting.`}
				selected={clPartnerPeerID}
				theirs={readOnly}
				onSelect={(id) => (clPartnerPeerID = id)}
			/>
		{:else}
			<p class="choices-note muted">Pick a partner to choose their meeting peer.</p>
		{/if}
		<label class="form-label">
			Details
			<textarea
				rows={2}
				bind:value={prepNotes.value}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="Where do the two peers meet? Will they share a meal, meet under a bridge, or something more intimate?"
				required></textarea>
		</label>
		<p class="choices-note muted">
			Once prepared, {#if readsAsYou(ctx, currentPlayerID)}you and your partner{:else}<PlayerName
					{players}
					id={currentPlayerID}
				/> and their partner{/if} each reveal a die face to set the delay (average rounded up).
		</p>
		<!-- A watcher's copy draws the button too, greyed out and inert (round 16: the actor's buttons are drawn, never dropped). -->
		<div class="form-actions">
			<button class="action-btn primary" onclick={submitPrep} disabled={prepBusy || !prepSubmittable}>
				{prepBusy ? '…' : 'Prepare Clandestinely Liaise'}
			</button>
		</div>
	</div>
</fieldset>
