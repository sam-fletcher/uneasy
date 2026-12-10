<!-- PrologueHelp.svelte
  The body of the prologue's local help disclosures, in their two variants.

  'choosing' — "How the Prologue works", on the choosing screen in all three
  rounds, for the claimants and for a watcher's copy alike. What the Prologue is
  for, how a round runs, what a claim gives you (make, take or ANY), what counts
  toward the rankings, and what happens when the rounds end.
  'ranking'  — "How the rankings work", in each declare step (Power, then
  Knowledge, then Esteem). How a ranking is counted and why you might hold ANY
  back. Nothing about the hand: the hand strip below says how placing works.

  ONE FILE, TWO VARIANTS, on purpose: the ranking body is the choosing body's
  "when the rounds end" one stage later, and two files would let one keep a
  sentence the other has since corrected.

  WHAT GOES IN (the rewrite of 2026-12-10, for the simultaneous rounds; the
  assessment is in docs/work/notes/prologue-help-a6993b.md). A line stays only if
  a player would choose a tile, or spend ANY, differently or with more confidence
  having read it (DECISIONS "No text explains a procedure the app walks a player
  through"). So nothing about the claim sheet's steps, the marginalia room kept
  on card assets (the blocked "+" says why at the moment it matters) or where a
  button is (Help explains the game, not the app). The two ledes set the scene
  and stay as they were. Each paragraph opens on a gold lead-in, as "How
  preparing a plan works" does (PrepareHelp, the owner's wording of 2026-12-01),
  so the body reads as a few named rules, never a wall of text.

  The rules it states are house rules (DECISIONS "Simultaneous Prologue rounds",
  the server's game/prologue_slots.go): three rounds, first come first served;
  make, take or ANY per linked asset; takes only from earlier rounds, with a note;
  the tile's own asset unlinked, so neither counted nor takeable (RULINGS
  "Prologue"; the asset is created with no card); ranking automatic, Power then
  Knowledge then Esteem. The tie ladder is deliberately NOT explained (the owner,
  2026-12-10: it would be awkward to track at a physical table): the help says
  only that ties are broken automatically.

  WORDING (owner, 2026-12-10). POW, KNO, EST and ANY are game symbols, always in
  the code styling the tile slots use (.track-code), never plain capitals in a
  sentence; never "an ANY" and never a plural "s"; "spend" is ANY's verb. "Rank"
  means only a position on a track, so the unit is never a rank, and never a card
  either (a no-asset ANY has no card). Never "wild". "Linked" is the app's word
  for the two assets a tile brings besides its own, which other tiles share: it is
  the one idea a player needs to see why what they make can be taken.
-->
<script lang="ts">
	import '#lib/components/shared/trackCode.css';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import { ANY_CODE, SUIT_MEANINGS, assetTypeFor } from '#lib/prologue/choosing.js';

	interface Props {
		/** Which prologue step is asking. See the header comment. */
		variant: 'choosing' | 'ranking';
	}

	const { variant }: Props = $props();
</script>

{#snippet any()}<span class="track-code">{ANY_CODE}</span>{/snippet}

{#if variant === 'choosing'}
	<p class="prologue-lede">
		We start the game with the prologue, where we flesh out our characters and the world they inhabit.
	</p>
	<p class="prologue-lede">
		One round you might decide your character is the monarch, and then the next you might say that they hail from a
		castle on the coast.
	</p>
	<p class="prologue-subtext">
		<strong>Three rounds.</strong> Each round, everyone claims one tile at once: first come, first served. Every category
		is open, in any mix: if you want three titles, claim three titles. The next round opens once everyone has claimed.
	</p>
	<p class="prologue-subtext">
		<strong>Make, take or {@render any()}.</strong> Besides its own asset, each tile is linked to two more, and other tiles
		share those links. The tile shows what each link gives you:
	</p>
	<ul class="prologue-subtext outcomes">
		<li><strong>Make</strong> the asset, if nobody holds it yet.</li>
		<li>
			<strong class="take-color">Take</strong> it, if another player has held it since an earlier round. You write a note
			on it saying why this tile let you.
		</li>
		<li>{@render any()} instead, with no asset, if you hold it already or it was made or taken this round.</li>
	</ul>
	<p class="prologue-subtext">
		<strong>What counts.</strong> Each linked asset you hold counts toward a ranking, as below. Your tile's own asset
		counts toward none, and no tile can take it. A linked asset taken from you takes its count with it, a peer's {@render any()}
		included; {@render any()} that came with no asset can't be taken.
	</p>

	<!-- Type → code → track, in the same icons and codes the tiles use, so the
	     legend teaches the tile rather than a third notation (Round 2, §2e; the
	     owner kept it in this disclosure, Round 2 ruling 9). Its first column was
	     "When you make a…" until the rounds: a take counts as well, so it names the
	     asset, not the act. -->
	<table class="legend">
		<thead>
			<tr>
				<th scope="col">Linked asset</th>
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
						{#if m.track}
							{m.track}
						{:else}
							<span class="later-note">You choose where, when the rounds end</span>
						{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>

	<p class="prologue-subtext">
		<strong>When the rounds end.</strong> Power is settled first, then Knowledge, then Esteem, each by what everyone
		holds for it. You spend your {@render any()} on whichever you like as each comes up. Ties are broken automatically.
	</p>
	<!-- An aside, so last. The book's "add them whenever you have an idea"; it is also what
	     a player does while the others claim (the "While you wait" row below a copy). The
	     room-kept clause keeps it true for card assets, capped during the rounds (DECISIONS
	     "Simultaneous Prologue rounds"; docs/work/questions/prologue-help-room-kept-line.md).
	     The last sentence is Closing's two hard gates (RULINGS "Prologue";
	     handler/prologue_closing.go); the small-game extra peer is left to Closing to ask. -->
	<p class="prologue-subtext">
		Name your main character and add marginalia whenever ideas come, between claims too, though an asset that can still
		be taken keeps room for the taker's note. Before the Main Event, your main character needs a name and every asset at
		least one marginalia.
	</p>
{:else}
	<p class="prologue-lede">
		Each ranking counts the linked assets every player holds for it, plus the {@render any()} they spend on it. More is higher.
	</p>
	<!-- "Everyone can see": the board under each declare step lists every player's unplaced ANY
	     (TrackBoard's "Unplaced ANY" line, shown wherever showCards is on; the test "lists
	     everyone's unspent ANY as a count" pins it). Only ANY doing work locks in; the rest is
	     refunded (the hand strip's "any you don't end up needing come back to you"). -->
	<p class="prologue-subtext">
		Power is settled first, then Knowledge, then Esteem. {@render any()} that does work on one ranking is gone for the next,
		and the rest comes back to you. Everyone can see how much the others have left: you might keep some back if a later ranking
		matters more to you.
	</p>
	<p class="prologue-subtext">Ties are broken automatically.</p>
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
		/* The peer row's "You choose where, when the rounds end" is the widest cell in the
		   table by some way; without this the squeeze lands on the headings. Let the
		   long note wrap instead — it's a sentence, they're labels. */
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
	/* ANY counts toward nothing until you spend it, so the cell reads as a note
	   rather than a ranking's name. */
	.later-note {
		color: var(--color-text-secondary);
	}
</style>
