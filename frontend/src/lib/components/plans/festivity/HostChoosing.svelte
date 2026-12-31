<!-- Festivity/HostChoosing.svelte
  The host's extra-makes control — their spoils for hosting (one make) plus one
  per guest who marred or opted out. Host-only (the parent renders it only for
  the host, and only while makes remain); the host picks an option and spends
  one make at a time, not tied to any guest. Everyone else reads the host's
  progress off the scorecard ("Working the room — N of M"), not here.

  The whole make list is on offer, a duel included (book p.61 gives the host the
  make list with no exception): challenging someone spends the make, and the
  target may accept (a nested Propose Duel, the host as challenger) or decline.

  The draft (the option, the rumor, the new peer, the asset or target picked)
  lives in lib/plans/festivityDraft.svelte.ts, not here: this card is unmounted while a
  duel is pending, and a guest's challenge or the nested duel it becomes would
  take a half-written make with it. A Make Demands perform-steps winner drives
  these makes for the host, so the header names the host, "Your" only to the host.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { hostMakeDraft as draft, hostMakeStatus as status } from '#lib/plans/festivityDraft.svelte.js';
	import type { SentMove } from '#lib/plans/unansweredMove.svelte.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import '#lib/components/shared/actionButton.css';
	import Chip from '#lib/components/shared/Chip.svelte';
	import { hostChoice, type Asset, type Plan, type Player } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import FormField from '../FormField.svelte';
	import PlayerChips from '../PlayerChips.svelte';
	import DuelTermsFields from '../duel/DuelTermsFields.svelte';
	import {
		MAKE_OPTS,
		challengeReady,
		earnedHostMakes,
		centeredPeerCards,
		centeredPeerPick,
		isDraftCard,
		refusalOf,
		type FestRes,
	} from './options';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { useSavedTextOwner } from '#lib/savedText.svelte.js';
	import { afterFailedMove, isRefusal } from '#lib/plans/stepError.js';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	let {
		plan,
		plans,
		fest,
		players,
		assets,
		peerForOther = false,
		saveTyped = false,
		blockedByOtherRoll,
		activeRollerID,
		onPlansChanged,
	}: {
		plan: Plan;
		/** Every plan, for the demand hand. */
		plans: Plan[];
		fest: FestRes;
		players: Player[];
		assets: Asset[];
		/** The peer the host introduces goes to someone else: the keep-assets winner of a made Make
		 *  Demands (the server's hfAssetOwnerFor, from the plan's recipient). The name box then says
		 *  "the", not "your". */
		peerForOther?: boolean;
		/** True while a guest's roll-and-choice is in progress: the server refuses a
		 *  make until it concludes, so the picker waits too. */
		blockedByOtherRoll: boolean;
		/** The guest whose roll-and-choice is in progress, for the "waiting" note. */
		activeRollerID: number | null;
		onPlansChanged: () => void;
		/** Keep what is typed on this device (lib/savedText): off on a watcher's copy. */
		saveTyped?: boolean;
	} = $props();

	const textOwner = useSavedTextOwner();

	const earned = $derived(earnedHostMakes(fest, plan.preparer_id));
	const taken = $derived(fest.hostMakesTaken.length);
	const remaining = $derived(earned - taken);

	// Anyone but the host can be challenged.
	const duelTargets = $derived(players.filter((p) => p.id !== plan.preparer_id));

	// Drafts and real centered peers as one list — see options.ts.
	const centerPeerCandidates = $derived(centeredPeerCards(fest, assets, plan.game_id));

	// Begin the draft for this plan (a different plan starts fresh). Untracked:
	// begin() reads the draft's own key.
	$effect.pre(() => {
		const planID = plan.id;
		const owner = saveTyped ? textOwner() : null;
		untrack(() => draft.begin(planID, owner));
	});

	// The draft outlives a duel, which can change the centre under it: the peer picked
	// may have been taken by someone else. Drop a pick that is no longer on offer (the
	// server would refuse it anyway). Writes only when stale, so it settles at once.
	$effect(() => {
		const onOffer = centerPeerCandidates.map((a) => a.id);
		untrack(() => {
			if (draft.assetID != null && !onOffer.includes(draft.assetID)) draft.assetID = null;
		});
	});

	// The same for the server's refusals: a make the host can't take, or a target who
	// now has nothing to stake, is cleared rather than left selected behind a grey chip.
	$effect(() => {
		const refusedMake = draft.picked != null && makeRefusal(draft.picked) != null;
		const refusedTarget = draft.duelTargetID != null && refusalOf(fest, 'challenge_target', draft.duelTargetID) != null;
		untrack(() => {
			if (refusedMake) draft.picked = null;
			if (refusedTarget) draft.duelTargetID = null;
		});
	});

	// One Make is out at a time. That is held outside the card, which a copy rebuilds (plans/moveStatus).
	const moveKey = $derived(String(plan.id));
	const busy = $derived(status.busy(moveKey));
	// A refusal speaks of the table as it was, so it stays with this component (gone with a rebuild, or while
	// a guest's roll takes the card off) and goes once a Make lands (#lib/plans/stepLine). The line of an
	// answer that never came stays while its Make is owed, so it is kept outside (plans/moveStatus).
	const refusal = new StepLine(() => `${plan.id}:${taken}`);
	const line = $derived(refusal.text || status.line(moveKey));

	// Whether the picked make has its required sub-input filled in — mirrors the
	// per-choice checks in submitHostChoice so the button stays disabled (the
	// server's non-empty validation is the backstop, not the first line).
	// The server's refusal of a make for the host: a duel needs a stake on each side.
	function makeRefusal(key: string): string | null {
		if (key === 'challenge_duel') return refusalOf(fest, 'challenger', plan.preparer_id);
		return null;
	}

	const hostChoiceReady = $derived.by(() => {
		if (!draft.picked) return false;
		if (makeRefusal(draft.picked) != null) return false;
		switch (draft.picked) {
			case 'spread_rumor':
				return draft.rumor.trim().length > 0;
			case 'introduce_peer':
				return draft.peerName.trim().length > 0 && draft.peerMarginalia.trim().length > 0;
			case 'take_center_peer':
				return draft.assetID != null;
			case 'challenge_duel':
				return (
					challengeReady(draft.duelTargetID, draft.duelPlace) &&
					refusalOf(fest, 'challenge_target', draft.duelTargetID) == null
				);
			default:
				return true;
		}
	});

	async function submitHostChoice() {
		const hostPickedChoice = draft.picked;
		const key = moveKey;
		if (!hostPickedChoice || !status.start(key)) return;
		refusal.text = '';
		let move: SentMove | undefined;
		// Set once the page has this Make: a failure heard after that has nothing to say.
		let landed = false;
		try {
			const body: {
				choice: string;
				rumor_text?: string;
				peer_name?: string;
				peer_marginalia?: string[];
				asset_id?: number;
				draft_id?: string;
				target_player_id?: number;
				duel_type?: string;
				preparation_notes?: string;
			} = { choice: hostPickedChoice };
			if (draft.picked === 'challenge_duel') {
				if (draft.duelTargetID == null) {
					refusal.text = 'Pick someone to challenge.';
					return;
				}
				if (!draft.duelPlace.trim()) {
					refusal.text = 'Describe the location of the duel.';
					return;
				}
				body.target_player_id = draft.duelTargetID;
				body.duel_type = draft.duelType;
				body.preparation_notes = draft.duelPlace.trim();
			}
			if (draft.picked === 'spread_rumor') {
				if (!draft.rumor.trim()) {
					refusal.text = 'Enter the rumor.';
					return;
				}
				body.rumor_text = draft.rumor.trim();
			}
			if (draft.picked === 'introduce_peer') {
				if (!draft.peerName.trim() || !draft.peerMarginalia.trim()) {
					refusal.text = 'Name the new peer, with one marginalia.';
					return;
				}
				body.peer_name = draft.peerName.trim();
				body.peer_marginalia = [draft.peerMarginalia.trim()];
			}
			if (draft.picked === 'take_center_peer') {
				if (draft.assetID == null) {
					refusal.text = 'Pick a centered peer.';
					return;
				}
				// A draft peer travels as draft_id; a real one as asset_id.
				const pick = centeredPeerPick(fest, draft.assetID);
				if (pick == null) {
					refusal.text = 'That peer is no longer available.';
					return;
				}
				Object.assign(body, pick);
			}
			// Taken before the request: the echo can move the card on before the reply.
			const clear = draft.sendingUnlessEdited();
			// Run once, when the count or the answer shows the Make: its line goes with what was sent.
			const taking = () => {
				landed = true;
				clear();
				status.clear(key);
			};
			move = draft.unanswered.send(taken, body, taking, { draft: draft.wordsOf(body.choice) });
			const { done } = await hostChoice(plan.id, { ...body, step: move.step });
			move.taken(done);
			onPlansChanged();
		} catch (e) {
			move?.failed(e);
			if (!landed) {
				const text = e instanceof Error ? e.message : 'Could not take the make.';
				if (isRefusal(e)) refusal.text = text;
				else status.fail(key, text);
			}
			await afterFailedMove(e, onPlansChanged);
		} finally {
			status.end(key);
		}
	}
</script>

<div class="choices-section">
	<p class="choices-header"><PlayerName {players} id={plan.preparer_id} reader possessive start /> extra Makes</p>
	<p class="choices-note">{taken} of {earned} taken.</p>
	{#if remaining > 0 && blockedByOtherRoll}
		<p class="choices-note muted">
			Waiting for <PlayerName {players} id={activeRollerID} /> to finish their roll…
		</p>
	{:else if remaining > 0}
		<FormField label="Take a Make — pick one">
			<div class="chip-row">
				{#each MAKE_OPTS as o (o.key)}
					{const refused = $derived(makeRefusal(o.key))}
					{#snippet makeChip()}
						<Chip
							selected={draft.picked === o.key}
							class={refused != null ? 'unavailable' : undefined}
							disabled={refused != null}
							onclick={() => {
								draft.picked = draft.picked === o.key ? null : o.key;
								draft.assetID = null;
								draft.duelTargetID = null;
							}}
						>
							{o.label}
						</Chip>
					{/snippet}
					<!-- The host's own gains are the keeper's: a peer they introduce and leave unclaimed, one
					     they take from the centre, and the stakes they win in a duel. A rumor gives no asset. -->
					{#if o.key === 'introduce_peer'}
						<DemandHandBeside {plan} {plans} {players} gain="host_festivity/make/introduce_peer">
							{@render makeChip()}
						</DemandHandBeside>
					{:else if o.key === 'take_center_peer'}
						<DemandHandBeside {plan} {plans} {players} gain="host_festivity/make/take_center_peer">
							{@render makeChip()}
						</DemandHandBeside>
					{:else if o.key === 'challenge_duel'}
						<DemandHandBeside {plan} {plans} {players} gain="host_festivity/make/challenge_duel">
							{@render makeChip()}
						</DemandHandBeside>
					{:else}
						{@render makeChip()}
					{/if}
				{/each}
			</div>
			{#each MAKE_OPTS as o (o.key)}
				{const refused = $derived(makeRefusal(o.key))}
				{#if refused != null}<p class="choices-note muted">{o.label} — {refused}.</p>{/if}
			{/each}
		</FormField>
		{#if draft.picked === 'spread_rumor'}
			<RecordField>
				<label class="form-label">
					Rumor text
					<textarea rows={2} bind:value={draft.rumor} class="form-textarea" maxlength={TEXT_LIMITS.LONG_TEXT}
					></textarea>
				</label>
			</RecordField>
		{:else if draft.picked === 'introduce_peer'}
			<AssetCreationForm
				gameID={plan.game_id}
				assetType="peer"
				bind:name={draft.peerName}
				bind:marginalia={draft.peerMarginalia}
				disabled={busy}
				forOther={peerForOther}
			/>
		{:else if draft.picked === 'take_center_peer'}
			<CardPicker
				label="Peer to take from the center"
				items={centerPeerCandidates}
				{players}
				emptyMessage="No peers in the center."
				ownerLabel={(a) => (isDraftCard(a) ? "New to court — in nobody's retinue" : undefined)}
				showOwner
				selected={draft.assetID}
				onSelect={(id) => (draft.assetID = id)}
			/>
		{:else if draft.picked === 'challenge_duel'}
			<FormField label="Challenge">
				<PlayerChips
					players={duelTargets}
					isActive={(p) => draft.duelTargetID === p.id}
					isDisabled={(p) => refusalOf(fest, 'challenge_target', p.id) != null}
					onSelect={(p) => (draft.duelTargetID = draft.duelTargetID === p.id ? null : p.id)}
				/>
				{#each duelTargets as p (p.id)}
					{const refused = $derived(refusalOf(fest, 'challenge_target', p.id))}
					{#if refused != null}
						<p class="choices-note muted"><PlayerName {players} id={p.id} /> — {refused}.</p>
					{/if}
				{/each}
				{#if draft.duelTargetID != null && fest.acceptDuels.includes(draft.duelTargetID)}
					<p class="choices-note muted">This challenge must be accepted.</p>
				{/if}
			</FormField>
			<DuelTermsFields bind:duelType={draft.duelType} bind:place={draft.duelPlace} />
		{/if}
		{#if line}<ErrorText message={line} variant="panel" />{/if}
		<button class="action-btn primary" onclick={submitHostChoice} disabled={busy || !hostChoiceReady}>
			{busy ? '…' : `Take this Make (${remaining} left)`}
		</button>
	{/if}
</div>
