<!-- TileSlot.svelte
  One card slot on a Prologue tile, in place of the card face (Round 2, §2c): the
  asset type as an icon, and the ranking track as plain small capitals (no box:
  the tile is the piece and the only box). For a TAKE the code is in the take blue
  and the holder's shape follows it, so it doesn't rest on colour alone.

  The weight is NOT drawn here: 4 bars × 2 slots × 12 tiles is 96 micro-bars per
  open sheet, and weight only matters when comparing two tiles, which is when you'd open
  one anyway.

  `state` is what claiming the tile WOULD do for the viewer, this round (choosing.ts,
  slotOutcome):
    'take'   the card is held by someone else and has not moved this round, so the claim
             takes their asset
    'any'    the viewer already holds the card, or it was made or moved this round: the claim
             makes and takes nothing for this slot, and the viewer gains points on every track,
             with no asset. It is drawn as a short dash (NoAssetGlyph: a slot that brings no
             asset) in the asset icon's place, then the word ALL (it scores on every track), in the
             slot's own plain ink (owner rulings 2026-12-09 and 2026-12-10). It is not dimmed or struck as the viewer's own card
             used to be: dim alone is the CLAIMED signal in the grid, and ANY is worth having,
             not dead. A heart's slot reads ANY (its track is not chosen yet) and wears its Peer
             icon: the glyph, and the word, tell it from a slot with no asset (ALL).
    'make'   nobody holds it: the claim makes a new asset
  A claimed tile draws no slots at all: it says who claimed it in their place
  (owner, 2026-12-07), since both markings describe what claiming would do and
  nobody can claim it.
-->
<script lang="ts">
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import '#lib/components/shared/trackCode.css';
	import type { Player } from '#lib/api/index.js';
	import { ALL_CODE, assetTypeFor, trackCode, type SlotOutcome } from '#lib/prologue/choosing.js';

	interface Props {
		suit: string;
		state: SlotOutcome;
		/** Whose asset a take would come out of. Drawn only for a take. */
		holder?: Pick<Player, 'display_name' | 'token_color' | 'seat_order'> | null;
	}

	// `state` is destructured to another name: a variable called `state` in scope
	// turns every `$state(…)` rune into a store subscription.
	const { suit, state: hold, holder = null }: Props = $props();
</script>

<span class="tile-slot">
	{#if hold === 'any'}
		<NoAssetGlyph size={13} />
		<span class="track-code">{ALL_CODE}</span>
	{:else}
		<AssetTypeIcon type={assetTypeFor(suit)} size={13} />
		<!-- A heart that makes or takes reads ANY (trackCode('H')): the peer's track is its holder's
		     pick, made on the claim sheet. -->
		<span class="track-code" class:take={hold === 'take'}>{trackCode(suit)}</span>
	{/if}
	{#if hold === 'take' && holder}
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
	.tile-slot :global(.type-icon),
	.tile-slot :global(.no-asset-glyph) {
		color: inherit;
		display: inline-flex;
	}
</style>
