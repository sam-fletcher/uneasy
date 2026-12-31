<!-- StandingsRecap.svelte
  How the table stands, as one component: the track board, a row per player, and
  Laws and Rumors. The Prologue's closing stage draws it under "I'm ready" as the
  overview of the Main Event ("The stage is set"), and the end screen draws it as
  "Final standings" (phases/EndedView), so it takes the board and
  the players as data and assumes nothing about the Prologue: no cards, no
  commitments, no step.

  WHAT IT SHOWS, top to bottom (docs/style/components/prologue.md, "The Prologue"):
    1. The track board: every player at their real place, the dummies' ranks left
       empty so nothing is renumbered and no line has to explain it. At the closing it
       carries each player's number and, only when two are level, one generic line
       ("Ties go to whoever finished claiming first."); the game names no winner.
    2. Laws and Rumors as two › rows side by side, each with its log mark (the
       scales, the speech bubbles) and a count, each opening its tab on the Public
       Record. They carry no "new" dot of their own: a new law or rumor already
       marks the tab. Half a row (about 160px) holds the mark, word, count and
       arrow, and each half keeps its own line, so the pair reads as two rows of a
       list, not as tabs. Laws and rumors have narrative weight but no mechanical
       weight, so they have power only if players remember them; that is why they
       are here and not a block of their own text. They sit between the board and the player
       rows (owner, 2026-12-15).
    3. A row per player, in seat order: the player's shape and name, their assets
       counted by type (the four type icons, each with a number), and a › that
       opens their retinue. Assets are shown because they measure how a player did
       as much as ranks do.

  Every row that opens something is a › row (RowMark kind="arrow"): it opens
  ELSEWHERE (a sheet, another pane), so it takes the arrow and never a caret
  (tapRow.css, RowMark.svelte). A row with nothing to open (its callback is not
  passed) is a plain line: no button, no ›, and no hover, because the arrow is the
  only thing that says a row can be pressed.
-->
<script lang="ts">
	import InControl from '#lib/components/shared/InControl.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import LogMark from '#lib/components/LogMark.svelte';
	import TrackBoard from '#lib/components/phases/prologue/TrackBoard.svelte';
	import '#lib/components/shared/tapRow.css';
	import type { Asset, Law, Player, PrologueScore, Ranking, Rumor } from '#lib/api/index.js';
	import { RETINUE_TYPE_ORDER, retinueTallies } from '#lib/prologue/closing.js';

	interface Props {
		players: Player[];
		rankings: Ranking[];
		/** What each player scored on each track when the rankings were written: the closing passes it,
		 *  and the board then shows the numbers and, if there is a tie, its one generic line. The end screen
		 *  passes none, because its ranks have moved since. */
		scores?: PrologueScore[];
		assets: Asset[];
		laws: Law[];
		rumors: Rumor[];
		currentPlayerID: number | null;
		/** Opens that player's retinue. Absent: the rows are plain lines with no ›. */
		onOpenRetinue?: (playerID: number) => void;
		/** Open the Public Record on its Laws / Rumors tab. Absent: a plain line with no ›. */
		onOpenLaws?: () => void;
		onOpenRumors?: () => void;
	}

	const {
		players,
		rankings,
		scores,
		assets,
		laws,
		rumors,
		currentPlayerID,
		onOpenRetinue,
		onOpenLaws,
		onOpenRumors,
	}: Props = $props();

	const tallies = $derived(retinueTallies(players, assets));
	const rows = $derived(
		[...players]
			.sort((a, b) => (a.seat_order ?? Infinity) - (b.seat_order ?? Infinity))
			.map((p) => ({ player: p, tally: tallies.find((t) => t.playerID === p.id) })),
	);

	// The row's aria-label restates the counts, because a labelled button hides its
	// inner text from assistive tech.
	const TYPE_LABELS: Record<Asset['asset_type'], string> = {
		peer: 'Peers',
		artifact: 'Artifacts',
		resource: 'Resources',
		holding: 'Holdings',
	};
	function rowLabel(p: Player, counts: Record<Asset['asset_type'], number> | undefined): string {
		const who = p.id === currentPlayerID ? 'your' : `${p.display_name}'s`;
		const by = counts
			? ` — ${RETINUE_TYPE_ORDER.map((type) => `${TYPE_LABELS[type]} ${counts[type]}`).join(', ')}`
			: '';
		return `View ${who} retinue${by}`;
	}
</script>

<!-- One row's content, drawn once for the › button and the plain line alike. -->
{#snippet playerContent(player: Player, tally: (typeof rows)[number]['tally'])}
	<span class="recap-name">
		<PlayerName {player} label size={12} name={player.id === currentPlayerID ? 'You' : undefined} />
	</span>
	{#if tally}
		<span class="tally">
			{#each RETINUE_TYPE_ORDER as type (type)}
				<span class={['tally-count', { zero: tally.counts[type] === 0 }]}>
					<AssetTypeIcon {type} size={14} />
					<span class="tally-num">{tally.counts[type]}</span>
				</span>
			{/each}
		</span>
	{/if}
{/snippet}
{#snippet recordContent(family: string, word: string, count: number)}
	<span class="record-mark" aria-hidden="true"><LogMark {family} /></span>
	<span class="record-word">{word}</span>
	<span class="record-count">{count}</span>
{/snippet}

<section class="recap" aria-label="How the table stands">
	<TrackBoard {players} {rankings} {currentPlayerID} {scores} />

	<div class="recap-list">
		<div class="record-pair">
			{#if onOpenLaws}
				<button type="button" class="tap-row record-row" onclick={onOpenLaws}>
					<InControl>{@render recordContent('law', 'Laws', laws.length)}</InControl>
					<RowMark kind="arrow" />
				</button>
			{:else}
				<div class="tap-row record-row">{@render recordContent('law', 'Laws', laws.length)}</div>
			{/if}
			{#if onOpenRumors}
				<button type="button" class="tap-row record-row" onclick={onOpenRumors}>
					<InControl>{@render recordContent('rumor', 'Rumors', rumors.length)}</InControl>
					<RowMark kind="arrow" />
				</button>
			{:else}
				<div class="tap-row record-row">{@render recordContent('rumor', 'Rumors', rumors.length)}</div>
			{/if}
		</div>

		{#each rows as { player, tally } (player.id)}
			{#if onOpenRetinue}
				<button
					type="button"
					class="tap-row recap-row"
					aria-label={rowLabel(player, tally?.counts)}
					onclick={() => onOpenRetinue(player.id)}
				>
					<InControl>{@render playerContent(player, tally)}</InControl>
					<RowMark kind="arrow" />
				</button>
			{:else}
				<div class="tap-row recap-row">
					{@render playerContent(player, tally)}
				</div>
			{/if}
		{/each}
	</div>
</section>

<style>
	.recap {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
	.recap-list {
		display: flex;
		flex-direction: column;
	}

	/* A player row: the player, then the retinue by type, then the arrow. */
	.recap-row {
		gap: var(--space-2);
	}
	.recap-name {
		flex: 1;
		min-width: 0;
		font-size: var(--text-body);
	}
	.tally {
		display: inline-flex;
		align-items: center;
		gap: var(--space-3);
		flex: none;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	.tally-count {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.tally-count.zero {
		opacity: 0.4;
	}

	/* Laws and Rumors: two halves of one line, each its own › row. */
	.record-pair {
		display: flex;
		gap: var(--space-5);
	}
	.record-row {
		flex: 1;
		min-width: 0;
		gap: var(--space-2);
	}
	.record-mark {
		display: block;
		flex: none;
		width: 18px;
		height: 18px;
		color: var(--color-text-secondary);
	}
	.record-word {
		flex: 1;
		min-width: 0;
		font-size: var(--text-body);
		color: var(--color-text);
	}
	.record-count {
		font-size: var(--text-body);
		color: var(--color-text-secondary);
	}
</style>
