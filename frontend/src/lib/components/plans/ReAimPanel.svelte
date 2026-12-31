<!-- ReAimPanel.svelte
  Shown INSTEAD of a plan's own resolve panel while the plan is paused because its
  prepare-time target is gone (resolution_data.reaim.owed — handler/plan_reaim.go).

  The book (p.12) lets a plan's target change at resolution "if the original intent
  no longer makes sense"; a destroyed peer, a rumor about an asset that no longer
  exists, a demand against a plan that has already resolved all qualify, so the
  change is forced. The preparer picks a replacement from the list the SERVER
  offers; everyone else sees what the table is waiting on.

  Nothing here decides what is valid. The options come from GET /plans/:id/reaim and
  the server accepts only a choice that matches one of them, so this component
  needs no per-rule logic beyond how to draw each plan type's kind of target:
    · Exchange Courtiers — a player, then one of their peers
    · Spread Rumors      — an asset
    · Make Demands       — another plan on the same row
-->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import EndsNote from './shared/EndsNote.svelte';
	import './planPanel.css';
	import '#lib/components/shared/actionButton.css';
	import {
		getReAim,
		reAimPlan,
		type Plan,
		type Player,
		type Asset,
		type DiceRoll,
		type ReAimOption,
		ApiError,
	} from '#lib/api/index.js';
	import ResolvingCard from './ResolvingCard.svelte';
	import PlayerChips from './PlayerChips.svelte';
	import CardPicker from './CardPicker.svelte';
	import FormField from './FormField.svelte';
	import ReAimPlanCard from './ReAimPlanCard.svelte';
	import { PLAN_SHORT, parseResolutionData } from './shared';
	import { isRefusal } from '#lib/plans/stepError.js';
	import { refresher } from '#lib/sync/refresher.js';

	interface Props {
		plan: Plan;
		plans: Plan[];
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		onPlansChanged: () => void;
		onRollCreated: (roll: DiceRoll) => void;
	}
	let { plan, plans, players, assets, currentPlayerID, onPlansChanged, onRollCreated }: Props = $props();

	const isPreparer = $derived(currentPlayerID != null && currentPlayerID === plan.preparer_id);
	const planName = $derived(PLAN_SHORT[plan.plan_type] ?? plan.plan_type);
	const reason = $derived(parseResolutionData(plan).reaim?.reason ?? '');

	// ── Options (server-authoritative) ────────────────────────────────────────
	// null until a read has landed. The panel is mounted once per plan (PlanPanel's {#key}), so what it
	// holds is never another plan's.
	let options = $state<ReAimOption[] | null>(null);
	let loadError = $state('');
	const offered = $derived(options ?? []);
	// Only the newest answer lands; a failed read leaves the choices as they were and is asked once more.
	const offers = refresher(
		() => getReAim(plan.id),
		(info) => {
			options = info.options;
			loadError = '';
			dropGonePicks();
		},
		(e) => {
			// Once choices are on screen a failed reread says nothing: they stay, the page has its own
			// connection notice, and the server still refuses a pick that is gone.
			if (options == null) loadError = e instanceof Error ? e.message : 'Could not load the choices.';
		},
	);
	onDestroy(() => offers.destroy());
	// Reads when the panel opens, and again whenever the page loads the plans, which is how a phone that was
	// away catches up: so each new plan object, not each new id. Keyed on the id's value it would not
	// (views_reconnect.spec.ts).
	$effect(() => {
		void plan;
		untrack(() => void offers.refresh());
	});

	// ── Selection ─────────────────────────────────────────────────────────────
	// One selected option at a time; the picker for each plan type narrows it.
	let pickedPlayerID = $state<number | null>(null);
	let pickedAssetID = $state<number | null>(null);
	let pickedPlanID = $state<number | null>(null);

	// Null unless the pick's card is on screen: the page can learn a thing is destroyed (its card goes) before
	// the offers are read again, and the button must not stay live for it.
	const picked = $derived.by((): ReAimOption | null => {
		if (assets.some((a) => a.id === pickedAssetID && a.is_destroyed)) return null;
		return (
			offered.find((o) =>
				plan.plan_type === 'make_demands'
					? o.target_plan_id != null && o.target_plan_id === pickedPlanID
					: plan.plan_type === 'exchange_courtiers'
						? o.target_asset_id != null && o.target_asset_id === pickedAssetID && o.target_player_id === pickedPlayerID
						: o.target_asset_id != null && o.target_asset_id === pickedAssetID,
			) ?? null
		);
	});

	// Exchange Courtiers: players who still have a peer to take, then their peers.
	const optionPlayers = $derived(players.filter((p) => offered.some((o) => o.target_player_id === p.id)));
	const peerChoices = $derived(
		assets.filter(
			(a) =>
				!a.is_destroyed && offered.some((o) => o.target_asset_id === a.id && o.target_player_id === pickedPlayerID),
		),
	);
	// Spread Rumors: every living asset the server offered.
	const assetChoices = $derived(
		assets.filter((a) => !a.is_destroyed && offered.some((o) => o.target_asset_id === a.id)),
	);
	// Make Demands: the offered plans, as readable cards.
	const planChoices = $derived(plans.filter((p) => offered.some((o) => o.target_plan_id === p.id)));

	/** A pick the new list no longer offers is let go, so it cannot come back ticked if it is offered again. */
	function dropGonePicks() {
		if (!picked) pickedAssetID = pickedPlanID = null;
		if (!optionPlayers.some((p) => p.id === pickedPlayerID)) pickedPlayerID = null;
	}

	let busy = $state(false);
	let error = $state('');
	async function submit() {
		if (!picked || busy) return;
		busy = true;
		error = '';
		try {
			const res = await reAimPlan(plan.id, picked);
			if (res.roll) onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not re-aim the plan.';
			// Turned down: the pick is gone, or the plan is no longer paused. The offers are this panel's own.
			// The table page loads itself after most refusals (#lib/api/tableBehind), but not after a 400, which
			// this route answers for a pick that is no longer offered (reaimBadPickMsg): the lists the offers
			// are drawn from may be stale.
			if (isRefusal(e)) void offers.refresh();
			if (e instanceof ApiError && e.status === 400) onPlansChanged();
		} finally {
			busy = false;
		}
	}
</script>

<ResolvingCard {plan} {players} error={error || loadError}>
	<div class="reaim plan-form">
		<p class="ft-prompt">{planName} has lost its mark.</p>
		{#if reason}<p class="choices-note">{reason}</p>{/if}

		{#if !isPreparer}
			<p class="choices-note">A plan may change its target when the original no longer makes sense.</p>
		{:else if options == null && !loadError}
			<p class="choices-note">Loading the choices…</p>
		{:else if options != null}
			<p class="ft-prompt">Choose a new target. The plan carries on from the top once you do.</p>

			{#if plan.plan_type === 'exchange_courtiers'}
				<FormField label="Target player">
					<PlayerChips
						players={optionPlayers}
						isActive={(p) => pickedPlayerID === p.id}
						onSelect={(p) => {
							pickedPlayerID = p.id;
							pickedAssetID = null;
						}}
					/>
				</FormField>
				{#if pickedPlayerID != null}
					<CardPicker
						label="Target peer"
						items={peerChoices}
						{players}
						emptyMessage="This player has no peers to exchange."
						selected={pickedAssetID}
						onSelect={(id) => (pickedAssetID = id)}
					/>
				{/if}
			{:else if plan.plan_type === 'spread_rumors'}
				<CardPicker
					label="The rumor is now about"
					items={assetChoices}
					{players}
					emptyMessage="Nothing is left to be the subject of a rumor."
					showOwner
					ownerVerb="held by"
					selected={pickedAssetID}
					onSelect={(id) => (pickedAssetID = id)}
				/>
			{:else if plan.plan_type === 'make_demands'}
				<FormField label="Demand against">
					<div class="option-list">
						{#each planChoices as p (p.id)}
							{const isPicked = $derived(pickedPlanID === p.id)}
							<ReAimPlanCard
								plan={p}
								{players}
								picked={isPicked}
								onPick={() => (pickedPlanID = isPicked ? null : p.id)}
							/>
						{/each}
					</div>
				</FormField>
			{/if}

			<button class="action-btn primary" onclick={submit} disabled={!picked || busy}>
				{busy ? '…' : 'Re-aim this plan'}
			</button>
			<EndsNote text="This ends the pause: the plan carries on from the top once you re-aim it." />
		{/if}
	</div>
</ResolvingCard>
