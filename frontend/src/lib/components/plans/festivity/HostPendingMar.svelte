<!-- Festivity/HostPendingMar.svelte
  The host's pending-mar card. A guest with a make has insisted the host take a
  Mar (book p.61: "insist that the host choose one option from the mar list"),
  and it is the HOST who chooses which — so this card is where the choice is
  made, plus whatever that option needs:
    • rumor_about_you → the rumor's text;
    • disagreement    → which of the host's peers falls out;
    • accept_duels    → nothing;
    • break_self      → which marginalia on the host's main character to tear.
  Mars are settled one at a time, oldest insistence first.

  While a guest's roll-and-choice is open, the server refuses the settlement, so
  the card keeps its place and names the wait in place of its picker, as the
  host's Make picker does (HostChoosing). The picker's draft survives the wait,
  and a duel challenge that takes the card off the page: it lives in
  lib/festivityDraft.svelte.ts, not here, because this component is unmounted
  whenever a duel is pending.

  The mar lands on the HOST. When a Make Demands perform-steps winner drives the
  host's steps the card is theirs, so its copy names the host wherever it would
  say "you" to the host (`amHost` false); the host's own wording is unchanged.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import InControl from '#lib/components/shared/InControl.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { hostMarDraft as draft } from '#lib/festivityDraft.svelte.js';
	import '#lib/components/shared/actionButton.css';
	import Notice from '#lib/components/shared/Notice.svelte';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import { resolveHostMar, type Asset, type Plan, type Player } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import { breakableAssets } from '../shared';
	import { destructionWarning } from '#lib/assetRisk.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { HOST_SLOT, MAR_OPTS, standInMarOpts } from './options';
	import SlotText from '#lib/components/shared/SlotText.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { useSavedTextOwner } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	let {
		plan,
		players,
		assets,
		amHost,
		saveTyped = false,
		unchosenHostMars,
		breakRefusal,
		blockedByOtherRoll,
		activeRollerID,
		onPlansChanged,
	}: {
		plan: Plan;
		players: Player[];
		assets: Asset[];
		/** Whether the viewer is the host. False for a Make Demands perform-steps
		 *  winner, who answers the mar for the host: the copy then names the host. */
		amHost: boolean;
		/** Guests whose insistence the host hasn't answered yet, oldest first. */
		unchosenHostMars: number[];
		/** Why the server refuses "break yourself" for the host right now, or null. */
		breakRefusal: string | null;
		/** True while a guest's roll-and-choice is in progress: the server refuses a
		 *  settlement until it concludes, so the picker waits too. */
		blockedByOtherRoll: boolean;
		/** The guest whose roll-and-choice is in progress, for the "waiting" note. */
		activeRollerID: number | null;
		onPlansChanged: () => void;
		/** Keep what is typed on this device (lib/savedText): off on a watcher's copy. */
		saveTyped?: boolean;
	} = $props();

	const textOwner = useSavedTextOwner();

	// Whose insistence the card is answering: the oldest still unanswered.
	const insisterID = $derived(unchosenHostMars[0] ?? null);
	const total = $derived(unchosenHostMars.length);

	// The host, for copy that would say "you" to the host and must not say it to a stand-in.
	// The options name them with a `{host}` slot, which <SlotText> draws as a <PlayerName>.
	const marOpts = $derived(amHost ? MAR_OPTS : standInMarOpts(HOST_SLOT));
	const slotIDs = $derived({ host: plan.preparer_id });

	// The draft lives outside this component (see the header); begin it for this
	// mar. Untracked: begin() reads the draft's own key, and an effect that reads
	// and writes the same state would re-trigger itself.
	$effect.pre(() => {
		const planID = plan.id;
		const insister = insisterID;
		const owner = saveTyped ? textOwner() : null;
		untrack(() => draft.begin(planID, insister, owner));
	});

	// break_self target: the host's main character's marginalia to tear, or a blank
	// MC the break destroys outright. Whether a break can land at all is the
	// server's answer (breakRefusal), not worked out here.
	const hostMC = $derived(
		breakableAssets(assets.filter((a) => a.owner_id === plan.preparer_id && a.is_main_character)),
	);
	const breakWarn = $derived(destructionWarning(hostMC[0]));

	// disagreement target: one of the host's own peers — never the main character,
	// who is the one falling out with them.
	const hostPeers = $derived(
		assets.filter(
			(a) => a.owner_id === plan.preparer_id && a.asset_type === 'peer' && !a.is_main_character && !a.is_destroyed,
		),
	);
	// An option the host can't carry out is shown but locked, with the reason. Break
	// yourself takes the server's reason as it is (it names no one).
	const lockReason = (key: string): string | undefined => {
		if (key === 'break_self') return breakRefusal ?? undefined;
		return key === 'disagreement' && hostPeers.length === 0
			? amHost
				? 'You have no peers'
				: `${HOST_SLOT} has no peers`
			: undefined;
	};

	// The draft outlives a duel, and a duel can change the board under it: the peer
	// picked may have been taken or lost, the marginalia torn. Drop a pick that no
	// longer matches the current lists (the server would refuse it anyway); what is
	// still valid stays. Writes only when something is stale, so it settles at once.
	$effect(() => {
		const peerIDs = hostPeers.map((a) => a.id);
		const marginaliaIDs = hostMC.flatMap((a) => (a.marginalia ?? []).filter((m) => !m.is_torn).map((m) => m.id));
		const lockedPick = draft.picked != null && lockReason(draft.picked) != null;
		untrack(() => {
			if (lockedPick) draft.picked = null;
			if (draft.assetID != null && !peerIDs.includes(draft.assetID)) draft.assetID = null;
			if (draft.marginaliaID != null && !marginaliaIDs.includes(draft.marginaliaID)) draft.marginaliaID = null;
		});
	});

	let busy = $state(false);
	let error = $state('');

	// Mirrors the checks in submit() so the button stays disabled until the chosen
	// option has what it needs (the server validates again).
	const ready = $derived.by(() => {
		switch (draft.picked) {
			case 'rumor_about_you':
				return draft.rumor.trim().length > 0;
			case 'disagreement':
				return draft.assetID != null;
			case 'break_self':
				return breakRefusal == null && draft.marginaliaID != null;
			case 'accept_duels':
				return true;
			default:
				return false;
		}
	});

	async function submit() {
		const picked = draft.picked;
		if (busy || !picked || !ready || insisterID == null) return;
		busy = true;
		error = '';
		// Taken before the request: the echo can move the card on before the reply.
		const sent = draft.sending();
		try {
			const body: Parameters<typeof resolveHostMar>[1] = {
				mar_option: picked,
				insister_id: insisterID,
			};
			if (picked === 'rumor_about_you') body.rumor_text = draft.rumor.trim();
			if (picked === 'break_self') body.marginalia_id = draft.marginaliaID ?? 0;
			if (picked === 'disagreement') body.asset_id = draft.assetID!;
			await resolveHostMar(plan.id, body);
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not settle the mar.';
		} finally {
			busy = false;
		}
	}
</script>

<!-- The host in template text: "you" to the host, their name (in their colour, drawn by
     PlayerName and never typed by hand) to a stand-in. Snippets, so the words around a
     call keep their spaces. Names in a string (the stand-in's option cards and lock reasons,
     from options.ts) are `{host}` slots that <SlotText> draws; an emptyMessage is a snippet. -->
{#snippet them()}{#if amHost}you{:else}<PlayerName {players} id={plan.preparer_id} />{/if}{/snippet}
{#snippet subject()}{#if amHost}You{:else}<PlayerName {players} id={plan.preparer_id} />{/if}{/snippet}
{#snippet choose()}{#if amHost}You choose which one{:else}You choose for <PlayerName
			{players}
			id={plan.preparer_id}
		/>{/if}{/snippet}
{#snippet nothingToBreak()}{@render subject()} {amHost ? 'have' : 'has'} nothing left to break.{/snippet}
{#snippet noPeersToSet()}{@render subject()} {amHost ? 'have' : 'has'} no peers to set in the center.{/snippet}
{#snippet owner()}{#if amHost}Your{:else}<PlayerName {players} id={plan.preparer_id} />'s{/if}{/snippet}

{#if total > 0}
	<!-- The global centring rule reads data-step-part (shared/actionButton.css): the button
	     here waits for a pick, but the Make above it is already only part of the step. -->
	<div class="choices-section" data-step-part>
		<p class="choices-header">{@render owner()} Mar</p>
		<p class="ft-prompt">
			<PlayerName {players} id={insisterID} /> insists {@render them()} take{amHost ? '' : 's'} a Mar.
			{#if total > 1}{total} mars to settle.{/if}
		</p>

		{#if blockedByOtherRoll}
			<p class="choices-note muted">
				Waiting for <PlayerName {players} id={activeRollerID} /> to finish their roll…
			</p>
		{:else}
			<p class="choices-note muted">
				{@render choose()} — pick one from the Mar list.
			</p>
			<div class="option-list">
				{#each marOpts as o (o.key)}
					{@const reason = lockReason(o.key)}
					{#snippet optTitle()}<SlotText text={o.label} {players} ids={slotIDs} />{/snippet}
					{#snippet optDesc()}<SlotText text={o.desc} {players} ids={slotIDs} />{/snippet}
					{#snippet optReason()}<SlotText text={reason ?? ''} {players} ids={slotIDs} />{/snippet}
					<OptionCard
						title={optTitle}
						description={o.desc ? optDesc : undefined}
						reason={reason ? optReason : undefined}
						selected={draft.picked === o.key}
						disabled={reason != null}
						onclick={() => {
							draft.picked = draft.picked === o.key ? null : o.key;
						}}
					/>
				{/each}
			</div>

			{#if draft.picked === 'rumor_about_you'}
				<RecordField>
					<label class="form-label">
						The rumor about <InControl>{@render them()}</InControl>
						<textarea
							rows={2}
							bind:value={draft.rumor}
							class="form-textarea"
							maxlength={TEXT_LIMITS.LONG_TEXT}
							placeholder="What does the rumor say?"></textarea>
					</label>
				</RecordField>
			{:else if draft.picked === 'accept_duels'}
				<p class="choices-note muted">
					{@render subject()} must accept any duel challenge for the rest of the event.
				</p>
			{:else if draft.picked === 'break_self'}
				<CardPicker
					label="Marginalia to tear"
					items={hostMC}
					{players}
					emptyMessage={nothingToBreak}
					marginaliaMode
					selectedMarginaliaID={draft.marginaliaID}
					selectedAssetID={hostMC[0]?.id ?? null}
					onSelectMarginalia={(mID) => (draft.marginaliaID = mID)}
				/>
				{#if breakWarn}<Notice tone="warning">{breakWarn}</Notice>{/if}
			{:else if draft.picked === 'disagreement'}
				<CardPicker
					label="Peer to set in the center"
					items={hostPeers}
					{players}
					emptyMessage={noPeersToSet}
					showOwner
					selected={draft.assetID}
					onSelect={(id) => (draft.assetID = id)}
				/>
			{/if}

			{#if error}<ErrorText message={error} variant="panel" />{/if}
			{#if draft.picked}
				<button class="action-btn primary" onclick={submit} disabled={busy || !ready}>
					{busy ? '…' : 'Take this Mar'}
				</button>
			{/if}
		{/if}
	</div>
{/if}
