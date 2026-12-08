<!-- Liaise/ThingsWeShare.svelte
  Phase 3: Things We Share. Each seat picks one option; picks are revealed once both
  players have submitted.

  Every option targets the PARTNER's assets (the rules are second-person — "your
  partner's …"). update_peer / break_peer target ANY of the partner's live peers, the main
  character included: one picker lists their notes and the chooser ticks one, which names the peer (owner, 2026-12-06,
  rulebook p.69; the meeting peer is no longer special). take_gift a partner NON-peer; look /
  leverage any partner asset.

  The chosen peer and note are local state until Submit: the picks are sealed until both players
  are in, so nothing here is sent anywhere (nor drafted) before then.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { shareChoice, type Asset, type Plan } from '#lib/api/index.js';
	import { hiddenCount } from '#lib/secretCounts.js';
	import { useSecretCounts } from '#lib/secretCountsContext.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import CardPicker from '../CardPicker.svelte';
	import BreakPicker from '../BreakPicker.svelte';
	import { ownerIntactAssets } from '../shared';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import FormField from '../FormField.svelte';
	import ShareHint from './ShareHint.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import MainCharacterNote from '../shared/MainCharacterNote.svelte';
	import { clStateOf, type Seats } from './shared';

	let {
		ctx,
		plan,
		seats,
		error = $bindable(''),
		initialChoice = null,
		initialAssetID = null,
		initialMargID = null,
	}: {
		ctx: PlanContext;
		plan: Plan;
		seats: Seats;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
		/** The option already picked on first render. Only a test sets it: a pick is a click, which a
		 *  server render can't make, and the line under it is what the stand-in tests pin. */
		initialChoice?: string | null;
		/** The peer / note already picked on first render (a test's, like `initialChoice`). */
		initialAssetID?: number | null;
		initialMargID?: number | null;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const currentPlayerID = $derived(ctx.currentPlayerID);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const clState = $derived(clStateOf(plan));
	/** The first of the viewer's seats that hasn't made a Things We Share pick yet. */
	const activeShareSeat = $derived(seats.activeShareSeat);

	// In share-choice sub-forms, the target is "the other participant" — the other
	// SEAT from the one being filled.
	const otherParticipantID = $derived(
		activeShareSeat == null ? null : activeShareSeat === plan.preparer_id ? clState.partnerID : plan.preparer_id,
	);
	const otherParticipantAssets = $derived(ownerIntactAssets(assets, otherParticipantID));
	// look_at_secret only makes sense on an asset that still holds a secret the
	// picker can't already read — otherwise the chip reveals nothing. The
	// existence count is public; "known" is viewer-scoped via the shared lookup.
	const secretCounts = useSecretCounts();
	// In a watcher's copy the picker is someone else, and what THEY can already read is not in the
	// viewer's payload (nor should it be): the copy lists by existence, never from the viewer's own
	// known counts, which would hide assets the actor's list has (round 16, hidden information).
	const hasUnknownSecret = (a: Asset): boolean =>
		ctx.copy ? a.secret_count > 0 : hiddenCount(a, secretCounts?.known(a.id) ?? 0) > 0;
	// update_peer / break_peer take any of the partner's live peers that still has an untorn note:
	// both options act on one note (break tears it, update rewrites it), so a peer with every note
	// torn, or no note at all, can't be chosen. A blank peer is left out here as it always was in
	// Liaise, though elsewhere a blank asset can be broken outright.
	const partnerPeers = $derived(otherParticipantAssets.filter((a) => a.asset_type === 'peer'));
	const untornNotes = (a: Asset) => (a.marginalia ?? []).filter((m) => !m.is_torn);
	const pickablePeers = $derived(partnerPeers.filter((a) => untornNotes(a).length > 0));
	/** Some of the partner's peers are left out, and why is worth one line. */
	const someLeftOut = $derived(pickablePeers.length > 0 && pickablePeers.length < partnerPeers.length);

	// Three hints name who gets the pick's benefit, so the template finishes them: the one who
	// learns a secret, banks the die or receives the gift. The server keys all three on the SEAT the
	// pick is made for (`choice.PlayerID`), not on who is typing, so a stand-in filling the
	// preparer's seat gets none of them: the preparer learns and banks, and a keep_assets winner
	// receives the gift (`seats.giftRecipientID`).
	// The labels say "partner's", never "your partner's": a stand-in reads them for the preparer's seat.
	const SHARE_OPTIONS: { key: string; label: string; hint: string }[] = [
		{ key: 'look_at_secret', label: "Look at partner's secrets", hint: 'Pick one of their assets' },
		{ key: 'update_peer', label: "Update partner's peer", hint: '' },
		{ key: 'break_peer', label: "Break partner's peer", hint: '' },
		{ key: 'take_gift', label: 'Take a gift from partner', hint: 'Pick one of their non-peer assets' },
		{ key: 'leverage_partner', label: "Leverage partner's asset, bank a die", hint: 'Pick one of their assets' },
	];
	// Every option but update / break picks its asset from one list; update / break pick a peer from
	// the live-peer list, then a note on it (break_peer tears it; update_peer additionally needs the
	// rewritten text).
	const SHARE_NEEDS_PICKER = new Set(['look_at_secret', 'take_gift', 'leverage_partner']);
	const SHARE_TARGETS_PEER = new Set(['update_peer', 'break_peer']);
	const SHARE_NEEDS_MARG = new Set(['update_peer', 'break_peer']);
	const SHARE_NEEDS_TEXT = new Set(['update_peer']);

	let shareChoiceKey = $state<string | null>(untrack(() => initialChoice));
	let shareAssetID = $state<number | null>(untrack(() => initialAssetID));
	let shareMargID = $state<number | null>(untrack(() => initialMargID));
	let shareUpdateText = $state('');
	let shareBusy = $state(false);

	// Reset per-plan draft state on plan change — and on a change of ACTIVE seat,
	// for a viewer holding both: the next seat's form must not inherit the last
	// seat's half-made pick (it targets the other side's assets).
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			shareChoiceKey = null;
			shareAssetID = null;
			shareMargID = null;
			shareUpdateText = '';
		}
	});
	$effect(() => {
		void activeShareSeat;
		shareChoiceKey = null;
		shareAssetID = null;
		shareMargID = null;
		shareUpdateText = '';
	});

	// The peer picked for update / break: a live peer of the partner with an untorn note. Read from the
	// pickable list, so a peer that was broken or torn since it was picked stops counting.
	const chosenPeer = $derived(
		shareChoiceKey != null && SHARE_TARGETS_PEER.has(shareChoiceKey)
			? (pickablePeers.find((a) => a.id === shareAssetID) ?? null)
			: null,
	);
	// One picker lists every eligible peer and a note is ticked on any card, as everywhere a note is
	// picked for a tear; the note's parent is the target peer, so the two are set together.
	function pickNote(mID: number | null, parent: Asset | null) {
		shareMargID = mID;
		shareAssetID = mID == null ? null : (parent?.id ?? null);
		shareUpdateText = '';
	}
	// A break of a main character's last note destroys it, and its owner then names a new one. Said
	// only then: for an update, or a break that leaves the peer alive, no main character is lost.
	const breakLosesMainCharacter = $derived(
		shareChoiceKey === 'break_peer' &&
			chosenPeer != null &&
			shareMargID != null &&
			untornNotes(chosenPeer).length === 1 &&
			untornNotes(chosenPeer)[0].id === shareMargID,
	);

	const shareSubmittable = $derived.by(() => {
		if (shareChoiceKey == null) return false;
		if (SHARE_NEEDS_PICKER.has(shareChoiceKey) && shareAssetID == null) return false;
		if (SHARE_TARGETS_PEER.has(shareChoiceKey) && chosenPeer == null) return false;
		if (SHARE_NEEDS_MARG.has(shareChoiceKey) && shareMargID == null) return false;
		if (SHARE_NEEDS_TEXT.has(shareChoiceKey) && !shareUpdateText.trim()) return false;
		return true;
	});

	async function onShare(p: Plan) {
		if (!shareSubmittable || shareBusy || shareChoiceKey == null) return;
		const needsAsset = SHARE_NEEDS_PICKER.has(shareChoiceKey) || SHARE_TARGETS_PEER.has(shareChoiceKey);
		shareBusy = true;
		error = '';
		try {
			await shareChoice(p.id, {
				choice: shareChoiceKey,
				target_asset_id: needsAsset ? shareAssetID : null,
				target_marginalia_id: SHARE_NEEDS_MARG.has(shareChoiceKey) ? shareMargID : null,
				update_text: SHARE_NEEDS_TEXT.has(shareChoiceKey) ? shareUpdateText.trim() : undefined,
			});
			// iShared now reflects resolution_data; the refetch surfaces it.
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not submit share choice.';
		} finally {
			shareBusy = false;
		}
	}
</script>

<div class="choices-section">
	<p class="ft-prompt">Pick one option. Picks are revealed once both players have submitted.</p>
	{#if seats.iShared}
		<p class="choices-note">You've submitted your pick.</p>
	{:else}
		{#if seats.actingForPreparerSeat}
			<p class="ft-prompt">
				You hold <PlayerName {players} id={plan.preparer_id} />'s side of this meeting — choose for them, from their
				partner's assets.
			</p>
		{/if}
		<FormField label="Pick one">
			<div class="chip-row">
				{#each SHARE_OPTIONS as opt (opt.key)}
					<Chip
						selected={shareChoiceKey === opt.key}
						onclick={() => {
							shareChoiceKey = shareChoiceKey === opt.key ? null : opt.key;
							shareAssetID = null;
							shareMargID = null;
							shareUpdateText = '';
						}}
					>
						{opt.label}
					</Chip>
				{/each}
			</div>
			{#if shareChoiceKey}
				{@const activeOpt = SHARE_OPTIONS.find((o) => o.key === shareChoiceKey)}
				{#if activeOpt}
					<ShareHint
						optionKey={activeOpt.key}
						base={activeOpt.hint}
						{players}
						{currentPlayerID}
						seatID={activeShareSeat}
						giftRecipientID={seats.giftRecipientID}
					/>
				{/if}
			{/if}
		</FormField>

		{#if shareChoiceKey && SHARE_TARGETS_PEER.has(shareChoiceKey)}
			<!-- The chooser picks which of the partner's peers by ticking a note on it (owner, 2026-12-06, p.69). -->
			{@const isUpdate = shareChoiceKey === 'update_peer'}
			{#if pickablePeers.length === 0}
				<p class="choices-note muted">
					{isUpdate ? 'Update' : 'Break'} is unavailable — none of the partner's peers has a note left to {isUpdate
						? 'rewrite'
						: 'tear'}. Pick another option.
				</p>
			{:else}
				{#if isUpdate}
					<CardPicker
						label="Marginalia to rewrite"
						items={pickablePeers}
						{players}
						marginaliaMode
						selectedMarginaliaID={shareMargID}
						onSelectMarginalia={pickNote}
					/>
				{:else}
					<BreakPicker
						label="Marginalia to tear"
						items={pickablePeers}
						{players}
						emptyMessage="No intact marginalia to tear."
						selectedMarginaliaID={shareMargID}
						onSelect={(mID) =>
							pickNote(mID, pickablePeers.find((a) => (a.marginalia ?? []).some((m) => m.id === mID)) ?? null)}
					/>
				{/if}
				{#if someLeftOut}
					<p class="choices-note muted">Peers with no untorn note can't be updated or broken.</p>
				{/if}
				{#if isUpdate && shareMargID != null}
					<textarea
						rows={2}
						class="form-textarea"
						bind:value={shareUpdateText}
						placeholder="The rewritten marginalia…"
						maxlength={TEXT_LIMITS.MARGINALIA}></textarea>
				{/if}
			{/if}
		{:else if shareChoiceKey && SHARE_NEEDS_PICKER.has(shareChoiceKey)}
			{@const candidates = otherParticipantAssets.filter((a) => {
				if (shareChoiceKey === 'take_gift') return a.asset_type !== 'peer';
				// look_at_secret: only assets holding a secret you can't read.
				if (shareChoiceKey === 'look_at_secret') return hasUnknownSecret(a);
				return true;
			})}
			<!-- A stand-in fills the preparer's seat: the partner and the one who looks are named, as the
			     option labels above say "partner's", never "your partner's". -->
			{#snippet noSecrets()}{#if seats.actingForPreparerSeat}<PlayerName {players} id={clState.partnerID} /> has no assets
					with secrets <PlayerName {players} id={plan.preparer_id} /> can't already read.{:else}Your partner has no
					assets with secrets you can't already read.{/if}{/snippet}
			<CardPicker
				label={shareChoiceKey === 'take_gift' ? "Partner's gift" : "Partner's asset"}
				items={candidates}
				emptyMessage={shareChoiceKey === 'look_at_secret' ? noSecrets : 'No eligible assets.'}
				{players}
				selected={shareAssetID}
				onSelect={(id) => (shareAssetID = id)}
			/>
		{/if}

		<button class="action-btn primary" onclick={() => onShare(plan)} disabled={shareBusy || !shareSubmittable}>
			{shareBusy ? '…' : 'Submit share choice'}
		</button>
		<!-- Only when this break destroys the main character: its owner then names a new one (owner,
		     2026-12-02; the coordinator's call that it shows only for this case). -->
		{#if breakLosesMainCharacter}
			<MainCharacterNote asset={chosenPeer} {currentPlayerID} {players} />
		{/if}
		<!-- As in Secrets We Keep: a stand-in is one of the two sides, so "you have both chosen" would
		     read as their own two picks. -->
		<EndsNote
			text={seats.actingForPreparerSeat
				? 'When both sides have chosen, When Will I See You Again? begins. It is the last step.'
				: 'When you have both chosen, When Will I See You Again? begins. It is the last step.'}
		/>
	{/if}
</div>
