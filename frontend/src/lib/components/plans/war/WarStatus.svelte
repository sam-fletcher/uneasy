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
  The way in itself is `WarJoin`, drawn here for a player outside the war and, inside a watcher's copy,
  below it as the viewer's own optional move (MakeWarPanel).
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import SlotText from '#lib/components/shared/SlotText.svelte';
	import type { Asset, Plan, Player, WarStateResponse } from '#lib/api/index.js';
	import Buffet from '../shared/Buffet.svelte';
	import { WAR_BUFFET } from '#lib/plans/buffets.js';
	import { sideLeaderSlot } from '#lib/war/warText.js';
	import WarJoin from './WarJoin.svelte';

	let {
		war,
		plan,
		players,
		assets = [],
		currentPlayerID = null,
		amParticipant,
		begun,
		settledInPlay = false,
		onChanged,
		rereadWar,
		setError,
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
		/** Reads the war and the assets again, after a move refused for what was sent (a 400). */
		rereadWar: () => void;
		setError: (msg: string) => void;
	} = $props();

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
		war.status === 'ended' ? war.open_claims.filter((c) => c.claimant_id !== currentPlayerID) : [],
	);

	const sides = $derived(
		([1, 2] as const).map((side) => ({
			side,
			label: `${sideLeaderSlot(side, plan)}’s side`,
			members: war.participants
				.filter((p) => p.side === side)
				.map((p) => ({ part: p, player: players.find((pl) => pl.id === p.player_id) ?? null })),
		})),
	);

	// A player outside the war is offered the way in (WarJoin), except in a war's sheet while the play
	// area is settling its cost, where the way in is.
	const showChoices = $derived(!amParticipant && war.status === 'active' && !(settledInPlay && war.join_open));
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
		<WarJoin {war} {plan} {players} {assets} {currentPlayerID} {begun} {onChanged} {rereadWar} {setError} />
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
				{#if war.ended_at_row != null}
					Ended on row {war.ended_at_row}.{/if}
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
	   (the 344px content box of a 360 screen, less the sheet's padding), enough for a
	   shape and a name,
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
