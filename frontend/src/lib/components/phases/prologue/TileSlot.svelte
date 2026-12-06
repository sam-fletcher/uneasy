<!-- TileSlot.svelte
  One card slot on a Prologue tile, in place of the card face (Round 2, §2c): the
  asset type as an icon, and the ranking track as plain small capitals (no box:
  the tile is the piece and the only box). For a TAKE the code is in the take blue
  and the holder's shape follows it, so it doesn't rest on colour alone.

  The weight is NOT drawn here: 4 bars × 2 slots × 12 tiles is 96 micro-bars per
  open sheet, a POW POW pair only fits a 3-up tile at the 440 column cap without
  them, and weight only matters when comparing two tiles, which is when you'd open
  one anyway.

  `state` is what claiming the tile WOULD do for the viewer:
    'steal'  the card is held by someone else, so the claim takes their asset
    'mine'   the viewer already holds it: the claim is a no-op for this slot, so it
             is dimmed and struck (dim alone is the CLAIMED signal in the grid, so a
             struck slot can sit on a tile that is still perfectly claimable)
    'fresh'  nobody holds it: the claim makes a new asset
  A claimed tile passes 'fresh' for both slots: both markings describe what claiming
  would do, and nobody can claim it.
-->
<script lang="ts">
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import '#lib/components/shared/trackCode.css';
	import type { Player } from '#lib/api/index.js';
	import { assetTypeFor, trackCode, type CardHoldState } from '#lib/prologue/choosing.js';

	interface Props {
		suit: string;
		state: CardHoldState;
		/** Whose asset a take would come out of. Drawn only for a take. */
		holder?: Pick<Player, 'display_name' | 'token_color' | 'seat_order'> | null;
	}

	// `state` is destructured to another name: a variable called `state` in scope
	// turns every `$state(…)` rune into a store subscription.
	const { suit, state: hold, holder = null }: Props = $props();
</script>

<span class="tile-slot" class:inert={hold === 'mine'}>
	<AssetTypeIcon type={assetTypeFor(suit)} size={13} />
	<span class="track-code" class:take={hold === 'steal'}>{trackCode(suit)}</span>
	{#if hold === 'steal' && holder}
		<PlayerShape player={holder} size={12} label={`held by ${holder.display_name}`} />
	{/if}
</span>

<style>
	.tile-slot {
		position: relative;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		flex: none;
		color: var(--color-text-secondary);
	}
	/* AssetTypeIcon paints itself --color-text; in a slot it takes the slot's own
	   ink in every state. */
	.tile-slot :global(.type-icon) {
		color: inherit;
		display: inline-flex;
	}
	.tile-slot.inert {
		opacity: 0.45;
	}
	/* A drawn rule, not `text-decoration: line-through`: half the slot is an inline
	   <svg> (AssetTypeIcon), an atomic inline-level box that CSS text decorations
	   are not painted over. */
	.tile-slot.inert::before {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		top: 50%;
		border-top: 1px solid currentColor;
		pointer-events: none;
	}
</style>
