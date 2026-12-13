<!-- PrologueHelp.svelte
  The body of the Prologue's local help disclosure, "How the Prologue works", on the choosing screen
  in all three rounds, for the claimants and for a watcher's copy alike. What the Prologue is for, then
  four short rules (rounds, assets, what a claim can do with a shared asset, ranks), a legend of which
  asset counts toward which track, an aside on writing, and a last line pointing at the player row with a
  picture of the viewer's own chip (the one line kept for the app, not the choice of a tile: a playtester
  never found their retinue).

  WORDING: the owner's, 2026-12-12 (DECISIONS "Points replace ANY: the screens", the help's second
  rewrite). It replaced the rewrite of 2026-12-10 after an audit for brevity: a player should get the gist by
  scanning. So each paragraph opens on a gold lead-in that names its rule ("Three rounds:", "Three
  assets:"), and reading the gold alone is the outline; gold stays on the lead-ins only, never on words
  inside a sentence, where it would compete with them. A line stays only if a player would choose a tile
  differently or with more confidence having read it (DECISIONS "No text explains a procedure the app
  walks a player through"), so nothing the screens already say: the status line says to claim from any
  category, the claim sheet asks for a take's marginalia, the blocked "+" says why room is kept, and
  Closing asks for the main character's name and every asset's marginalia when they are due. It explains
  no number a screen shows bar the one below, and never mentions lateness (a rule that works best
  unwatched). The tie rule stays with the line under the board.

  The one number is what a player taken from scores on every track (RULINGS "Points replace the ANY
  bidding", 2026-12-11), read from the values file (pointsValues.ts), so tuning it edits this line too.

  The rules it states are house rules (DECISIONS "Simultaneous Prologue rounds", the server's
  game/prologue_slots.go and game/prologue_points.go): three rounds; make, take or no asset per shared
  asset; takes only from earlier rounds; the tile's own asset has no card, so is never takeable (RULINGS
  "Prologue"); a peer's track picked by whoever gains it (RULINGS "Prologue", 2026-12-10), which is why
  the legend's peer row reads "your choice".

  POW, KNO, EST and ANY are game symbols, always in the code styling the tile slots use (.track-code),
  never plain capitals in a sentence. "Rank" means only a position on a track. A tile's two card assets
  are "shared", never "linked" (owner, 2026-12-11: players should never need the word).
-->
<script lang="ts">
	import '#lib/components/shared/trackCode.css';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import { SUIT_MEANINGS, assetTypeFor } from '#lib/prologue/choosing.js';
	import { POINTS_VALUES, type PointsValues } from '#lib/prologue/pointsValues.js';
	import PlayerChipPicture from '#lib/components/shared/PlayerChipPicture.svelte';
	import type { Player } from '#lib/api/index.js';

	// The values the one number is read from: the shipped file's, or a test's. `you` is the real viewer's
	// seat (never a copied player's), so the chip pictured is the one in their own row.
	let { values = POINTS_VALUES, you = null }: { values?: PointsValues; you?: Player | null } = $props();
</script>

<p class="prologue-lede">In the prologue we flesh out our characters and the world they inhabit.</p>
<p class="prologue-lede">
	One round you might decide your character is the monarch, and then the next you might say that they hail from a castle
	on the coast. Or maybe you'd rather establish three laws.
</p>
<p class="prologue-subtext"><strong>Three rounds:</strong> Each round, everyone claims one tile.</p>
<p class="prologue-subtext">
	<strong>Three assets:</strong> Each tile gives you its own asset, which no other tile can take, and two assets that some
	other tiles share.
</p>
<p class="prologue-subtext"><strong>Three possibilities:</strong> Claiming a shared asset lets you:</p>
<ul class="prologue-subtext outcomes">
	<li><strong>Make</strong> it, if nobody has claimed it before.</li>
	<li><strong class="take-color">Take</strong> it, if another player has held it since an earlier round.</li>
	<li><strong>No asset</strong>, if it's yours already or new this round.</li>
</ul>
<p class="prologue-subtext">
	<strong>Three ranks:</strong> Each ranking track is scored on its own, based on what you claim over the three rounds.
	A shared asset taken from you takes its score with it, but compensates you with {values.takenFrom} on every track.
</p>

<!-- Type → code → track, in the same icons and codes the tiles use, so the legend teaches the tile
     rather than a third notation (Round 2, §2e; the owner kept it in this disclosure, Round 2 ruling
     9). Its first column names the asset, not the act: a take counts as well as a make. The peer row
     came back on 2026-12-12 (owner): its track is whichever of the three its holder picks. -->
<table class="legend">
	<thead>
		<tr>
			<th scope="col">Shared asset</th>
			<th scope="col">Counts toward</th>
		</tr>
	</thead>
	<tbody>
		{#each SUIT_MEANINGS as m (m.suit)}
			<tr>
				<th scope="row">
					<AssetTypeIcon type={assetTypeFor(m.suit)} size={14} />
					{m.assetType}
				</th>
				<td>
					<span class="track-code">{m.code}</span>
					{m.track ?? 'of the three, your choice'}
				</td>
			</tr>
		{/each}
	</tbody>
</table>

<p class="prologue-subtext">
	<strong>Write as you go:</strong> Name your main character and add marginalia whenever ideas come. You'll have time after
	the rounds to fill any gaps.
</p>

<!-- The way to a retinue, pictured (owner, 2026-12-12): a playtester didn't realise the chips were tappable,
     so couldn't find their main character to name it. Help's Assets tab says the same, in the same words.
     No viewer (a table opened by someone not seated), no chip to point at. -->
{#if you}
	<p class="prologue-subtext">
		Access every player's retinue from their name: <PlayerChipPicture player={you} name="You" />
	</p>
{/if}

<style>
	/* Sized for a help body, not for a page opening: at the heading size inside a
	   disclosure it would read as a second heading. It keeps the brighter ink to
	   stay the lede. */
	.prologue-lede {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.45;
	}
	.prologue-subtext {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	/* A paragraph's lead-in names the rule it states, in deep gold, as the plan
	   page's "How preparing a plan works" does (PrepareHelp). Only a paragraph's
	   own lead-in: the outcomes list's words keep the text colour. */
	p > strong {
		color: var(--color-text-gold);
		font-weight: 600;
	}
	.outcomes {
		margin: 0;
		padding-left: var(--space-4);
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.outcomes strong {
		font-weight: 600;
	}
	/* Matches the take slots on the tiles below — blue, because a take is an
	   opportunity for the reader, not a warning to them. */
	.take-color {
		color: var(--color-highlight);
	}

	/* Genuinely tabular (one row per asset type, two independent readings per
	   row), so a real table — the column headers are what make the second
	   reading legible, and they carry to screen readers for free. */
	.legend {
		border-collapse: collapse;
		/* Content-sized, not stretched: a full-width table pushes the columns
		   apart until the row stops reading as one statement. */
		width: max-content;
		max-width: 100%;
		margin-inline: auto;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
		text-align: left;
	}
	.legend th,
	.legend td {
		padding: var(--space-1) var(--space-3) var(--space-1) 0;
		font-weight: inherit;
		vertical-align: middle;
	}
	.legend th:last-child,
	.legend td:last-child {
		padding-right: 0;
	}
	.legend thead th {
		font-size: var(--text-label);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--color-text-secondary);
		padding-bottom: var(--space-1);
		/* The peer row's "ANY of the three, your choice" is the widest cell in the
		   table by some way; without this the squeeze lands on the headings. Let the
		   long note wrap instead — it's a phrase, they're labels. */
		white-space: nowrap;
	}
	/* The icon rides in the row header beside its own word, which is what the
	   tiles show too — one glance teaches both. */
	.legend tbody th {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.legend tbody td {
		color: var(--color-text);
	}
</style>
