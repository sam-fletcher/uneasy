<!-- ChoiceStatus.svelte
  The first object in the choosing view, under the step heading: the one instruction
  on your move, and how many of your three choices you still hold.

  It is a line and three pips, not a card. It used to be a bordered "turn card"
  that said whose turn it was ("bob is choosing", "Your turn") and held the one
  thing to do next; the step heading above it ("Waiting on bob" / "Your move", then
  "Choose a tile") now says both, and a fact is stated in words in one place
  (docs/style/components/prologue.md, "The Prologue"). What is left is the instruction and the one
  fact the heading doesn't carry: yours. The round is the title bar's ("Prologue ·
  Round 2"), and the table's count of tiles chosen is not shown anywhere (owner,
  2026-12-09), so this line carries neither.

  The pips are a tile in miniature (shared/choicePip.css): deep gold while a choice
  is held, hollow once it is spent. A spent one is still showing on the category
  header it was spent on.

  One line, "Claim one tile from any category.", beside the pips. A player who has
  claimed in the round, and a spectator, are drawn the faded copy of the first player
  still to claim (PrologueView, "Whose screen"), so they read the same line beside that
  player's pips, and the heading says whose move it is. `isMyTurn` is false only for
  the instant no one is owed (the last claim has landed and the table is moving on):
  then the pips stay and the line is empty, so nothing moves. When no one's screen is
  being drawn (a spectator, at that instant) there are no pips and nothing is drawn.
  There is no "just claimed" confirmation: once you have claimed in a round you are
  handed straight to the copy, and chat already says what the claim did (the "claimed
  … and created …" and "took … from …" lines).
-->
<script lang="ts">
	import '#lib/components/shared/choicePip.css';
	import HelpMark from '#lib/components/HelpMark.svelte';

	interface Props {
		/** True when the viewer may claim now: they are among the players still to claim in the
		 *  open round. */
		isMyTurn: boolean;
		/** Choices the viewer still holds, 0–3; null for a viewer with no
		 *  player row (spectator), who holds none and gets no pips at all. */
		unspent: number | null;
	}

	let { isMyTurn, unspent }: Props = $props();

	const TOTAL_PIPS = 3;
	/** Clamped, not trusted: the server caps a player at three claims, but a
	 *  pip row that renders negative or spills past three would misstate the
	 *  one number this line exists to carry. */
	const held = $derived(unspent == null ? null : Math.min(Math.max(unspent, 0), TOTAL_PIPS));
</script>

<!-- No one's screen is drawn (a spectator, in the instant no one is owed): no choices, no line. -->
{#if held != null}
	<div class="choice-status">
		<!-- Always drawn, empty when no one is owed, so the pips stay on the right. -->
		<div class="status-main">
			<p class="status-line">
				{#if isMyTurn}Claim one tile from any category.{/if}
			</p>
			<!-- Beside the instruction, so only on your move: the tracks are what the tiles are
			     claimed on, and Rankings says how they score (owner, 2026-12-11). -->
			{#if isMyTurn}<HelpMark tab="rankings" topic="the tracks" />{/if}
		</div>

		<!-- Choices you still hold sit gold; a hollow one has moved down to a
		     category header. -->
		<span class="pips" role="img" aria-label={`${held} of ${TOTAL_PIPS} choices left`}>
			<!-- Keyed by position: a fixed run of pips, never reordered. -->
			{#each Array(TOTAL_PIPS) as _, i (i)}
				<span class={['choice-pip', { spent: i >= held }]}></span>
			{/each}
		</span>
	</div>
{/if}

<style>
	/* ONE HEIGHT IN EVERY STATE: one line of the line's own type (1.5 × 14px = 21px).
	   The instruction is one line at 375px and the pips are 8px tall, centred on it, so
	   the box is the same whether the line is drawn or empty, and the list and the tiles
	   under it do not jump under the reader's thumb as the round turns over. A minimum, not
	   a fixed height: a line that wraps (a narrow screen, a larger text size) grows the
	   box rather than being clipped. */
	.choice-status {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: calc(var(--text-small) * 1.5);
	}
	/* The line and its "?": the mark hangs out of the row (HelpMark), so the height is the line's. */
	.status-main {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
	}
	.status-line {
		flex: 0 1 auto;
		min-width: 0;
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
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
