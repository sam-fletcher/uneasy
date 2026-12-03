<!-- shared/DifficultyPiece.svelte
  How hard a roll is, and what sets it: two labelled lines (round 20, 2026-12-02; the
  boards R20-90 to R20-95, ruled in the private decisions file under "Difficulty without
  status"). It replaces the old meter in every plan that rolls, and opens inside a chosen
  row of the target pickers.

    RANK         a thin line across a 1–6 scale. The rank fills it in the player's colour from
                 the end it counts from: the EASY end when the difficulty IS the rank, the HARD
                 end when it is 6 minus the rank. A short tick marks that end, and the rank chip
                 (shape, track code, rank) sits where the fill stops.
    DIFFICULTY   1–6 under it, so the chip sits over the difficulty. The difficulty is the one
                 large orange figure; the others are small and faint.

  The test: a reader who knows only that rank 1 is the top can read the difficulty off the
  chip's position, for either end, with no arithmetic. There is no sentence of arithmetic,
  no "status" and no "a lower rank is better" (the owner's: a small rank already reads as high).

  When something moves the difficulty off the rank's stop (artifacts invoked, the power gap, the
  vote, peers), the stop's number is ringed and an orange bracket runs from it to the real
  difficulty. The words under the bracket start with the signed change and repeat neither the
  final number nor the track. A difficulty no rank sets (Make Introductions) is the DIFFICULTY row
  alone, its base ringed.

  Presentational and public: it reads only a DifficultyView (lib/plans/difficulty.ts), which every
  player computes from state they all hold, so a watcher's piece is the actor's. The colours are
  the chip's player's, not the viewer's.
-->
<script lang="ts">
	import type { Player } from '$lib/api';
	import SlotText from '$lib/components/shared/SlotText.svelte';
	import RankChip from '$lib/components/shared/RankChip.svelte';
	import { MAX_DIFFICULTY, pushWords, rankStop, type DifficultyView } from '$lib/plans/difficulty';
	import { plainSlots } from '$lib/slotText';
	import { playerColor } from '$lib/playerColor';

	let { view, players, screenPlayerID = null }: {
		view: DifficultyView;
		players: Player[];
		/** Whose screen this is (`ctx.currentPlayerID`: the viewer's own, or on a watcher's copy the player it is a copy of). The gap's words say "you" to that player when they are the one outranked. */
		screenPlayerID?: number | null;
	} = $props();

	const numbers = Array.from({ length: MAX_DIFFICULTY }, (_, i) => i + 1);
	const pct = (n: number): string => `${(n / MAX_DIFFICULTY) * 100}%`;

	const rank = $derived(view.rank);
	const stop = $derived(rank ? rankStop(rank) : 0);
	const fromEasy = $derived(rank?.from === 'easy');
	const rankPlayer = $derived(rank ? players.find(p => p.id === rank.playerID) ?? null : null);
	const rankColor = $derived(rankPlayer ? playerColor(rankPlayer) : 'var(--player-unknown)');

	// Something moved the difficulty off the rank's stop (round 20, rows 11-12): at most ONE orange
	// bracket, from the stop to the final number, its words listing every change in order. Two
	// cases draw a short orange tick at the final number instead, never a line out of nothing: the
	// changes cancel (the stop IS the final number, so the ring and the large number overlap), or
	// there is no stop at all (a demand on a Clandestinely Liaise: base 0, only the gap). The words
	// sit under it, from its left end unless that is far enough right that they would run off the
	// edge, then to its right end.
	const pushed = $derived(view.pushes.length > 0);
	const tickOnly = $derived(pushed && (view.base === view.value || view.base < 1));
	const ringed = $derived(pushed && view.base >= 1);
	const lo = $derived(Math.min(view.base < 1 ? view.value : view.base, view.value));
	const hi = $derived(Math.max(view.base < 1 ? view.value : view.base, view.value));
	const wordsRight = $derived(lo > MAX_DIFFICULTY / 2);
	const words = $derived(view.pushes.map(p => pushWords(p, screenPlayerID)).join(', '));

	const summary = $derived(
		`Difficulty ${view.value}.`
		+ (rank ? ` ${plainSlots(`{p${rank.playerID}}`, { players })}'s ${rank.category} rank is ${rank.rank}.` : '')
		+ (pushed ? ` ${plainSlots(words, { players })}.` : ''),
	);
</script>

<!-- Spans throughout (each given its display below): the piece opens inside a picker row's <button>,
     where a <div> is not allowed. The data-* attributes state what is drawn (the end the fill starts from, the stop, the pushes),
     so a test pins the piece, not its wording (pieceTestKit.ts), and a browser check can read it. -->
<span
	class="piece"
	role="img"
	aria-label={summary}
	data-value={view.value}
	data-base={view.base}
	data-from={rank?.from}
	data-stop={rank ? stop : undefined}
	data-track={rank?.category}
	data-rank={rank?.rank}
	data-rank-player={rank?.playerID ?? undefined}
	data-pushes={view.pushes.map(p => `${p.cause.kind}:${p.change}`).join(',') || undefined}
	data-mark={pushed ? (tickOnly ? 'tick' : 'bracket') : undefined}
	data-ring={ringed ? view.base : undefined}
>
	{#if rank}
		<span class="lab rank-lab">Rank</span>
		<span class="scale rank-line">
			<span class="track"></span>
			<span
				class="fill"
				style:background={rankColor}
				style:left={fromEasy ? '0' : pct(stop)}
				style:width={fromEasy ? pct(stop) : `calc(100% - ${pct(stop)})`}
			></span>
			<span class="tick" style:background={rankColor} style:left={fromEasy ? '0' : '100%'}></span>
			<span class="chip-at" style:left={pct(stop)}>
				<RankChip {players} playerID={rank.playerID} category={rank.category} rank={rank.rank} />
			</span>
		</span>
	{/if}

	<span class="lab diff-lab">Difficulty</span>
	<span class="scale diff-row">
		{#each numbers as n (n)}
			<span
				class={['num', n === view.value && 'is-value', ringed && n === view.base && 'is-base']}
				style:left={pct(n)}
			>{n}</span>
		{/each}
	</span>

	{#if pushed}
		<span class="scale push-row">
			{#if tickOnly}
				<span class="vtick" style:left={pct(view.value)}></span>
			{:else}
				<span class="bracket" style:left={pct(lo)} style:width={`calc(${pct(hi)} - ${pct(lo)})`}></span>
			{/if}
			<span
				class={['words', wordsRight && 'right']}
				style:--words-from={wordsRight ? undefined : pct(lo)}
				style:--words-end={wordsRight ? `calc(100% - ${pct(hi)})` : undefined}
			>
				<SlotText text={words} {players} />
			</span>
		</span>
	{/if}
</span>

<style>
	.piece {
		display: grid;
		grid-template-columns: 5.25rem 1fr;
		align-items: center;
		min-width: 0;
	}
	.lab {
		font-size: var(--text-label);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-text-faint);
	}
	/* The scale's own box ends short of the cell so the chip at 6 (and a ring or the big number)
	   has room to hang over the right-hand end. */
	.scale {
		display: block;
		position: relative;
		margin-right: var(--space-5);
	}
	.rank-line { height: 32px; }
	.diff-row { height: 34px; }

	.track {
		display: block;
		position: absolute;
		top: 50%;
		left: 0;
		right: 0;
		height: 1px;
		background: var(--color-border-control);
	}
	.fill {
		display: block;
		position: absolute;
		top: 50%;
		height: 3px;
		transform: translateY(-50%);
		border-radius: var(--radius-piece);
	}
	.tick {
		display: block;
		position: absolute;
		top: 50%;
		width: 2px;
		height: 10px;
		transform: translate(-50%, -50%);
	}
	.chip-at {
		position: absolute;
		top: 50%;
		transform: translate(-50%, -50%);
	}

	.num {
		position: absolute;
		top: 50%;
		transform: translate(-50%, -50%);
		font-size: var(--text-body);
		line-height: 1;
		color: var(--color-text-faint);
	}
	/* The one figure that matters: large and orange. */
	.num.is-value {
		font-size: var(--text-title);
		font-weight: 600;
		color: var(--color-leveraged); /* copy-keeps: status */
	}
	/* Where the plan's own base stops, when something moves it: a ring on its number. When the
	   changes cancel it is also the large orange number, and keeps its size and colour. */
	.num.is-base {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		box-sizing: border-box;
		border: 1px solid var(--color-text-secondary);
		border-radius: var(--radius-dot);
		color: var(--color-text);
	}
	.num.is-base.is-value {
		font-size: var(--text-title);
		font-weight: 600;
		color: var(--color-leveraged); /* copy-keeps: status */
	}

	/* The bracket hangs from the top; the words flow under it, so a second line (two pushes, as a
	   demand with a vote) takes the room it needs instead of running into what follows. */
	.push-row {
		grid-column: 2;
		padding-top: var(--space-3);
		margin-bottom: var(--space-1);
	}
	.bracket {
		display: block;
		position: absolute;
		top: 0;
		height: 6px;
		box-sizing: border-box;
		border: 2px solid var(--color-leveraged);
		border-top: none;
		border-radius: 0 0 var(--radius-piece) var(--radius-piece);
	}
	/* The short tick that stands for the bracket where there is nothing to span. */
	.vtick {
		display: block;
		position: absolute;
		top: 0;
		width: 2px;
		height: 6px;
		background: var(--color-leveraged);
		transform: translateX(-50%);
	}
	.words {
		display: block;
		width: fit-content;
		font-size: var(--text-label);
		color: var(--color-leveraged); /* copy-keeps: status */
	}
	/* Left of the bracket's start, or (far right) ending at the bracket's end. */
	.words { margin-left: var(--words-from, auto); }
	.words.right { text-align: right; margin-right: var(--words-end, 0); }
</style>
