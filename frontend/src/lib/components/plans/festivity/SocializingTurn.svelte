<!-- Festivity/SocializingTurn.svelte
  The current player's own turn during socializing: roll-or-opt-out, then
  pick a make/mar option once the outcome is known. The make-option
  `challenge_duel` issues a duel challenge instead of going through
  /guest-choice (the festivity then surfaces a ChallengeBanner).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import '#lib/components/shared/actionButton.css';
	import Chip from '#lib/components/shared/Chip.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import { guestRoll, guestChoice, challengeDuel, type Asset, type Plan, type Player } from '#lib/api/index.js';
	import PlanDifficulty from '../shared/PlanDifficulty.svelte';
	import type { PlanContext } from '../types';
	import PlayerChips from '../PlayerChips.svelte';
	import CardPicker from '../CardPicker.svelte';
	import AssetCreationForm from '../../AssetCreationForm.svelte';
	import FormField from '../FormField.svelte';
	import DuelTermsFields from '../duel/DuelTermsFields.svelte';
	import { breakableAssets } from '../shared';
	import { destructionWarning } from '#lib/assets/assetRisk.js';
	import {
		MAKE_OPTS,
		GUEST_MAR_OPTS,
		challengeReady,
		centeredPeerCards,
		centeredPeerPick,
		isDraftCard,
		refusalOf,
		type FestRes,
	} from './options';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { sendingAll, useSavedPlanText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import SlotText from '#lib/components/shared/SlotText.svelte';
	import { afterFailedMove, isRefusal } from '#lib/plans/stepError.js';
	import { turnRollStatus } from '#lib/plans/festivityDraft.svelte.js';

	let {
		plan,
		fest,
		players,
		assets,
		currentPlayerID,
		myRollID,
		myEffectiveOutcome,
		ctx,
		blockedByOtherRoll,
		activeRollerID,
		hostMarOwedBy,
		onPlansChanged,
	}: {
		plan: Plan;
		fest: FestRes;
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		myRollID: number | null;
		myEffectiveOutcome: 'make' | 'mar' | null;
		/** The screen's context: the difficulty piece above the Roll button reads the host's esteem rank from it. */
		ctx: PlanContext;
		/** True while another guest's roll-and-choice is in progress — blocks acting. */
		blockedByOtherRoll: boolean;
		/** The guest whose roll-and-choice is in progress, for the "waiting on" note. */
		activeRollerID: number | null;
		/** Whoever plays the host's part while an insisted mar waits on their choice, or null.
		 *  The event pauses until it is chosen, so a guest can't roll or opt out meanwhile. */
		hostMarOwedBy: number | null;
		onPlansChanged: () => void;
	} = $props();

	// What stops a guest rolling or opting out right now (the server refuses both).
	const held = $derived(blockedByOtherRoll || hostMarOwedBy != null);

	// While another guest chooses, or the host an insisted mar, this screen is a copy of theirs, and a
	// fresh turn comes back after. So Roll and Opt out keep their busy state, and the line of an answer that
	// never came, outside the component (plans/moveStatus). A refusal speaks of the table as it was, and
	// goes with this one.
	const turn = $derived(`${plan.id}:${currentPlayerID}`);
	const actionBusy = $derived(turnRollStatus.busy(turn));
	let refusal = $state('');
	const actionError = $derived(refusal || turnRollStatus.line(turn));

	async function roll(choice: 'roll' | 'opt_out', failed: string) {
		const key = turn;
		if (!turnRollStatus.start(key)) return;
		refusal = '';
		try {
			await guestRoll(plan.id, choice);
			onPlansChanged();
		} catch (e) {
			const text = e instanceof Error ? e.message : failed;
			if (isRefusal(e)) refusal = text;
			else turnRollStatus.fail(key, text);
		} finally {
			turnRollStatus.end(key);
		}
	}

	let pickedChoice = $state<string | null>(null);
	// The typed words, saved on this device per plan (lib/savedText).
	const typed = (field: string) =>
		useSavedPlanText(
			() => ctx,
			() => `${plan.id}:turn:${field}`,
		);
	const rumorText = typed('rumor');
	const peerName = typed('name');
	const peerMarginalia = typed('marginalia');
	let pickedAssetID = $state<number | null>(null);
	let pickedMargID = $state<number | null>(null);
	let pickedDuelTargetID = $state<number | null>(null);
	// The duel's terms, named by a challenger as Propose Duel's preparation does.
	let pickedDuelType = $state<'arms' | 'wits'>('arms');
	const pickedDuelPlace = typed('duelplace');
	let pickerBusy = $state(false);
	let pickerError = $state('');

	// Everything at the centre of the party, drafts and real peers as one list —
	// a guest picks a peer, not a storage kind (see options.ts).
	const myCenterPeerCandidates = $derived(centeredPeerCards(fest, assets, plan.game_id));
	const myOwnPeers = $derived(
		currentPlayerID == null
			? []
			: assets.filter(
					(a) => a.owner_id === currentPlayerID && a.asset_type === 'peer' && !a.is_main_character && !a.is_destroyed,
				),
	);
	// The acting player's main character, if a break can land on it — the
	// break_self target. The breaker picks which marginalia to tear; a blank
	// main character offers the whole-asset row instead (breaking destroys it).
	const myMainCharacter = $derived(
		currentPlayerID == null
			? []
			: breakableAssets(assets.filter((a) => a.owner_id === currentPlayerID && a.is_main_character)),
	);
	const breakSelfWarn = $derived(destructionWarning(assets.find((a) => a.id === pickedAssetID)));
	const otherGuests = $derived(fest.guests.filter((id) => id !== currentPlayerID));

	// The server's refusal of an option for this player, or null when it stands.
	// Only "break yourself" and a challenge can be refused.
	function optionRefusal(key: string): string | null {
		if (key === 'break_self') return refusalOf(fest, 'break_self', currentPlayerID);
		if (key === 'challenge_duel') return refusalOf(fest, 'challenger', currentPlayerID);
		return null;
	}

	// A pick the server now refuses (a break with no main character left, a duel
	// that is no longer possible, a target with nothing to stake) is cleared rather
	// than left selected behind a grey chip. Writes only when stale.
	$effect(() => {
		const refusedChoice = pickedChoice != null && optionRefusal(pickedChoice) != null;
		const refusedTarget = pickedDuelTargetID != null && refusalOf(fest, 'challenge_target', pickedDuelTargetID) != null;
		untrack(() => {
			if (refusedChoice) pickedChoice = null;
			if (refusedTarget) pickedDuelTargetID = null;
		});
	});

	// Whether the picked option has all its required sub-input filled in.
	// Mirrors the per-choice checks in submitMyChoice so the Submit button
	// stays disabled until the work is done.
	const choiceReady = $derived.by(() => {
		if (!pickedChoice) return false;
		if (optionRefusal(pickedChoice) != null) return false;
		switch (pickedChoice) {
			case 'challenge_duel':
				return (
					challengeReady(pickedDuelTargetID, pickedDuelPlace.value) &&
					refusalOf(fest, 'challenge_target', pickedDuelTargetID) == null
				);
			case 'introduce_peer':
				return peerName.value.trim().length > 0 && peerMarginalia.value.trim().length > 0;
			case 'spread_rumor':
			case 'rumor_about_you':
				return rumorText.value.trim().length > 0;
			case 'take_center_peer':
			case 'disagreement':
				return pickedAssetID != null;
			case 'break_self':
				return pickedMargID != null;
			default:
				return true;
		}
	});

	// Reset picker when plan changes.
	let lastPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastPlanID) {
			lastPlanID = plan.id;
			pickedChoice = null;
			pickedAssetID = null;
			pickedMargID = null;
			pickedDuelTargetID = null;
			pickedDuelType = 'arms';
			pickerError = '';
		}
	});

	async function submitMyChoice() {
		if (pickerBusy || !pickedChoice) return;
		pickerBusy = true;
		pickerError = '';
		// A turn taken empties all four fields, whichever the option used.
		const sent = sendingAll(rumorText, peerName, peerMarginalia, pickedDuelPlace);
		try {
			if (myEffectiveOutcome === 'make' && pickedChoice === 'challenge_duel') {
				if (pickedDuelTargetID == null) {
					pickerError = 'Pick a target.';
					return;
				}
				if (!pickedDuelPlace.value.trim()) {
					pickerError = 'Describe the location of the duel.';
					return;
				}
				await challengeDuel(plan.id, pickedDuelTargetID, pickedDuelType, pickedDuelPlace.value.trim());
			} else {
				const body: {
					choice: string;
					rumor_text?: string;
					peer_name?: string;
					peer_marginalia?: string[];
					asset_id?: number;
					draft_id?: string;
					marginalia_id?: number;
				} = { choice: pickedChoice };
				if (pickedChoice === 'spread_rumor' || pickedChoice === 'rumor_about_you') {
					body.rumor_text = rumorText.value.trim();
				}
				if (pickedChoice === 'introduce_peer') {
					if (!peerName.value.trim() || !peerMarginalia.value.trim()) {
						pickerError = 'Name the new peer, with one marginalia.';
						return;
					}
					body.peer_name = peerName.value.trim();
					body.peer_marginalia = [peerMarginalia.value.trim()];
				}
				if (pickedChoice === 'disagreement') {
					if (pickedAssetID == null) {
						pickerError = 'Pick an asset.';
						return;
					}
					body.asset_id = pickedAssetID;
				}
				if (pickedChoice === 'take_center_peer') {
					if (pickedAssetID == null) {
						pickerError = 'Pick an asset.';
						return;
					}
					// A draft peer travels as draft_id; a real one as asset_id.
					const pick = centeredPeerPick(fest, pickedAssetID);
					if (pick == null) {
						pickerError = 'That peer is no longer available.';
						return;
					}
					Object.assign(body, pick);
				}
				if (pickedChoice === 'break_self') {
					if (pickedMargID == null) {
						pickerError = 'Pick a marginalia to tear.';
						return;
					}
					body.asset_id = pickedAssetID ?? undefined;
					body.marginalia_id = pickedMargID;
				}
				await guestChoice(plan.id, body);
			}
			pickedChoice = null;
			sent();
			pickedAssetID = null;
			// Cleared alongside pickedAssetID: 0 is the blank-asset sentinel, so a
			// stale value would read as a live pick rather than "nothing chosen".
			pickedMargID = null;
			pickedDuelTargetID = null;
			pickedDuelType = 'arms';
			onPlansChanged();
		} catch (e) {
			pickerError = e instanceof Error ? e.message : 'Could not submit choice.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			pickerBusy = false;
		}
	}
</script>

<div class="choices-section">
	{#if myRollID == null}
		<!-- How hard the roll is, for each guest, before their dice land. Every guest rolls against the host's
		     esteem rank (RULINGS, Host Festivity: the piece sits in each guest's roll step, above the Roll button). -->
		<PlanDifficulty {plan} {ctx} />
		{#if actionError}<ErrorText message={actionError} variant="panel" />{/if}
		{#if blockedByOtherRoll}
			<p class="choices-note muted">
				Waiting for <PlayerName {players} id={activeRollerID} /> to finish their roll…
			</p>
		{:else if hostMarOwedBy != null}
			<!-- RULINGS, Host Festivity: an insisted mar pauses the event until it is chosen. -->
			<p class="choices-note muted">
				A guest has insisted on a mar. The event waits for
				<PlayerName {players} id={hostMarOwedBy} /> to choose it before you roll or opt out.
			</p>
		{/if}
		<div class="step-actions">
			<button class="action-btn primary" onclick={() => roll('roll', 'Could not roll.')} disabled={actionBusy || held}>
				{actionBusy ? '…' : 'Roll'}
			</button>
			<button
				class="action-btn secondary"
				onclick={() => roll('opt_out', 'Could not opt out.')}
				disabled={actionBusy || held}
			>
				Opt out
			</button>
		</div>
		<!-- Until the dice land the roll is the open step and carries its own heading. -->
	{:else if myEffectiveOutcome != null}
		{const opts = $derived(myEffectiveOutcome === 'make' ? MAKE_OPTS : GUEST_MAR_OPTS)}
		{const slotIDs = $derived({ guest: currentPlayerID })}
		<p class="choices-header">
			<span class="outcome-{myEffectiveOutcome}">
				{myEffectiveOutcome === 'make' ? 'Make' : 'Mar'}
			</span> options
		</p>
		<FormField label="Pick one option">
			<div class="chip-row">
				{#each opts as o (o.key)}
					{const refused = $derived(optionRefusal(o.key))}
					<Chip
						selected={pickedChoice === o.key}
						class={refused != null ? 'unavailable' : undefined}
						disabled={refused != null}
						onclick={() => {
							pickedChoice = pickedChoice === o.key ? null : o.key;
							pickedAssetID = null;
							pickedMargID = null;
							pickedDuelTargetID = null;
						}}
					>
						<SlotText text={o.label} {players} ids={slotIDs} reader />
					</Chip>
				{/each}
			</div>
			{#each opts as o (o.key)}
				{const refused = $derived(optionRefusal(o.key))}
				{#if refused != null}<p class="choices-note muted">
						<SlotText text={o.label} {players} ids={slotIDs} reader /> — {refused}.
					</p>{/if}
			{/each}
		</FormField>

		{#if pickedChoice === 'spread_rumor' || pickedChoice === 'rumor_about_you'}
			<RecordField>
				<label class="form-label">
					Rumor text
					<textarea
						rows={2}
						bind:value={rumorText.value}
						class="form-textarea"
						maxlength={TEXT_LIMITS.LONG_TEXT}
						placeholder="What does the rumor say?"></textarea>
				</label>
			</RecordField>
		{:else if pickedChoice === 'introduce_peer'}
			<AssetCreationForm
				gameID={plan.game_id}
				assetType="peer"
				bind:name={peerName.value}
				bind:marginalia={peerMarginalia.value}
				disabled={pickerBusy}
			/>
		{:else if pickedChoice === 'take_center_peer'}
			<CardPicker
				label="Available peers at the event to add to your retinue"
				items={myCenterPeerCandidates}
				{players}
				emptyMessage="No peers looking for a retinue."
				ownerLabel={(a) => (isDraftCard(a) ? "New to court — in nobody's retinue" : undefined)}
				showOwner
				selected={pickedAssetID}
				onSelect={(id) => (pickedAssetID = id)}
			/>
		{:else if pickedChoice === 'disagreement'}
			<CardPicker
				label="Peer to set in the center"
				items={myOwnPeers}
				{players}
				emptyMessage="You have no peers to set in the center."
				selected={pickedAssetID}
				onSelect={(id) => (pickedAssetID = id)}
			/>
		{:else if pickedChoice === 'break_self'}
			<CardPicker
				label="Marginalia to tear on your main character"
				items={myMainCharacter}
				{players}
				emptyMessage="Your main character has nothing left to break."
				marginaliaMode
				selectedMarginaliaID={pickedMargID}
				selectedAssetID={pickedAssetID}
				onSelectMarginalia={(mID, parent) => {
					pickedMargID = mID;
					pickedAssetID = parent?.id ?? null;
				}}
			/>
			{#if breakSelfWarn}<Notice tone="warning">{breakSelfWarn}</Notice>{/if}
		{:else if pickedChoice === 'challenge_duel'}
			{const duelTargetPlayers = $derived(
				otherGuests
					.map((gid) => players.find((p) => p.id === gid))
					.filter((p): p is (typeof players)[number] => p != null),
			)}
			<FormField label="Challenge">
				<PlayerChips
					players={duelTargetPlayers}
					isActive={(p) => pickedDuelTargetID === p.id}
					isDisabled={(p) => refusalOf(fest, 'challenge_target', p.id) != null}
					onSelect={(p) => (pickedDuelTargetID = pickedDuelTargetID === p.id ? null : p.id)}
				/>
				{#each duelTargetPlayers as p (p.id)}
					{const refused = $derived(refusalOf(fest, 'challenge_target', p.id))}
					{#if refused != null}
						<p class="choices-note muted"><PlayerName {players} id={p.id} /> — {refused}.</p>
					{/if}
				{/each}
				{#if pickedDuelTargetID != null && fest.acceptDuels.includes(pickedDuelTargetID)}
					<p class="choices-note muted">This challenge must be accepted.</p>
				{/if}
			</FormField>
			<DuelTermsFields bind:duelType={pickedDuelType} bind:place={pickedDuelPlace.value} />
		{/if}

		{#if pickerError}<ErrorText message={pickerError} variant="panel" />{/if}
		<button class="action-btn primary" onclick={submitMyChoice} disabled={pickerBusy || !choiceReady}>
			{pickerBusy ? '…' : 'Submit choice'}
		</button>
	{/if}
</div>
