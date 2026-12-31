<!-- DifficultyList.svelte
  The target picker of a plan that rolls on its target: a vertical list, the whole row the
  button (round 20, 2026-12-02; boards R20-72-pick-opens, R20-91-picker-chosen, R20-100 and
  R20-101). The chosen row opens to the same rank and difficulty piece the open step shows
  (DifficultyPiece); every other row is one line: the title, then the full rank chip and
  what makes the number (the full rank chip, else the caller's words), "+N" when the gap in power
  adds to it, then "Diff." and the number (owner, 2026-12-31). So the rule is taught at the choice,
  on the target you are looking at, and a closed row says why its number differs from the next.

  Used by Exchange Courtiers and Propose Duel (the target player), Spread Rumors (the
  asset) and Make Demands (the target plan). The caller supplies each row's title and its view: this component knows neither
  players nor assets, only how a row reads.

  A watcher's mirror draws the same list, the chosen row in the grey of someone else's pick
  and every row inert (lib/plans/copyGuard.ts: a copy's controls are drawn and never live).
-->
<script lang="ts">
	import '#lib/components/shared/optionCard.css';
	import type { Snippet } from 'svelte';
	import type { Player } from '#lib/api/index.js';
	import InControl from '#lib/components/shared/InControl.svelte';
	import RankChip from '#lib/components/shared/RankChip.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { DifficultyView } from '#lib/plans/difficulty.js';
	import DifficultyPiece from './shared/DifficultyPiece.svelte';

	interface Item {
		id: number;
		/** Null when what it is worked out from isn't on this client yet: the row is its title alone. */
		view: DifficultyView | null;
		/** A second line under the title, shut or open (Make Demands: the target's row). */
		subtitle?: string;
		/** A player named on that line, in their colour and shape (Make Demands: the preparer). */
		by?: number | null;
		/** Shut row: what makes the number where no rank does ("2 peers", "No roll"). */
		reason?: string;
		/** Words under the open piece, for a number nothing else on it explains. */
		note?: string;
	}

	interface Props {
		items: Item[];
		players: Player[];
		selected: number | null;
		onSelect: (id: number) => void;
		/** A mirror of someone else's choice: the rows are inert and the pick is grey. */
		readOnly?: boolean;
		/** Whose the pick is: `true` greys it. Defaults to `readOnly`; a preparation form passes it
		 *  alone (a copy is made inert by copyGuard, not by `disabled`). */
		theirs?: boolean;
		/** What a row is called: a player's name, an asset's glyph and name. */
		title: Snippet<[number]>;
		/** The player the open piece's gap line calls "you" (`readerOf(ctx)`). */
		readerID?: number | null;
	}

	const { items, players, selected, onSelect, readOnly = false, theirs, title, readerID = null }: Props = $props();
	const theirPick = $derived(theirs ?? readOnly);
</script>

<div class="option-list difficulty-list">
	{#each items as item (item.id)}
		{const open = $derived(item.id === selected)}
		<button
			type="button"
			class={[
				'option-card',
				'difficulty-row',
				item.subtitle && 'two-line',
				open && !theirPick && 'selected',
				open && theirPick && 'theirs',
			]}
			aria-pressed={open}
			data-value={item.view?.value}
			disabled={readOnly}
			onclick={() => onSelect(item.id)}
		>
			{#if item.subtitle}
				<span class="row-head-lines">
					<span class="row-title"><InControl>{@render title(item.id)}</InControl></span>
					<span class="row-subtitle">
						<span>{item.subtitle}</span>
						{#if item.by != null}<PlayerName {players} id={item.by} label fixed />{/if}
					</span>
				</span>
			{:else}
				<span class="row-title"><InControl>{@render title(item.id)}</InControl></span>
			{/if}
			{#if item.view}
				{#if open}
					<DifficultyPiece view={item.view} {players} {readerID} />
					{#if item.note}<span class="row-note">{item.note}</span>{/if}
				{:else}
					<!-- What the gap moved the difficulty by after the 1 to 6 limit, so it agrees with "Diff.". -->
					{const gap = $derived(item.view.pushes.find((p) => p.cause.kind === 'gap')?.change)}
					<span class="row-summary">
						{#if item.view.rank}
							<RankChip
								{players}
								playerID={item.view.rank.playerID}
								category={item.view.rank.category}
								rank={item.view.rank.rank}
								small
							/>
						{:else if item.reason}
							<span class="row-reason">{item.reason}</span>
						{/if}
						{#if gap}<span class="row-gap">+{gap}</span>{/if}
						<span class="row-diff-word">Diff.</span>
						<span class="row-diff">{item.view.value}</span>
					</span>
				{/if}
			{/if}
		</button>
	{/each}
</div>

<style>
	.difficulty-row {
		display: grid;
		grid-template-columns: 1fr auto;
		gap: var(--space-2);
		align-items: center;
	}
	.difficulty-row.selected,
	.difficulty-row.theirs {
		grid-template-columns: 1fr;
	}
	/* A shut row with a second line (Make Demands): where a long name leaves no room beside the
	   chip and the numbers, they drop to their own line, so the name isn't broken inside a word. */
	.difficulty-row.two-line:not(.selected, .theirs) {
		display: flex;
		flex-wrap: wrap;
	}
	.two-line:not(.selected, .theirs) .row-head-lines {
		flex: 1 0 auto;
		max-width: 100%;
	}
	.two-line:not(.selected, .theirs) .row-summary {
		margin-left: auto;
	}
	.row-title {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-body);
		min-width: 0;
	}
	.row-head-lines {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.row-subtitle,
	.row-note {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.row-subtitle {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		min-width: 0;
	}
	/* "Row 6" never breaks; a long name takes the second line instead. */
	.row-subtitle > span:first-child {
		flex: none;
	}
	.row-reason {
		color: var(--color-text-secondary);
	}
	.row-gap {
		color: var(--color-leveraged);
	}
	.row-summary {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-text-faint);
	}
	.row-diff {
		font-size: var(--text-heading);
		font-weight: 600;
		color: var(--color-leveraged);
	}
</style>
