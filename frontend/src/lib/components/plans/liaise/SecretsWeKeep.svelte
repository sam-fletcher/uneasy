<!-- Liaise/SecretsWeKeep.svelte
  Phase 2: Secrets We Keep. Each seat picks one of its own assets to hold the secret of
  the meeting and writes the meeting on its underside.

  THE MEETING'S TEXT IS A SECRET. It is held in this component, saved on the writer's own
  device until sent (lib/savedText, which talks to no server), and sent only in the
  keep-secret request. It must never be passed to ctx.emitPrepDraft or any other LIVE
  draft — one of those is relayed to every player as it is typed, and a watcher may see
  that a player is writing, never the words (DECISIONS, Architecture: a live draft never
  carries text that could become secret). A refetch of the plan must not wipe what is
  being typed (clandestinely_liaise_secret_text.spec.ts pins it).
-->
<script lang="ts">
	import Quote from '#lib/components/shared/Quote.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { keepSecret, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { liaiseSecretHeader } from '#lib/plans/liaiseSecret.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import Buffet from '../shared/Buffet.svelte';
	import { LIAISE_BUFFET } from '#lib/plans/buffets.js';
	import CardPicker from '../CardPicker.svelte';
	import { playerName, ownerIntactAssets } from '../shared';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { clStateOf, type Seats } from './shared';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';

	let {
		ctx,
		plan,
		seats,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		seats: Seats;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const clState = $derived(clStateOf(plan));
	/** The first of the viewer's seats that hasn't kept a secret yet. */
	const activeKeepSeat = $derived(seats.activeKeepSeat);

	// Keep-secret picker: the rule is "one of your assets" (THE_12_PLANS_RULES
	// §Secrets We Keep) — writing a secret on an asset's underside, which the
	// backend allows for ANY owned asset regardless of leverage. So this list
	// must NOT exclude leveraged assets (a stricter filter wrongly hid the main
	// character, which is the asset most often leveraged through play). Only
	// destroyed assets are excluded — you can't write on a torn-up asset.
	//
	// Keyed by SEAT: a stand-in nominates one of the PREPARER's assets.
	const myKeepSecretAssets = $derived(ownerIntactAssets(assets, activeKeepSeat));

	let keepSecretAssetID = $state<number | null>(null);
	let keepBusy = $state(false);
	// The meeting, as the player writes it for the underside of the asset. This is a
	// SECRET: see the note at the top of this file.
	//
	// The box starts EMPTY for both seats. The preparer's preparation note sketched this
	// meeting, but it is public (the plan card and the log carry it), so prefilling it
	// would let one tap keep a "secret" the whole table has already read. It is shown
	// just above the box as a reminder instead, and the secret is something written
	// fresh. What is typed is saved on this device (lib/savedText) per plan and seat, since a
	// viewer holding both seats writes two meetings, one after the other.
	const keepText = useSavedPlanText(
		() => ctx,
		() => (activeKeepSeat == null ? null : `${plan.id}:keep:${activeKeepSeat}`),
	);
	// The line the server puts in front of what is written, so the hint can promise it:
	// the OTHER seat's player and the peer they brought to the meeting.
	const keepOtherPlayerID = $derived(
		activeKeepSeat == null ? null : activeKeepSeat === plan.preparer_id ? clState.partnerID : plan.preparer_id,
	);
	const keepOtherPeerID = $derived(
		activeKeepSeat == null
			? null
			: activeKeepSeat === plan.preparer_id
				? clState.partnerPeerID
				: clState.preparerPeerID,
	);
	const keepHeader = $derived(
		keepOtherPlayerID == null
			? ''
			: liaiseSecretHeader(playerName(players, keepOtherPlayerID), assets.find((a) => a.id === keepOtherPeerID)?.name),
	);
	// Who can read what this seat writes: whoever writes it, and the preparer for their seat (a
	// stand-in's secret is granted to them too: clKeepSecretInTx).
	const keepReaders = $derived(
		activeKeepSeat === plan.preparer_id
			? [...new Set([seats.preparerSeatHolder, plan.preparer_id])]
			: activeKeepSeat == null
				? []
				: [activeKeepSeat],
	);
	const keepSubmittable = $derived(keepSecretAssetID != null && keepText.value.trim().length > 0);
	async function onKeepSecret(p: Plan) {
		if (!keepSubmittable || keepSecretAssetID == null || keepBusy) return;
		keepBusy = true;
		error = '';
		try {
			const sent = keepText.sending();
			const [seat, assetID] = [activeKeepSeat, keepSecretAssetID];
			await keepSecret(p.id, assetID, keepText.value.trim());
			sent();
			// A viewer at both seats may be on the other one by now, with its asset picked.
			if (activeKeepSeat === seat && keepSecretAssetID === assetID) keepSecretAssetID = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not commit secret.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			keepBusy = false;
		}
	}

	// Reset the pick on a change of plan — and of ACTIVE seat, for a viewer holding both:
	// the next seat's form must not inherit the last seat's half-made pick (it names the
	// other seat's asset).
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			keepSecretAssetID = null;
		}
	});
	$effect(() => {
		void activeKeepSeat;
		keepSecretAssetID = null;
	});
</script>

<div class="choices-section">
	<!-- A preparer a demand locked out of their seat is not owed this step: they are a watcher, and see
	     the first waiting player's own screen (round 16), never a line of their own about it. -->
	{#if seats.iKeptSecret}
		<!-- Who is still owed is the step heading's who-line to say. -->
		<p class="choices-note">
			{seats.participants.some((p) => !seats.keepSecretSubmittedIDs.has(p.player_id))
				? "You've committed a secret."
				: 'Both secrets are committed.'}
		</p>
	{:else}
		<!-- One sentence for every seat (design principle 10): whose assets, named, and "your" to
		     them. The seat being filled is the preparer's for a stand-in, else the viewer's own. -->
		<p class="ft-prompt">
			Pick one of <PlayerName {players} id={activeKeepSeat} reader possessive /> assets to hold the secret of this meeting,
			and write the meeting on its underside.
		</p>
		{#snippet noAssets()}None of <PlayerName {players} id={activeKeepSeat} reader possessive /> assets can bear the secret.{/snippet}
		<CardPicker
			label="Assets that can hold it"
			items={myKeepSecretAssets}
			{players}
			emptyMessage={noAssets}
			selected={keepSecretAssetID}
			onSelect={(id) => (keepSecretAssetID = id)}
		/>
		{#if myKeepSecretAssets.length > 0}
			<!-- The preparer's note, as a reminder: it is public, so it is not the
			     box's starting text. The partner wrote no note and sees no reminder. -->
			{#if activeKeepSeat === plan.preparer_id && plan.preparation_notes}
				<p class="choices-note muted">
					<PlayerName {players} id={plan.preparer_id} reader possessive start />
					preparation note: <Quote text={plan.preparation_notes} />
				</p>
			{/if}
			<label class="form-label">
				<span class="form-label-text">The meeting</span>
				<textarea
					rows={4}
					class="form-textarea"
					maxlength={TEXT_LIMITS.NARRATIVE}
					placeholder="What happened at the meeting? Write it as you would on the underside."
					bind:value={keepText.value}></textarea>
			</label>
			<p class="choices-note muted">
				“{keepHeader} —” goes in front of what you write, so you needn't say who it was with.
			</p>
			<!-- A stand-in writes the preparer's secret as their own choice, so the stand-in and
			     the preparer can both read it (owner, 2026-12-06, principle 9 "What the
			     demander knows"; the server stores the stand-in as author and grants the
			     preparer: clKeepSecretInTx). -->
			<p class="choices-note muted">
				Only {#each keepReaders as readerID, i (readerID)}{i > 0 ? ' and ' : ''}<PlayerName
						{players}
						id={readerID}
						reader
					/>{/each} can read it, unless someone looks at, takes or breaks this asset. The table sees which asset holds a secret,
				never what it says.
			</p>
			<button class="action-btn primary" onclick={() => onKeepSecret(plan)} disabled={keepBusy || !keepSubmittable}>
				{keepBusy ? '…' : 'Keep this secret'}
			</button>
			<EndsNote text="When both sides have kept a secret, Things We Share begins." />
		{/if}
	{/if}
</div>
<Buffet tabs={LIAISE_BUFFET} />
