<!-- shared/PieceNumber.svelte
  One number on a numbered line of a game piece: small and faint, or the one figure that matters
  (large), or the stop a move started from (ringed). The difficulty piece (round 20) drew these
  first; the Shake-Up's cost line (round 21) draws the same figures, so they live here once.

  A span: it opens inside buttons, where a <div> is not allowed. It is placed by `left` inside a
  `position: relative` row (translate centres it on that point), so the caller owns the row and
  where each number sits on it.

    value    the large figure. Orange by default (the difficulty, the cost your move would make);
             `white` for a cost nobody is moving (a finished round's end, the spender's pay line).
    ringed   a ring round the number: where the plan's own base, or the round's start, stops when
             something moves it. A ringed number that is also the value keeps the large figure.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		left,
		value = false,
		ringed = false,
		white = false,
		size = 'regular',
		children,
		...rest
	}: {
		/** Where it sits along the row: any CSS length (a percentage, a calc). */
		left: string;
		value?: boolean;
		ringed?: boolean;
		/** The large figure in main text instead of orange. */
		white?: boolean;
		/** `small` is a finished round's line: smaller figures, and a smaller large one. */
		size?: 'regular' | 'small';
		children: Snippet;
		[key: string]: unknown;
	} = $props();
</script>

<span
	class={[
		'num',
		value && 'is-value',
		value && white && 'is-white',
		ringed && 'is-base',
		size === 'small' && 'is-small',
	]}
	style:left
	{...rest}
>
	{@render children()}
</span>

<style>
	.num {
		position: absolute;
		top: 50%;
		transform: translate(-50%, -50%);
		font-size: var(--text-body);
		line-height: 1;
		color: var(--color-text-faint);
	}
	.num.is-small {
		font-size: var(--text-small);
	}
	/* The one figure that matters: large and orange. */
	.num.is-value {
		font-size: var(--text-title);
		font-weight: 600;
		color: var(--color-leveraged); /* copy-keeps: status */
	}
	.num.is-value.is-white {
		color: var(--color-text);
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
	.num.is-base.is-value.is-white {
		color: var(--color-text);
	}
	/* A finished round's line is drawn smaller than the live one (board past5): its large figure is
	   body size, and a ring shrinks with it. After the rules above, so it wins at equal weight. */
	.num.is-small.is-value,
	.num.is-base.is-small.is-value {
		font-size: var(--text-body);
	}
	.num.is-base.is-small {
		width: 22px;
		height: 22px;
	}
</style>
