<!--
  ClaimRow.svelte — a Prologue claim's shut row in the chat: who claimed which tile, and how many
  assets it made and took (decisions/the-prologues-chat.md, owner, 2026-12-27). A disclosure row
  (tapRow.css), like a span's header: the only part of the claim that is pressed, 44px, a hairline
  under it, and the caret saying it expands in place. The counts and the caret stay when it is open.

      [shape] name   [glyph] Tile name              2 made, 1 taken  [caret]

  It carries no blue dot and no time: the "N new" line says where the new part starts, and a tap
  here folds it. A long name sends the tile to a second line, and the counts stay at the right.

  A screen reader hears the whole row ("alice claimed Underground: 2 made, 1 taken"), so the words
  "Took … from" inside and the colours outside are never the only signal. Extra attributes
  (data-post-id, aria-controls, onclick) pass to the <button>.
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import type { Player } from '#lib/api/index.js';
	import { claimCounts, claimRowLabel, type Claim } from '#lib/chat/prologueClaim.js';
	import LogMark from '#lib/components/LogMark.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';

	interface Props extends Omit<HTMLButtonAttributes, 'children' | 'type'> {
		claim: Claim;
		players: Player[];
		expanded: boolean;
	}

	const { claim, players, expanded, class: extra, ...rest }: Props = $props();
</script>

<button
	type="button"
	class={['tap-row', 'claim-row', extra]}
	aria-expanded={expanded}
	aria-label={claimRowLabel(claim)}
	{...rest}
>
	<span class="claim-words">
		<PlayerName {players} id={claim.playerID} name={claim.playerName} label />
		<span class="claim-tile">
			<span class="claim-glyph" aria-hidden="true">
				<LogMark family={claim.glyph} />
			</span>
			<span>{claim.tile}</span>
		</span>
	</span>
	<span class="claim-counts">{claimCounts(claim)}</span>
	<RowMark kind="caret" open={expanded} />
</button>

<style>
	.claim-row {
		font-size: var(--text-body);
		color: var(--color-text);
	}

	/* The name, then the tile: one line where they fit, two where the name is long. */
	.claim-words {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		column-gap: var(--space-2);
	}

	/* The tile's glyph and name are one unit, so they drop to the next line together. Deep gold:
	   what came from the tile. It lines up with the player's name by its words, the glyph centred
	   on them, as a labelled player name does with its shape (inlineText.css). */
	.claim-tile {
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-1);
		min-width: 0;
		color: var(--color-text-gold);
		overflow-wrap: anywhere;
	}
	.claim-glyph {
		display: flex;
		align-self: center;
		flex: none;
		width: 16px;
		height: 16px;
	}

	.claim-counts {
		flex: none;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		white-space: nowrap;
	}
</style>
