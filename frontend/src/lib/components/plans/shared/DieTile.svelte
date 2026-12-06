<!--
  plans/shared/DieTile.svelte — one die on the table.

  A die is a game piece, so it is a small square tile: the piece corner, the
  raised surface, and a neutral line of text inside. Its EDGE is the owner's
  colour, which is how you tell whose die it is (the group it stands in, "For"
  or "Against", says which side it is on). Dice carry no player shape for now,
  and the log names whoever committed each one, so a colour-blind player can
  still find out.

  The duel's bouts screen is the exception, and it opts in with `status`: there
  each column already names the owner, so the die's colour says where it stands
  instead (Round 11): a white edge in play, green won, red lost, grey tied. The
  status tile is the compact one, 32px with a 2px edge, because a played row
  carries a word under it. The word is the caller's, in the same colour, so the
  colour is never the only signal. A tile with no `status` is unchanged.

  Before it is rolled it shows the die mark (the house mark, in place of the
  emoji it used to be); after, its face. A die that isn't counting is not
  faded (a fade would take its number under the contrast floor): a cancelled
  die has a dashed edge and a struck-through face, and one that repeats a face
  already counted has a dashed edge and faint text. The accessible name says
  the same in words.
-->
<script lang="ts">
	import DieMark from '#lib/components/shared/DieMark.svelte';
	import CallArrow from '#lib/components/shared/CallArrow.svelte';

	interface Props {
		/** The face showing, or null while the die has not been rolled. */
		face: number | null;
		/** The owner's colour: the tile's edge. Not needed with `status`, which colours it. */
		color?: string;
		/** Opt in to the bouts screen's tile: compact, its edge the state's colour. */
		status?: 'play' | 'won' | 'lost' | 'tied';
		/** With `status`: the call that opened this die's bout; an arrow stands in for the face. */
		call?: 'high' | 'low' | null;
		/** Whose die, and why it counts or doesn't: the tile's accessible name. */
		label: string;
		/** Cancelled by an interfering die. */
		cancelled?: boolean;
		/** A repeat of a face already counted, so it adds nothing to the score. */
		duplicate?: boolean;
	}

	const { face, color, status, call = null, label, cancelled = false, duplicate = false }: Props = $props();
</script>

<span
	class="die-tile"
	class:cancelled
	class:duplicate
	class:compact={status != null}
	data-status={status}
	style:border-color={status == null ? color : undefined}
	role="img"
	aria-label={label}
	title={label}
>
	{#if call != null}
		<CallArrow {call} size={18} />
	{:else if face == null}
		<DieMark size={status == null ? 20 : 16} />
	{:else}
		<span class="face">{face}</span>
	{/if}
</span>

<style>
	.die-tile {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		box-sizing: border-box;
		width: var(--size-tap);
		height: var(--size-tap);
		border: 1px solid;
		border-radius: var(--radius-piece);
		background: var(--color-surface);
		color: var(--color-text-faint);
	}
	/* A rolled die reads as a number, the one place a value is bold. */
	.face {
		font-size: var(--text-body);
		font-weight: 600;
		color: var(--color-text);
	}
	/* THE BOUTS SCREEN'S TILE (opt-in through `status`): 32px, a 2px edge, and the edge
	   and the face take the state's colour. Tied is solid, not dashed: a tied die still
	   counts, for the next bout's winner. */
	.die-tile.compact {
		width: 32px;
		height: 32px;
		border-width: 2px;
		color: var(--color-text);
		border-color: var(--color-text);
	}
	.die-tile.compact .face {
		color: inherit;
	}
	.die-tile.compact[data-status='won'] {
		color: var(--color-success);
		border-color: var(--color-success);
	} /* copy-keeps: status */
	.die-tile.compact[data-status='lost'] {
		color: var(--color-danger);
		border-color: var(--color-danger);
	} /* copy-keeps: status */
	.die-tile.compact[data-status='tied'] {
		color: var(--color-text-faint);
		border-color: var(--color-text-faint);
	}

	.die-tile.cancelled {
		border-style: dashed;
	}
	.die-tile.cancelled .face {
		text-decoration: line-through;
		color: var(--color-text-faint);
	}
	.die-tile.duplicate {
		border-style: dashed;
	}
	.die-tile.duplicate .face {
		color: var(--color-text-faint);
	}
</style>
