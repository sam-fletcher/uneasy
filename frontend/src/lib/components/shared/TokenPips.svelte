<!-- shared/TokenPips.svelte
  Each player's tokens for the act as a row of pips (round 21, 2026-12-03; the decisions
  file, "Reacting to a Shake-Up spend"). The row is the player's name (their shape, "You" on the
  screen player's own row, the waiting clock beside it) and then every token they had for the spend,
  emptying from the right:

    full     still held.
    hold     held for a counteract: your colour, a bright gold ring.
    going    about to be spent by the move you have set (or, on the spender's row, by Pay): hollow,
             at full strength.
    spent    spent: faint.
    unknown  another player's unspent token while a round is sealed: dotted, because its fate isn't
             known until the reveal.

  Pips emptying from both ends confused the owner (R21-100), so the order never mixes. Colour is
  never the only channel: a row's words, for a screen reader, say how many tokens it holds.

  Presentational. The caller works the kinds out (lib/shakeUp/shakeUpReact.ts); the data-* attributes state
  what is drawn, so a test pins the row and not the CSS (pipTestKit in the unit test).
-->
<script lang="ts">
	import type { Player } from '#lib/api/index.js';
	import type { PipKind } from '#lib/shakeUp/shakeUpReact.js';
	import ClockMark from './ClockMark.svelte';
	import PlayerName from './PlayerName.svelte';
	import { playerColor } from '#lib/players/playerColor.js';

	export interface PipRow {
		player: Player;
		kinds: PipKind[];
		/** The game is waiting on them: the clock. */
		waiting: boolean;
	}

	let {
		rows,
		screenPlayerID,
	}: {
		rows: PipRow[];
		/** Whose screen this is drawn as: their row says "You". */
		screenPlayerID: number | null;
	} = $props();

	/** Tokens still in the player's hand (everything not spent), for a screen reader. */
	const held = (kinds: PipKind[]) => kinds.filter((k) => k !== 'spent').length;
</script>

<ul class="pip-rows">
	{#each rows as row (row.player.id)}
		{const mine = $derived(row.player.id === screenPlayerID)}
		<li class="pip-row" data-player={row.player.id} data-kinds={row.kinds.join(',')}>
			<span class="who">
				<PlayerName player={row.player} name={mine ? 'You' : row.player.display_name} label />
				{#if row.waiting}<ClockMark tone={mine ? 'you' : 'other'} />{/if}
			</span>
			<span class="pips" style:--pip={playerColor(row.player)}>
				{#each row.kinds as kind, i (i)}
					<span class={['pip', kind]} data-kind={kind} aria-hidden="true">
						{#if kind === 'hold'}<span class="core"></span>{/if}
					</span>
				{:else}
					<span class="none">none</span>
				{/each}
			</span>
			<span class="sr-only">
				{held(row.kinds)}
				{held(row.kinds) === 1 ? 'token' : 'tokens'}{row.waiting
					? ', the game is waiting on ' + (mine ? 'you' : 'them')
					: ''}
			</span>
		</li>
	{/each}
</ul>

<style>
	.pip-rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0;
	}
	/* The name column is the difficulty piece's label column (5.25rem), so the two pieces' lines
	   start at the same place. */
	.pip-row {
		display: grid;
		grid-template-columns: 5.25rem 1fr;
		align-items: center;
		min-height: 36px;
		box-sizing: border-box;
		font-size: var(--text-small);
	}
	.who {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}
	.who :global(.player-name-text) {
		font-size: var(--text-body);
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.pips {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		flex-wrap: wrap;
	}
	.none {
		color: var(--color-text-faint);
	}

	.pip {
		display: inline-block;
		width: 16px;
		height: 16px;
		box-sizing: border-box;
		border-radius: var(--radius-dot);
	}
	.pip.full {
		background: var(--pip);
	}
	.pip.going {
		border: 2px solid var(--pip);
	}
	.pip.spent {
		border: 1.5px solid var(--pip);
		opacity: 0.6;
	}
	.pip.unknown {
		border: 2px dotted var(--pip);
		background: color-mix(in srgb, var(--pip) 25%, transparent);
	}
	/* Held for a counteract: the pip in your colour inside a bright gold ring (the ring is yours,
	   like your picks and your clock). 22px, so the row's height doesn't move. */
	.pip.hold {
		width: 22px;
		height: 22px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border: 2px solid var(--color-you);
	}
	.pip.hold .core {
		width: 12px;
		height: 12px;
		border-radius: var(--radius-dot);
		background: var(--pip);
	}

	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
</style>
