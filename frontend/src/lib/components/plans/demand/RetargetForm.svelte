<!-- Demand/RetargetForm.svelte
  The keep_or_change_target winner's form: keep this plan's target or re-aim it (a player
  and an asset; for a liaison, a player and the peer they bring). Both buttons finalize:
  "keep" is as much a decision as re-aiming, and the roll (or, for a duel or liaison, the
  plan's first step) is held open until one of them lands (see demandRetarget's doc).
-->
<script lang="ts">
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { demandRetarget, type Plan, type Player, type Asset } from '#lib/api/index.js';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import { parseLiaiseData } from '#lib/plans/resolutionData/liaise.js';
	import { liaisePeersOf, DEMAND_FORM_LABELS } from '../shared';
	import { retargetAssetLabel } from './retargetLabel';
	import PlayerChips from '../PlayerChips.svelte';
	import CardPicker from '../CardPicker.svelte';
	import FormField from '../FormField.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { OverlayScene } from './overlayScene';

	let {
		plan,
		players,
		assets,
		scene,
		onPlansChanged,
	}: {
		plan: Plan;
		players: Player[];
		assets: Asset[];
		scene: OverlayScene;
		/** Reads the plans and assets again, after a move refused for what was sent (a 400). */
		onPlansChanged: () => void;
	} = $props();

	let retargetPlayerID = $state<number | null>(null);
	let retargetAssetID = $state<number | null>(null);
	// A liaison is a meeting between two specific peers, so a re-aim also names the
	// new partner's. It starts as the current partner's, and clears when the partner changes.
	let retargetPeerID = $state<number | null>(null);
	let retargetBusy = $state(false);
	let retargetError = $state('');

	// Initialize retarget pickers to current values when the plan changes.
	let lastRetargetPlanID = $state<number | null>(null);
	$effect(() => {
		if (plan.id !== lastRetargetPlanID) {
			lastRetargetPlanID = plan.id;
			retargetPlayerID = plan.target_player_id;
			retargetAssetID = plan.target_asset_id;
			retargetPeerID = parseLiaiseData(plan).partner_peer_id ?? null;
		}
	});

	const isLiaise = $derived(plan.plan_type === 'clandestinely_liaise');
	// These lists repeat the server's aim rules so the page offers only what it accepts. The authority is
	// each plan's ValidatePreparation (judged with the preparer as the player: mdJudgeAim) and, for
	// Exchange Courtiers, `ecHandler.ValidatePreparation` / `ReAimOptions`; change them together.
	const isCourtiers = $derived(plan.plan_type === 'exchange_courtiers');
	const isDuel = $derived(plan.plan_type === 'propose_duel');
	// The winner reads "you" and "your"; a watcher's copy of their screen names them (design
	// principle 10).
	const readerID = useReader();
	const winnerID = $derived(scene.winners.keep_or_change_target ?? null);
	const asYou = $derived(winnerID != null && readerID() === winnerID);

	/** Who a liaison, an exchange or a duel can be aimed at: anyone but the preparer. The page offers what
	 *  the server's validation accepts, judged from the preparer's seat, so the winner may name themselves
	 *  and never the preparer where the preparer couldn't (design principle 9, "Who a step may be aimed
	 *  at"; owner, 2026-12-19). A rumor's aim is an asset, and the preparer may aim it at their own. */
	const liaisePartnerChoices = $derived(players.filter((p) => p.id !== plan.preparer_id));
	const playerChoices = $derived(isLiaise || isCourtiers || isDuel ? liaisePartnerChoices : players);
	const noPeerToBring = (p: Player) => liaisePeersOf(assets, p.id).length === 0;
	// Why a liaison can only be kept, when it can: mirrors the server's mdLiaiseReaimAllowed.
	const NOT_RESOLVING_REASON = 'This liaison can be re-aimed once it is resolving; until then it can only be kept.';
	// The reason is a key, not a sentence: one of the two names the preparer, so the markup writes it.
	const liaiseReaimBlocked = $derived.by((): 'not_resolving' | 'peer_gone' | null => {
		if (!isLiaise) return null;
		if (plan.status !== 'resolving') return 'not_resolving';
		const mine = parseLiaiseData(plan).preparer_peer_id;
		if (mine == null || !liaisePeersOf(assets, plan.preparer_id).some((a) => a.id === mine)) {
			return 'peer_gone';
		}
		return null;
	});
	const unavailablePartners = $derived(isLiaise || isCourtiers ? liaisePartnerChoices.filter(noPeerToBring) : []);
	const retargetPeers = $derived(isLiaise && retargetPlayerID != null ? liaisePeersOf(assets, retargetPlayerID) : []);

	// Filter the asset picker by the currently-chosen target player. If no
	// player is chosen the asset list is hidden (re-aiming to a null player
	// means clearing the target entirely).
	// An exchange angles for one of the player's peers; a duel has no asset in its aim.
	const retargetCandidateAssets = $derived(
		retargetPlayerID == null
			? []
			: assets.filter(
					(a) => a.owner_id === retargetPlayerID && !a.is_destroyed && (!isCourtiers || a.asset_type === 'peer'),
				),
	);

	// A picked card can leave (destroyed, or moved to someone else), and what is sent is what the
	// picker still shows. With no player chosen there is no picker, and the plan's own asset stands.
	const pickedAssetID = $derived(
		retargetPlayerID == null || retargetCandidateAssets.some((a) => a.id === retargetAssetID) ? retargetAssetID : null,
	);
	const pickedPeerID = $derived(retargetPeers.some((a) => a.id === retargetPeerID) ? retargetPeerID : null);

	function selectRetargetPlayer(p: Player) {
		retargetError = '';
		if (retargetPlayerID === p.id) {
			retargetPlayerID = null;
			retargetAssetID = null;
			retargetPeerID = null;
		} else {
			retargetPlayerID = p.id;
			retargetPeerID =
				p.id === parseLiaiseData(plan).partner_id ? (parseLiaiseData(plan).partner_peer_id ?? null) : null;
			// Clear asset on player change unless it already belongs to them.
			if (retargetAssetID != null) {
				const a = assets.find((x) => x.id === retargetAssetID);
				if (!a || a.owner_id !== p.id) retargetAssetID = null;
			}
		}
	}

	// Both branches finalize: "keep" is as much a decision as re-aiming, and the
	// roll is held open until one of them lands (see demandRetarget's doc).
	async function submitRetarget(keep: boolean) {
		if (retargetBusy) return;
		retargetBusy = true;
		retargetError = '';
		try {
			await demandRetarget(
				plan.id,
				keep
					? { keep: true }
					: isLiaise
						? { target_player_id: retargetPlayerID, partner_peer_id: pickedPeerID }
						: { target_player_id: retargetPlayerID, target_asset_id: pickedAssetID },
			);
		} catch (e) {
			retargetError = e instanceof Error ? e.message : 'Could not settle this plan’s target.';
			// A refusal can mean this page missed the move that settled the aim.
			await afterFailedMove(e, onPlansChanged);
		} finally {
			retargetBusy = false;
		}
	}
</script>

<div class="demand-form">
	<p class="choices-header">{DEMAND_FORM_LABELS.keep_or_change_target}</p>
	{#if scene.retargetFinalized}
		<p class="choices-note">
			{#if asYou}You've{:else}<PlayerName {players} id={winnerID} /> has{/if} settled where this plan is aimed{#if scene.retargetHoldsRoll}{' '}—
				the roll is no longer held for <PlayerName {players} id={winnerID} reader />{/if}. You may still adjust it until {scene.targetRolls
				? 'the dice land'
				: 'the plan begins'}.
		</p>
	{:else}
		<p class="choices-note">
			Keeping the target is as much <PlayerName {players} id={winnerID} reader possessive /> call as re-aiming it — but the
			table needs to hear which{#if scene.retargetHoldsRoll}, so the roll waits on <PlayerName
					{players}
					id={winnerID}
					reader
				/>{:else if scene.retargetHoldsPlan}, so the plan waits on <PlayerName {players} id={winnerID} reader /> before its
				first step{:else if asYou}{' '}you choose{:else}{' '}<PlayerName {players} id={winnerID} /> chooses{/if}.
		</p>
	{/if}
	{#if retargetError}<ErrorText message={retargetError} variant="panel" />{/if}
	<FormField label={isLiaise ? 'Who they meet' : 'Target player'}>
		<PlayerChips
			players={playerChoices}
			isActive={(p) => retargetPlayerID === p.id}
			isDisabled={isLiaise || isCourtiers ? noPeerToBring : undefined}
			onSelect={selectRetargetPlayer}
		/>
	</FormField>
	{#if liaiseReaimBlocked}
		<p class="choices-note">
			{#if liaiseReaimBlocked === 'not_resolving'}
				{NOT_RESOLVING_REASON}
			{:else}
				<PlayerName {players} id={plan.preparer_id} />'s own meeting peer is gone, so this liaison can only be kept.
			{/if}
		</p>
	{/if}
	{#each unavailablePartners as p (p.id)}
		<p class="choices-note muted">
			<PlayerName player={p} /> is unavailable: they have no peer left to {isCourtiers
				? 'angle for'
				: 'bring to the meeting'}.
		</p>
	{/each}

	{#if isLiaise}
		{#if retargetPlayerID != null}
			{#snippet peerLabel()}The peer <PlayerName {players} id={retargetPlayerID} /> brings{/snippet}
			<CardPicker
				label={peerLabel}
				items={retargetPeers}
				{players}
				emptyMessage="This player has no peer to bring."
				selected={pickedPeerID}
				onSelect={(id) => (retargetPeerID = id)}
			/>
		{/if}
	{:else if retargetPlayerID != null && !isDuel}
		<CardPicker
			label={retargetAssetLabel(plan.plan_type)}
			items={retargetCandidateAssets}
			{players}
			emptyMessage="This player has no intact assets."
			selected={pickedAssetID}
			onSelect={(id) => (retargetAssetID = id)}
		/>
	{/if}

	<div class="step-actions stacking">
		<button
			class="action-btn primary"
			onclick={() => submitRetarget(false)}
			disabled={retargetBusy ||
				(isLiaise && (liaiseReaimBlocked != null || retargetPlayerID == null || pickedPeerID == null))}
		>
			{retargetBusy ? '…' : 'Re-aim this plan'}
		</button>
		<button class="action-btn secondary" onclick={() => submitRetarget(true)} disabled={retargetBusy}>
			{retargetBusy ? '…' : 'Keep the current target'}
		</button>
	</div>
	<EndsNote
		show={!scene.retargetFinalized && (scene.retargetHoldsRoll || scene.retargetHoldsPlan)}
		text={scene.retargetHoldsRoll
			? 'Submitting releases your hold on the roll. You can still adjust the target until the dice land.'
			: 'Submitting releases your hold: the plan can begin its first step.'}
	/>
</div>
