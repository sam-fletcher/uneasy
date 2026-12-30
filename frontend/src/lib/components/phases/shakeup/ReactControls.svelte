<!-- phases/shakeup/ReactControls.svelte
  What a reactor presses (round 21, 2026-12-03; the decisions file, "Reacting to a Shake-Up
  spend"; boards R21-150 to R21-155): one -/+ row and the main button under the cost line.

    The row   the number sits on the same vertical axis as the line's centre and the button; the
              words sit in equal columns either side so it stays put. Left: "Counteract any
              raises" (two lines) while the extra is 0, "Lower" once it is above 0. Right: "Raise",
              or "Counteract any lowers" (two lines) when the round starts at CAN'T AFFORD.
              The lit word says which way the number goes.
    The button  centred, one line, and it says what the move does (lib/shakeUp/shakeUpReact.ts mainLabel).
    After picking  the button is the Prologue's green "Ready ✓ (tap to undo)", -/+ are shut until it
              is tapped, and a line under it says what you picked. Tapping it takes the pick back
              (a pick is sealed, so undoing it tells nobody anything).

  A watcher's copy draws the same markup, inert (copyGuard) and faded: the first waiting reactor's
  screen, with nothing picked.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/doneButton.css';
	import { mainLabel, movePhrase, type Parts } from '#lib/shakeUp/shakeUpReact.js';

	let {
		move,
		pool,
		start,
		cantAfford,
		parts,
		locked = false,
		busy = false,
		onStep,
		onPick,
		onUndo,
	}: {
		/** The stepper's value: +n raises, -n lowers or counteracts, 0 lets it stand. */
		move: number;
		/** The tokens the screen player holds: how far the stepper goes either side. */
		pool: number;
		/** The extra cost the round opened at. */
		start: number;
		/** The first extra the spender can't pay: a round that opens here can only be raised by counteracting. */
		cantAfford: number;
		/** What `move` does (shakeUpReact.splitMove). */
		parts: Parts;
		/** Picked: -/+ shut, the main button is the green undo. */
		locked?: boolean;
		busy?: boolean;
		onStep: (delta: 1 | -1) => void;
		onPick: () => void;
		onUndo: () => void;
	} = $props();

	const shown = $derived(Math.abs(move));
</script>

<div class="react-controls" data-move={move} data-locked={locked}>
	<div class="row">
		<span class={['word', 'left', move < 0 && 'lit']}>
			{#if start === 0}Counteract<br />any raises{:else}Lower{/if}
		</span>
		<span class="stepper">
			<button
				type="button"
				class="action-btn secondary step not-a-move"
				aria-label="Decrease the move by 1"
				disabled={locked || busy || move <= -pool}
				onclick={() => onStep(-1)}
			>
				−
			</button>
			<strong class="count" aria-live="polite">{shown}</strong>
			<button
				type="button"
				class="action-btn secondary step not-a-move"
				aria-label="Increase the move by 1"
				disabled={locked || busy || move >= pool}
				onclick={() => onStep(1)}
			>
				+
			</button>
		</span>
		<span class={['word', 'right', move > 0 && 'lit']}>
			{#if cantAfford > 0 && start >= cantAfford}Counteract<br />any lowers{:else}Raise{/if}
		</span>
	</div>

	<div class="main">
		{#if locked}
			<button type="button" class="action-btn primary done-btn active" disabled={busy} onclick={onUndo}>
				{busy ? '…' : 'Ready ✓ (tap to undo)'}
			</button>
		{:else}
			<button type="button" class="action-btn primary" disabled={busy} onclick={onPick}>
				{busy ? '…' : mainLabel(parts)}
			</button>
		{/if}
	</div>
	{#if locked}
		<p class="picked">You picked: {movePhrase(parts)}.</p>
	{/if}
</div>

<style>
	.react-controls {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.row {
		display: grid;
		grid-template-columns: 1fr auto 1fr;
		align-items: center;
		gap: var(--space-3);
	}
	.word {
		font-size: var(--text-small);
		line-height: 1.25;
		color: var(--color-text-secondary);
	}
	.word.left {
		text-align: right;
	}
	/* The word on the side the number is heading: bright gold, as a pick of yours is. */
	.word.lit {
		color: var(--color-you);
	}
	.stepper {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	/* A round 44px target; a bare glyph is only ~39px wide. */
	.step {
		min-width: var(--size-tap);
		padding-inline: 0;
		align-self: auto;
	}
	.count {
		width: 28px;
		text-align: center;
		font-size: var(--text-heading);
		font-variant-numeric: tabular-nums;
	}
	.main {
		display: flex;
		justify-content: center;
	}
	/* One line when it fits (a label measured against a 343px body: the longest, "Lower by 5 &
	   counteract up to 5 raises", is 299px). A 320px phone has a 288px body and the same label
	   touched both edges, so it may take a second line, balanced, rather than overflow. */
	.main .action-btn {
		max-width: 100%;
		text-align: center;
		text-wrap: balance;
		line-height: 1.25;
		padding-inline: var(--space-3);
	}
	.picked {
		margin: calc(var(--space-2) * -1) 0 0;
		text-align: center;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
