<!-- MakeWar/WarStatus.svelte
  The two sides, and the way in for a player who is not in the war.

  Each side is headed by its leader ("otto’s side") and lists its members as
  plain lines with their shapes; nothing in a list is pressed, so it has no box.

  Below them a player outside the war chooses in two moves, like aid or
  interfere in a roll. A chip picks one of "Join otto", "Join Wren" or "Stay
  out", the pick's cost appears under the chips, and the main button, labelled
  with what it will do ("Join otto’s side"), commits it. Nothing is sent by the
  chip, so the cost is always read before the join call is made. The chips use
  no meaning colour and the cost is ordinary secondary text.

  A war under way is joined only in the cost of battle, and joining there is
  paying it: under the pick is a payment against each opponent, built with
  BattleCostForm (the cost step's own picker), and the one button joins and pays
  (owner, 2026-11-30: DECISIONS "Screen anatomy", Out-of-turn actions). At any
  other time the two Join chips are faint and a line names the row it can be done.
  In the delay vote, joining is free and has no payment.

  "Stay out" is a note and sends nothing: the server doesn't know about it and
  the delay vote doesn't wait on it. It stays live, since the war can be joined
  while it lasts: after it the chips remain with "Stay out" picked, and picking
  a side starts a join as usual.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import SlotText from '$lib/components/shared/SlotText.svelte';
	import '$lib/components/shared/actionButton.css';
	import { joinWar, type Asset, type JoinPayment, type Plan, type Player, type WarStateResponse } from '$lib/api';
	import Chip from '$lib/components/shared/Chip.svelte';
	import Buffet from '../shared/Buffet.svelte';
	import { WAR_BUFFET } from '$lib/plans/buffets';
	import PlayerShape from '$lib/components/shared/PlayerShape.svelte';
	import { playerColor } from '$lib/playerColor';
	import { assetsWithIntactMarginalia, ownerUnleveragedAssets } from '../shared';
	import { warStayOuts, stayOutOfWar } from '$lib/warStayOuts';
	import {
		sideLeaderSlot, joinChoices, joinOpponents, joinClosedLine, joinPaymentsClash,
		type JoinChoiceID,
	} from '$lib/warText';
	import BattleCostForm, { type BattleSubmission } from './BattleCostForm.svelte';

	let {
		war, plan, players, assets = [], currentPlayerID = null, amParticipant, begun,
		settledInPlay = false, onChanged, setError,
	}: {
		war: WarStateResponse;
		plan: Plan;
		players: Player[];
		/** The viewer's assets are what a joiner pays with. */
		assets?: Asset[];
		currentPlayerID?: number | null;
		amParticipant: boolean;
		/** The war has a row: its delay vote is over, so it is joined only in the cost of battle. */
		begun: boolean;
		/** In a war's sheet while the play area is settling this war's cost: the way in
		 *  is there, and the sheet's pointer line says so. */
		settledInPlay?: boolean;
		onChanged: () => Promise<void> | void;
		setError: (msg: string) => void;
	} = $props();

	const planID = $derived(plan.id);
	let joinBusy = $state(false);

	// What the war ended on, in words. The raw value ("surrender") is an
	// internal key; players read "a side surrendered".
	const END_REASON_TEXT: Record<string, string> = {
		surrender: 'a side surrendered',
		peace: 'peace was agreed',
	};

	// A surrender's claims keep the row gated after the war has ended. The
	// claimant sees their own form (SurrenderClaims); everyone else sees whose
	// choice the table is waiting on.
	const othersClaims = $derived(
		war.status === 'ended'
			? war.open_claims.filter(c => c.claimant_id !== currentPlayerID)
			: [],
	);

	const sides = $derived(
		([1, 2] as const).map(side => ({
			side,
			label: `${sideLeaderSlot(side, plan)}’s side`,
			members: war.participants
				.filter(p => p.side === side)
				.map(p => ({ part: p, player: players.find(pl => pl.id === p.player_id) ?? null })),
		})),
	);

	// Per-session: has this player said they are staying out of this war? It
	// opens the chips with "Stay out" already picked, and swaps the cost and the
	// main button for the note. Picking a side afterwards undoes it on screen.
	const stayedOut = $derived($warStayOuts.has(planID));
	// Under way and outside the cost of battle: the Join chips are faint (the server
	// refuses the join, plan_make_war_join.go) and a line says when.
	const joinClosed = $derived(begun && !war.join_open);
	const showChoices = $derived(
		!amParticipant && war.status === 'active' && !(settledInPlay && war.join_open),
	);

	const choices = $derived(joinChoices(war, plan, begun));
	let pick = $state<JoinChoiceID | null>(null);
	const picked = $derived(pick ?? (stayedOut ? 'stay' : null));
	const chosen = $derived(choices.find(c => c.id === picked) ?? null);
	const settledOut = $derived(picked === 'stay' && stayedOut);

	// Joining in the cost of battle is paying it: one payment against each opponent,
	// built here (not inside the forms, which an {#if} can unmount) and sent with the join.
	let selections = $state<Record<number, BattleSubmission | null>>({});
	const paying = $derived(begun && war.join_open && chosen?.side != null);
	const payAgainst = $derived(chosen?.side != null && paying ? joinOpponents(war, chosen.side) : []);
	const myMarginaliaAssets = $derived(assetsWithIntactMarginalia(assets, currentPlayerID));
	const myUnleveraged = $derived(ownerUnleveragedAssets(assets, currentPlayerID));
	const picks = $derived(payAgainst.map(id => selections[id] ?? null));
	const clash = $derived(joinPaymentsClash(picks));
	const payReady = $derived(picks.every(s => s != null) && !clash);

	// What the other opponents' payments already leverage, so two forms don't offer one asset.
	function leverageElsewhere(id: number): Set<number> {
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
		// in a client store (lib/warStayOuts), so a tap here is not a commit on selection.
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
		joinBusy = true; setError('');
		try {
			const payments = picks.map(s => (s ? toPayment(s) : null)).filter((p): p is JoinPayment => p != null);
			await joinWar(planID, chosen.side, paying ? payments : []);
			await onChanged();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Could not join war.');
		} finally { joinBusy = false; }
	}
</script>

<div class="war-sides">
	<div class="sides-grid">
		{#each sides as s (s.side)}
			<div class="side" data-side={s.side}>
				<div class="side-label"><SlotText text={s.label} {players} /></div>
				{#if s.members.length === 0}
					<div class="member"><span class="member-note">No one yet</span></div>
				{:else}
					{#each s.members as m (m.part.player_id)}
						<div class="member">
							<span class="member-name"><PlayerName {players} id={m.part.player_id} label /></span>
							{#if m.part.surrendered_at_row != null}
								<span class="member-note">surrendered, row {m.part.surrendered_at_row}</span>
							{/if}
						</div>
					{/each}
				{/if}
			</div>
		{/each}
	</div>

	{#if showChoices}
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
				<p class="join-cost">{joinClosedLine(war)}</p>
				{#if settledOut}
					<p class="join-cost">You’re staying out of this war. You can still join while it lasts.</p>
				{/if}
			{:else if chosen}
				{#if settledOut}
					<p class="join-cost">You’re staying out of this war. You can still join while it lasts.</p>
				{:else}
					<p class="join-cost"><SlotText text={chosen.cost} {players} /></p>
					{#each payAgainst as opp (opp)}
						<div class="join-pay" role="group" aria-label="Your payment against {players.find(p => p.id === opp)?.display_name ?? 'an opponent'}">
							<BattleCostForm
								mode="entry"
								formKey={`${planID}-${opp}`}
								opponents={[opp]}
								fixedOpponentID={opp}
								{players}
								marginaliaAssets={myMarginaliaAssets}
								unleveraged={myUnleveraged.filter(a => !leverageElsewhere(opp).has(a.id))}
								allowPeace={false}
								allowSurrender={false}
								onChange={(s) => (selections[opp] = s)}
							/>
						</div>
					{/each}
					{#if clash}
						<p class="join-cost">Each payment needs its own note, or its own two assets.</p>
					{/if}
					<button type="button" class="action-btn primary join-main" onclick={commit}
						disabled={joinBusy || (paying && !payReady)}>
						{#if joinBusy}…{:else}<SlotText text={chosen.button} {players} />{/if}
					</button>
				{/if}
			{:else}
				<button type="button" class="action-btn primary join-main" disabled>Choose an option</button>
			{/if}
		</div>
	{/if}

	<!-- A war rolls nothing, so there is no make or mar to preview: what it can bring is
	     the cost of battle each row, surrender and peace. Only while it is still being fought. -->
	{#if war.status === 'active'}
		<Buffet tabs={WAR_BUFFET} />
	{/if}

	{#if war.status === 'ended'}
		<div class="ended">
			<p class="ended-line">
				The war is over.
				{#if war.end_reason}({END_REASON_TEXT[war.end_reason] ?? war.end_reason}){/if}
				{#if war.ended_at_row != null} Ended on row {war.ended_at_row}.{/if}
			</p>
			{#each othersClaims as c (c.id)}
				<p class="ended-line">
					<PlayerName {players} id={c.claimant_id} /> is choosing one of
					<PlayerName {players} id={c.surrendered_id} />'s assets to take.
				</p>
			{/each}
		</div>
	{/if}
</div>

<style>
	.war-sides {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}

	/* Two sides abreast, as in the mockup: each column is 150px at the narrowest
	   (a 344px column less the sheet's padding), enough for a shape and a name,
	   and a note wraps beneath its name. */
	.sides-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--space-4);
	}

	.side {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.side-label {
		padding-bottom: var(--space-1);
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}

	/* A member is a line, with a hairline above it. Nothing here is pressed. */
	.member {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-2);
		min-height: 2rem;
		padding: var(--space-1) 0;
		border-top: 1px solid var(--color-border);
		font-size: var(--text-small);
	}
	.member-name {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.member-note {
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}

	/* The way in: set off from the sides by space alone, since it is a different job
	   (a choice to make, not a list to read): sub-steps carry no rule between them. */
	.join {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding-top: var(--space-4);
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
	.join-main {
		align-self: stretch;
	}
	/* One payment per opponent, each its own form. */
	.join-pay {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}

	.ended {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.ended-line {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
