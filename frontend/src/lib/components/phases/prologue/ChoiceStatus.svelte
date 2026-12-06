<!-- ChoiceStatus.svelte
  The first object in the choosing view, under the step heading: how many tiles
  are claimed so far, and how many of your three choices you still hold.

  It is a line and three pips, not a card. It used to be a bordered "turn card"
  that said whose turn it was ("bob is choosing", "Your turn") and held the one
  thing to do next; the step heading above it ("Waiting on bob" / "Your move", then
  "Choose a tile") now says both, and a fact is stated in words in one place
  (docs/STYLE_GUIDE.md, "The Prologue"). What is left is the two facts the
  heading doesn't carry: the table's count of tiles chosen, and yours.

  The pips are a tile in miniature (shared/choicePip.css): deep gold while a choice
  is held, hollow once it is spent. A spent one is still showing on the category
  header it was spent on.

  Three states, as before: on your move ("Claim one from any category"), watching,
  and just-claimed — a confirmation of what your claim actually did, in the success
  colour with a tick (a notice is a mark and coloured text, not a tinted box),
  which decays back on the parent's timer. It is the near half of the motion beat;
  the far half is the claimed tile pulsing where it sits, which the parent owns
  because only it knows the tile's node.
-->
<script module lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	/** What a just-committed claim produced, for the confirmation line. `made`
	 *  counts the assets the claim creates (the sheet's own asset, plus each
	 *  card nobody held); `takes` names what it pulled off other players.
	 *
	 *  The parent computes this *before* it reloads, since the whole point is
	 *  what changed — after the reload the taken asset is simply yours and the
	 *  fresh cards are simply held, with nothing left to say it just happened. */
	export interface JustClaimed {
		tileName: string;
		made: number;
		takes: { assetName: string | null; ownerID: number }[];
	}
</script>

<script lang="ts">
	import '#lib/components/shared/choicePip.css';
	import type { Player } from '#lib/api/index.js';

	interface Props {
		/** The roster, so a taken asset's former owner is drawn by <PlayerName>. */
		players: Player[];
		/** Tiles claimed so far at the whole table. */
		chosen: number;
		/** Tiles there are to claim: three per player. */
		total: number;
		isMyTurn: boolean;
		/** Choices the viewer still holds, 0–3; null for a viewer with no
		 *  player row (spectator), who holds none and gets no pips at all. */
		unspent: number | null;
		/** Set for a few seconds after the viewer's own claim commits, then
		 *  cleared by the parent — which is also what ends the pip's spend
		 *  animation, so the two beats start and stop together. */
		justClaimed?: JustClaimed | null;
	}

	let { players, chosen, total, isMyTurn, unspent, justClaimed = null }: Props = $props();

	const TOTAL_PIPS = 3;
	/** Clamped, not trusted: the server caps a player at three claims, but a
	 *  pip row that renders negative or spills past three would misstate the
	 *  one number this line exists to carry. */
	const held = $derived(unspent == null ? null : Math.min(Math.max(unspent, 0), TOTAL_PIPS));
	/** The pip the claim just spent: the first hollow one, i.e. the one that has
	 *  this instant stopped being solid. Only meaningful while the confirmation is up. */
	const spendingIndex = $derived(justClaimed != null && held != null ? held : -1);
</script>

<div class="choice-status" class:claimed={justClaimed != null}>
	{#if justClaimed}
		<!-- What the claim actually did, in the two verbs the rules use. The asset
		     names are <AssetName>, italic like every asset name in the app. One line,
		     clipped — the full story is in the chat log, which is where a player
		     goes to re-read it. -->
		<p class="status-line confirm">
			<svg class="tick" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
				<path d="M5 12.5l4.5 4.5L19 7.5" />
			</svg>
			<span class="confirm-text">
				Claimed {justClaimed.tileName} · {justClaimed.made === 1
					? 'made 1 asset'
					: `made ${justClaimed.made} assets`}<!--
				--><!-- Each take is its own span with a CSS margin, not a newline in the
				     markup: Svelte collapses the whitespace around an each block's
				     boundaries, which ran the previous clause's name straight into the
				     next separator.

				     The nameless fallback is "an asset", not "a card": what changes
				     hands is the asset — the card is the pointer to it. -->{#each justClaimed.takes as t, i (i)}<span
						class="take-clause"
					>
						· took {#if t.assetName}<AssetName name={t.assetName} />{:else}an asset{/if} from <PlayerName
							{players}
							id={t.ownerID}
						/>
					</span>{/each}
			</span>
		</p>
	{:else}
		<p class="status-line">
			{chosen} of {total} tiles chosen.{#if isMyTurn}{' '}Claim one from any category.{/if}
		</p>
	{/if}

	{#if held != null}
		<!-- Choices you still hold sit gold; a hollow one has moved down to a
		     category header. -->
		<span class="pips" role="img" aria-label={`${held} of ${TOTAL_PIPS} choices left`}>
			<!-- Keyed by position: a fixed run of pips, never reordered. -->
			{#each Array(TOTAL_PIPS) as _, i (i)}
				<span class="choice-pip" class:spent={i >= held} class:spending={i === spendingIndex}></span>
			{/each}
		</span>
	{/if}
</div>

<style>
	/* ONE HEIGHT IN EVERY STATE: two lines of the line's own type (3 × 14px = 42px,
	   at line-height 1.5). The line is one line when watching, two on your move
	   ("Claim one from any category." wraps at 375px) and one, clipped, for the
	   confirmation, so a fixed box is what keeps the list and the tiles under it
	   from jumping under the reader's thumb when the state changes — and a claim
	   changes it at exactly the moment they are looking at a tile. */
	.choice-status {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		height: calc(var(--text-small) * 3);
	}
	.status-line {
		flex: 1;
		min-width: 0;
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
		/* More than two lines would overflow the box, so it stops at two. */
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
	}
	/* One line, clipped, in the success colour: the tick and the colour say it
	   worked, and a notice is coloured text, not a box. */
	.status-line.confirm {
		-webkit-line-clamp: unset;
		line-clamp: unset;
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-success); /* copy-keeps: status */
	}
	.confirm-text {
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tick {
		flex: none;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.take-clause {
		margin-left: var(--space-1);
	}

	/* The pips themselves live in shared/choicePip.css — the category headers draw
	   the identical object when one is spent, and the spend animation is defined
	   there too, so both homes stay one object. */
	.pips {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		flex: none;
	}
</style>
