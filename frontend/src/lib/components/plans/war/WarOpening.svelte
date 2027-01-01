<!-- MakeWar/WarOpening.svelte
  What every war step opens with, under the step's heading (the order is ruled: "The war's
  screens", owner, 2027-01-01): "What can happen?" while the war is being fought, or that it is
  over; then the two sides; then the casus belli, so who is fighting comes before why. A step adds
  its peace terms, controls and lists below (MakeWarPanel).

  The sides are a set piece (DECISIONS "Inside a step"): a column of names either side of war's
  mark over "against". Nothing in them is pressed. A player who has surrendered says so under
  their name, which matters in a war that goes on without them.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import BarbuteMark from '#lib/components/shared/BarbuteMark.svelte';
	import type { Plan, Player, WarStateResponse } from '#lib/api/index.js';
	import Buffet from '../shared/Buffet.svelte';
	import QuotedText from '../shared/QuotedText.svelte';
	import { WAR_BUFFET } from '#lib/plans/buffets.js';

	let {
		war,
		plan,
		players,
	}: {
		/** Null until the war is read: the casus belli is on the plan and needs no war. */
		war: WarStateResponse | null;
		plan: Plan;
		players: Player[];
	} = $props();

	// What the war ended on, in words. The raw value ("surrender") is an
	// internal key; players read "a side surrendered".
	const END_REASON_TEXT: Record<string, string> = {
		surrender: 'a side surrendered',
		peace: 'peace was agreed',
	};

	// What the declarer wrote: the casus belli, shown as the quote the war is about.
	const notes = $derived((plan.preparation_notes ?? '').trim());

	const members = (side: 1 | 2) => war?.participants.filter((p) => p.side === side) ?? [];
</script>

<!-- A war rolls nothing, so there is no make or mar to preview: what it can bring is
     the cost of battle each row, surrender and peace. Only while it is still being fought;
     once it is over, that is what stands here. -->
{#if war?.status === 'active'}
	<Buffet tabs={WAR_BUFFET} />
{:else if war?.status === 'ended'}
	<p class="over">
		The war is over.
		{#if war.end_reason}({END_REASON_TEXT[war.end_reason] ?? war.end_reason}){/if}
		{#if war.ended_at_row != null}
			Ended on row {war.ended_at_row}.{/if}
	</p>
{/if}

{#if war}
	<div class="war-sides" role="group" aria-label="The two sides">
		{@render side(1)}
		<div class="versus">
			<BarbuteMark size={20} />
			<span class="against">against</span>
		</div>
		{@render side(2)}
	</div>
{/if}

<!-- The casus belli is what every step of the war is about, for as long as it lasts, and the
     step heading is drawn above this panel by the page. So it is the centred quote under a
     small label, like the decree and the rumor, never a finished line (which sits above
     the heading): owner ruling, 2026-11-30 (docs/style/components/play-steps.md "Play steps"). -->
{#if notes}
	<QuotedText text={notes}>
		{#snippet label()}<PlayerName {players} id={plan.preparer_id} />'s casus belli{/snippet}
	</QuotedText>
{/if}

{#snippet side(n: 1 | 2)}
	<div class="side" data-side={n}>
		{#each members(n) as m (m.player_id)}
			<div class="member">
				<span class="member-name"><PlayerName {players} id={m.player_id} label /></span>
				{#if m.surrendered_at_row != null}<span class="member-note">surrendered</span>{/if}
			</div>
		{:else}
			<span class="member-note">No one yet</span>
		{/each}
	</div>
{/snippet}

<style>
	.over {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* Two columns of equal width, so the mark stays on the middle of the screen however long a
	   name is. A long name wraps inside its column. */
	.war-sides {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		gap: var(--space-2);
		width: 100%;
		max-width: 360px;
		align-self: center;
	}
	.side,
	.member,
	.versus {
		display: flex;
		flex-direction: column;
		align-items: center;
		min-width: 0;
		text-align: center;
	}
	.side {
		gap: var(--space-2);
	}
	.member-name {
		font-size: var(--text-body);
		overflow-wrap: anywhere;
	}
	.member-note,
	.against {
		font-size: var(--text-label);
		color: var(--color-text-faint);
	}
	.versus {
		gap: var(--space-1);
		color: var(--color-danger);
	}
	.against {
		letter-spacing: 0.1em;
		text-transform: uppercase;
	}
</style>
