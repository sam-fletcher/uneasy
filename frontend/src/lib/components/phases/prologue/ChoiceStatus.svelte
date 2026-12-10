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

  Two states: on your move ("Claim one from any category"), and watching. There is
  no "just claimed" confirmation: once you have claimed in a round you are handed
  straight to the faded copy of a player who still has to, and chat already says what
  the claim did (the "claimed … and created …" and "took … from …" lines).

  It opens with the round ("Round 2 of 3."): the Prologue is three rounds in which
  everyone claims at once, and this line is where a player learns which one it is.
  Where the round shows is not yet ruled (docs/work/questions/prologue-round-display.md).
-->
<script lang="ts">
	import '#lib/components/shared/choicePip.css';

	interface Props {
		/** Tiles claimed so far at the whole table. */
		chosen: number;
		/** Tiles there are to claim: three per player. */
		total: number;
		/** The open round, 1–3. 0 (or a seed with none) leaves it out. */
		round?: number;
		isMyTurn: boolean;
		/** Choices the viewer still holds, 0–3; null for a viewer with no
		 *  player row (spectator), who holds none and gets no pips at all. */
		unspent: number | null;
	}

	let { chosen, total, round = 0, isMyTurn, unspent }: Props = $props();

	const TOTAL_PIPS = 3;
	/** Three rounds, one claim each: the pips and the rounds are the same three. */
	const ROUNDS = 3;
	/** Clamped, not trusted: the server caps a player at three claims, but a
	 *  pip row that renders negative or spills past three would misstate the
	 *  one number this line exists to carry. */
	const held = $derived(unspent == null ? null : Math.min(Math.max(unspent, 0), TOTAL_PIPS));
</script>

<div class="choice-status">
	<p class="status-line">
		{#if round > 0}Round {round} of {ROUNDS}.{' '}{/if}{chosen} of {total} tiles chosen.{#if isMyTurn}{' '}Claim one
			from any category.{/if}
	</p>

	{#if held != null}
		<!-- Choices you still hold sit gold; a hollow one has moved down to a
		     category header. -->
		<span class="pips" role="img" aria-label={`${held} of ${TOTAL_PIPS} choices left`}>
			<!-- Keyed by position: a fixed run of pips, never reordered. -->
			{#each Array(TOTAL_PIPS) as _, i (i)}
				<span class="choice-pip" class:spent={i >= held}></span>
			{/each}
		</span>
	{/if}
</div>

<style>
	/* ONE HEIGHT IN EVERY STATE: two lines of the line's own type (3 × 14px = 42px,
	   at line-height 1.5). The line is one line when watching and two on your move
	   ("Claim one from any category." wraps at 375px), so a fixed box is what keeps
	   the list and the tiles under it from jumping under the reader's thumb when
	   the turn passes. */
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
	/* The pips themselves live in shared/choicePip.css — the category headers draw
	   the identical object when one is spent, so both homes stay one object. */
	.pips {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		flex: none;
	}
</style>
