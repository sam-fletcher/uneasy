<!--
  RankChip.svelte — a player's rank on one track: their shape, the track's code and the
  rank (`▲ POW 2`). The one way to show a rank (round 20, 2026-12-02), so a reader never
  meets Rank beside a second number. The difficulty piece draws it where the rank stops;
  later it replaces the Retinue's rank strip and the duel's stake line.

  It is a MARK, not a control, and it is drawn as the owner's board has it: a hairline
  pill in the player's colour on the page, the code in secondary text, the rank in the
  player's colour. Colour is the chip's PLAYER's, never the viewer's, and the shape
  beside it is the half a colour-blind reader can use. The pill shape is chip.css's, but
  it takes none of its control look: no raised fill, no neutral border, no hover.
-->
<script lang="ts">
	import type { Player, RankingCategory } from '#lib/api/index.js';
	import { playerColor } from '#lib/players/playerColor.js';
	import { codeForTrack } from '#lib/prologue/choosing.js';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';

	interface Props {
		players: Player[];
		/** Whose rank. A player the roster doesn't hold draws in grey, without a shape. */
		playerID: number | null;
		category: RankingCategory;
		rank: number;
		/** The compact chip for a closed picker row. */
		small?: boolean;
	}

	const { players, playerID, category, rank, small = false }: Props = $props();

	const player = $derived(players.find((p) => p.id === playerID) ?? null);
	const code = $derived(codeForTrack(category));
	const label = $derived(`${player ? `${player.display_name}, ` : ''}${category} rank ${rank}`);
</script>

<span
	class={['rank-chip', small && 'small']}
	style:--rank-chip-color={player ? playerColor(player) : 'var(--player-unknown)'}
	role="img"
	aria-label={label}
>
	{#if player}<PlayerShape {player} />{/if}<span class="rank-chip-code">{code}</span><span class="rank-chip-rank">
		{rank}
	</span>
</span>

<style>
	.rank-chip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		box-sizing: border-box;
		height: 26px;
		padding: 0 var(--space-2);
		border: 1px solid var(--rank-chip-color);
		border-radius: var(--radius-chip);
		background: var(--color-bg);
		font-size: var(--text-small);
		white-space: nowrap;
	}
	.rank-chip.small {
		height: 22px;
		font-size: var(--text-label);
	}
	.rank-chip-code {
		letter-spacing: 0.06em;
		color: var(--color-text-secondary);
	}
	.rank-chip-rank {
		font-weight: 600;
		color: var(--rank-chip-color);
	}
</style>
