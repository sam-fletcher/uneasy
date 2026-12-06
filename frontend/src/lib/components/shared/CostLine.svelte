<!-- shared/CostLine.svelte
  The Shake-Up's cost line (round 21, 2026-12-03; the private decisions file, "Reacting to a
  Shake-Up spend"; boards R21-150 to R21-155). One 1px track in the control-border colour,
  numbered underneath, no label (the heading above it says CHANGE THE COST). The numbers count the
  EXTRA the spender still has to pay, so a fresh spend's centre reads 0 and a counteract runs to
  the negative numbers on the left.

  Three kinds, one drawing (what the lib/shakeUpReact.ts LineModel says):
    round  the live round: centred on the extra where it started, the same number of stops either
           side, as far as your tokens reach. The spender's pips sit over each stop she'd pay to
           reach; the first she can't pay is an empty pip under CAN'T AFFORD on two lines. Your
           move is drawn on the line: solid for a raise or a lower, dashed for a counteract, each
           with an arrowhead. When it shifts the cost the old stop is ringed and the new one is
           the large orange figure, as in the difficulty piece (PieceNumber draws both).
    past   a finished round, drawn only once a second round opens: centred where it started and
           as wide as its arrows; raises just above the line, lowers just below; the start ringed
           and the end the large white figure.
    pay    the spender's THE EXTRA COST: from 0 to her remaining tokens, evenly spaced, her pips
           over the numbers she'd pay and the cost the large white figure.

  All HTML, positioned by a calc() along the track, so it follows the column's width with nothing
  measured. The data-* attributes state what is drawn (centre, reach, the move, the pips, the
  ring and the large figure), so a test pins the line and not its pixels (costLine.test.ts).
-->
<script lang="ts">
	import PieceNumber from './PieceNumber.svelte';
	import type { LineModel } from '#lib/shakeUpReact.js';

	let {
		model,
		label,
		colourOf,
		spenderColour,
		ownColour,
		grey = false,
	}: {
		model: LineModel;
		/** The one-sentence text equivalent, for a screen reader (shakeUpReact.lineSentence). */
		label: string;
		/** The colour an arrow is drawn in: a player's, or yours when `playerID` is null. */
		colourOf: (playerID: number | null) => string;
		/** The spender's colour: her pips and the CAN'T AFFORD pip. */
		spenderColour: string;
		ownColour: string;
		/** A watcher's copy: the spender's pips go grey with the rest of the screen. */
		grey?: boolean;
	} = $props();

	const span = $derived(Math.max(1, model.hi - model.lo));
	// Room at the ends: up to 4 stops a side leave 34px so CAN'T AFFORD and the large figure have
	// room; more stops tighten it. The pay line is evenly spaced inside 48px.
	const pad = $derived(model.kind === 'pay' ? 48 : model.reach <= 4 ? 34 : 14);
	const room = $derived(`(100% - ${2 * pad}px)`);
	const t = (v: number): number => (v - model.lo) / span;
	const x = (v: number): string => `calc(${pad}px + ${t(v)} * ${room})`;

	// The line's height from the top of the drawing. A round line always leaves room for the
	// CAN'T AFFORD words, so the controls under it never move as a pick changes; a pay line only
	// when it draws them; a finished round has no pips and starts higher.
	const lineY = $derived(model.kind === 'past' ? 22 : model.kind === 'pay' && model.cantAfford == null ? 34 : 52);
	const numbersTop = $derived(lineY + 8);
	const height = $derived(numbersTop + 34);
	const thick = $derived(model.kind === 'past' ? 3 : 4);
	const laneY = (lane: 'on' | 'above' | 'below'): number => lineY + (lane === 'above' ? -8 : lane === 'below' ? 8 : 0);

	const stops = $derived(Array.from({ length: model.hi - model.lo + 1 }, (_, i) => model.lo + i));
	const signed = (v: number): string => String(v).replace('-', '−');

	// A copy greys the spender's pips with everything else on its screen. They carry their colour
	// inline, so the grey has to be passed in: a stylesheet rule would lose to it.
	const pipColour = $derived(grey ? 'var(--color-text-faint)' : spenderColour);

	const movesAttr = $derived(
		model.arrows.map((a) => `${a.dashed ? 'dashed' : 'solid'}:${a.from}..${a.to}`).join(',') || undefined,
	);
</script>

<div
	class="cost-line"
	class:grey
	role="img"
	aria-label={label}
	data-kind={model.kind}
	data-centre={model.kind === 'pay' ? undefined : model.centre}
	data-reach={model.kind === 'pay' ? undefined : model.reach}
	data-lo={model.lo}
	data-hi={model.hi}
	data-land={model.land}
	data-ring={model.ring ?? undefined}
	data-moves={movesAttr}
	data-pips={model.pips.join(',') || undefined}
	data-cant-afford={model.cantAfford ?? undefined}
	style:height="{height}px"
>
	<span class="track" style:top="{lineY}px" style:left="{pad}px" style:right="{pad}px"></span>

	{#each model.pips as v (v)}
		<span class="line-pip full" style:left={x(v)} style:top="{lineY - 20}px" style:--pip={pipColour}></span>
	{/each}
	{#if model.cantAfford != null}
		<span class="line-pip empty" style:left={x(model.cantAfford)} style:top="{lineY - 20}px" style:--pip={pipColour}
		></span>
		<span class="cant" style:left={x(model.cantAfford)}><span>CAN’T</span><span>AFFORD</span></span>
	{/if}

	{#each model.arrows as a, i (i)}
		{@const right = a.to > a.from}
		<span
			class={['arrow', right ? 'right' : 'left', a.dashed && 'dashed']}
			data-arrow={`${a.dashed ? 'dashed' : 'solid'}:${a.from}..${a.to}`}
			style:left={x(Math.min(a.from, a.to))}
			style:width={`calc(${Math.abs(a.to - a.from) / span} * ${room})`}
			style:top="{laneY(a.lane) - 7}px"
			style:color={colourOf(a.playerID) || ownColour}
			style:--thick="{thick}px"
		>
			<span class="bar"></span><span class="head"></span>
		</span>
	{/each}

	<span class="numbers" style:top="{numbersTop}px">
		{#each stops as v (v)}
			<PieceNumber
				left={x(v)}
				value={v === model.land}
				ringed={model.ring === v && v !== model.land}
				white={model.kind !== 'round'}
				size={model.kind === 'past' ? 'small' : 'regular'}
				data-stop={v}
			>
				{signed(v)}
			</PieceNumber>
		{/each}
	</span>
</div>

<style>
	.cost-line {
		position: relative;
		display: block;
		width: 100%;
	}
	.track {
		position: absolute;
		height: 1px;
		background: var(--color-border-control);
	}
	.numbers {
		position: absolute;
		inset-inline: 0;
		height: 34px;
	}

	/* The spender's pips: a token in her colour over a stop. Full is a solid disc, the stop she
	   can't pay an empty ring. A copy greys them with everything else on its screen. */
	.line-pip {
		position: absolute;
		width: 14px;
		height: 14px;
		box-sizing: border-box;
		border-radius: var(--radius-dot);
		transform: translateX(-50%);
	}
	.line-pip.full {
		background: var(--pip);
	}
	.line-pip.empty {
		border: 1.5px solid var(--pip);
	}
	.cant {
		position: absolute;
		top: 0;
		transform: translateX(-50%);
		display: flex;
		flex-direction: column;
		align-items: center;
		font-size: var(--text-label);
		line-height: 1.1;
		letter-spacing: 0.08em;
		white-space: nowrap;
		color: var(--color-text-secondary);
	}

	/* An arrow: a bar with a head at the end it points to. Solid is certain, dashed a counteract.
	   The bar stops 8px short of the tip and the head (11px) overlaps it by 4 (3 on the board). */
	.arrow {
		position: absolute;
		display: flex;
		align-items: center;
		height: 14px;
	}
	.arrow.left {
		flex-direction: row-reverse;
	}
	.arrow .bar {
		flex: 1;
		height: var(--thick);
		background: currentColor;
	}
	.arrow.dashed .bar {
		background: repeating-linear-gradient(90deg, currentColor 0 5px, transparent 5px 9px);
	}
	.arrow .head {
		flex: none;
		width: 0;
		height: 0;
		border-top: 6.5px solid transparent;
		border-bottom: 6.5px solid transparent;
	}
	.arrow.right .head {
		border-left: 11px solid currentColor;
		margin-left: calc(var(--space-1) * -1);
	}
	.arrow.left .head {
		border-right: 11px solid currentColor;
		margin-right: calc(var(--space-1) * -1);
	}
</style>
