<!-- MakeWar/WarJoin.svelte
  The way into a war for a player who is not in it: chips that pick "Join otto", "Join Wren" or
  "Stay out", the pick's cost under them, and the main button that commits it. WarStatus draws it for a
  player outside the war; a watcher's copy of a war step draws it below the copy as the viewer's own
  optional move (round 16: "an optional move of your own", MakeWarPanel). It sends nothing until the
  main button is pressed. The rules of joining are in WarStatus's header and `lib/war/warText`.
-->
<script lang="ts">
	import SlotText from '#lib/components/shared/SlotText.svelte';
	import '#lib/components/shared/actionButton.css';
	import {
		joinWar,
		type Asset,
		type JoinPayment,
		type Plan,
		type Player,
		type WarStateResponse,
	} from '#lib/api/index.js';
	import Chip from '#lib/components/shared/Chip.svelte';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { assetsWithIntactMarginalia, ownerUnleveragedAssets } from '../shared';
	import { warStayOuts, stayOutOfWar } from '#lib/war/warStayOuts.js';
	import {
		joinChoices,
		joinOpponents,
		joinClosedLine,
		joinPaymentsClash,
		type JoinChoiceID,
	} from '#lib/war/warText.js';
	import BattleCostForm, { type BattleSubmission } from './BattleCostForm.svelte';

	let {
		war,
		plan,
		players,
		assets = [],
		currentPlayerID = null,
		begun,
		waitsOnSpoils = false,
		onChanged,
		rereadWar,
		setError,
	}: {
		war: WarStateResponse;
		plan: Plan;
		players: Player[];
		/** The viewer's assets are what a joiner pays with. */
		assets?: Asset[];
		/** The one who would join: the real viewer, never a player a copy is drawn as. */
		currentPlayerID?: number | null;
		/** The war has a row: its delay vote is over, so it is joined only in the cost of battle. */
		begun: boolean;
		/** Spoils are still to be taken, in this war or another: the join line says so. */
		waitsOnSpoils?: boolean;
		onChanged: () => Promise<void> | void;
		/** Reads the war and the assets again, after a move refused for what was sent (a 400). */
		rereadWar: () => void;
		setError: (msg: string) => void;
	} = $props();

	const planID = $derived(plan.id);
	let joinBusy = $state(false);

	// Per-session: has this player said they are staying out of this war? It
	// opens the chips with "Stay out" already picked, and swaps the cost and the
	// main button for the note. Picking a side afterwards undoes it on screen.
	const stayedOut = $derived($warStayOuts.has(planID));
	// Under way and outside the cost of battle: the Join chips are faint (the server
	// refuses the join, plan_make_war_join.go) and a line says when.
	const joinClosed = $derived(begun && !war.join_open);

	const choices = $derived(joinChoices(war, plan, begun));
	let pick = $state<JoinChoiceID | null>(null);
	const picked = $derived(pick ?? (stayedOut ? 'stay' : null));
	const chosen = $derived(choices.find((c) => c.id === picked) ?? null);
	const settledOut = $derived(picked === 'stay' && stayedOut);
	// The server says who owns too few assets for a side; picking it says why in place of the way in.
	const short = $derived(war.short_to_join.find((s) => s.player_id === currentPlayerID && s.side === chosen?.side));

	// Joining in the cost of battle is paying it: one payment against each opponent,
	// built here (not inside the forms, which an {#if} can unmount) and sent with the join.
	let selections = $state<Record<number, BattleSubmission | null>>({});
	const paying = $derived(begun && war.join_open && chosen?.side != null && !short);
	const payAgainst = $derived(chosen?.side != null && paying ? joinOpponents(war, chosen.side) : []);
	const myMarginaliaAssets = $derived(assetsWithIntactMarginalia(assets, currentPlayerID));
	const myUnleveraged = $derived(ownerUnleveragedAssets(assets, currentPlayerID));
	const picks = $derived(payAgainst.map((id) => selections[id] ?? null));
	const clash = $derived(joinPaymentsClash(picks));
	const payReady = $derived(picks.every((s) => s != null) && !clash);

	// What the other opponents' payments already leverage, so two forms don't offer one asset.
	function leverageElsewhere(id: number): Set<number> {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- local scratch built and returned inside a $derived/function, never mutated after it is read
		const out = new Set<number>();
		for (const other of payAgainst) {
			const s = selections[other];
			if (other !== id && s?.kind === 'battle' && s.choice === 'leverage_two') {
				out.add(s.asset_id_1);
				out.add(s.asset_id_2);
			}
		}
		return out;
	}

	function pickChip(id: JoinChoiceID) {
		pick = id;
		selections = {};
		// Staying out when the war can't be joined needs no button: it is the only live chip.
		// It commits nothing the server hears of: `stayOutOfWar` writes a per-session note
		// in a client store (lib/war/warStayOuts), so a tap here is not a commit on selection.
		if (id === 'stay' && joinClosed) stayOutOfWar(planID);
	}

	function toPayment(s: BattleSubmission): JoinPayment | null {
		if (s.kind !== 'battle') return null;
		return s.choice === 'break_asset'
			? { opponent_id: s.opponent_id, choice: 'break_asset', marginalia_id: s.marginalia_id }
			: { opponent_id: s.opponent_id, choice: 'leverage_two', asset_id_1: s.asset_id_1, asset_id_2: s.asset_id_2 };
	}

	async function commit() {
		if (joinBusy || chosen == null) return;
		if (chosen.side == null) {
			stayOutOfWar(planID);
			return;
		}
		if (paying && !payReady) return;
		joinBusy = true;
		setError('');
		try {
			const payments = picks.map((s) => (s ? toPayment(s) : null)).filter((p): p is JoinPayment => p != null);
			await joinWar(planID, chosen.side, paying ? payments : []);
			await onChanged();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Could not join war.');
			await afterFailedMove(e, rereadWar);
		} finally {
			joinBusy = false;
		}
	}
</script>

<div class="join">
	<p class="join-lede">You’re not in this war.</p>
	<div class="join-chips" role="group" aria-label="Your choice">
		{#each choices as c (c.id)}
			<!-- Outside the cost of battle only Stay out is live: the join chips are faint
			     (a disabled chip is, by chip.css) and the line below says when. -->
			<Chip
				selected={picked === c.id}
				disabled={joinBusy || (joinClosed && c.side != null)}
				onclick={() => pickChip(c.id)}
			>
				<!-- One span: a chip lays its children out as flex items with a gap, which would open a hole after "Join". -->
				<span><SlotText text={c.label} {players} /></span>
			</Chip>
		{/each}
	</div>
	{#if joinClosed}
		<p class="join-cost">{joinClosedLine(war, waitsOnSpoils)}</p>
		{#if settledOut}
			<p class="join-cost">You’re staying out of this war. You can still join while it lasts.</p>
		{/if}
	{:else if chosen}
		{#if settledOut}
			<p class="join-cost">You’re staying out of this war. You can still join while it lasts.</p>
		{:else if short}
			<p class="join-cost">{short.reason}</p>
		{:else}
			<p class="join-cost"><SlotText text={chosen.cost} {players} /></p>
			{#if currentPlayerID != null}
				{#each payAgainst as opp (opp)}
					<div
						class="join-pay"
						role="group"
						aria-label="Your payment against {players.find((p) => p.id === opp)?.display_name ?? 'an opponent'}"
					>
						<BattleCostForm
							mode="entry"
							opponents={[opp]}
							fixedOpponentID={opp}
							{players}
							payerID={currentPlayerID}
							marginaliaAssets={myMarginaliaAssets}
							unleveraged={myUnleveraged.filter((a) => !leverageElsewhere(opp).has(a.id))}
							allowPeace={false}
							allowSurrender={false}
							onChange={(s) => (selections[opp] = s)}
						/>
					</div>
				{/each}
			{/if}
			{#if clash}
				<p class="join-cost">Each payment needs its own note, or its own two assets.</p>
			{/if}
			<button
				type="button"
				class="action-btn primary join-main"
				onclick={commit}
				disabled={joinBusy || (paying && !payReady)}
			>
				{#if joinBusy}…{:else}<SlotText text={chosen.button} {players} />{/if}
			</button>
		{/if}
	{:else}
		<button type="button" class="action-btn primary join-main" disabled>Choose an option</button>
	{/if}
</div>

<style>
	/* The way in: a part of the step of its own, set off by the space its parent leaves. */
	.join {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.join-lede,
	.join-cost {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.5;
		color: var(--color-text-secondary);
	}
	.join-chips {
		display: flex;
		gap: var(--space-2);
	}
	/* Three chips share the row; a long name wraps inside its chip rather than
	   pushing the others off. */
	.join-chips :global(.chip) {
		flex: 1 1 0;
		min-width: 0;
		padding: 0 var(--space-1);
		text-align: center;
	}
	/* Full width, like the roll's. A width, not a stretch: the Play pane's centring margins would
	   cancel a stretch (shared/actionButton.css). */
	.join-main {
		width: 100%;
	}
	/* One payment per opponent, each its own form. */
	.join-pay {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
</style>
