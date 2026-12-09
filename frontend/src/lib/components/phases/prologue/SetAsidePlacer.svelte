<!-- SetAsidePlacer.svelte
  Ordering the unranked players on a track (game.prologue_ranking_step ===
  place_set_asides_X): the players who put no cards on it, in a list of names and
  arrows. The track's top-ranked player moves them; everyone else sees the list
  read-only. When there's only one such player the server places them itself and
  this component is never shown.

  THE LIST HOLDS NAMES AND ARROWS, and nothing else. The board above it shows each
  player at their tentative rank in a dashed outline (TrackBoard's `placing`), so
  the "Rank 3" labels that used to sit in each row only repeated it. There is no
  heading either: the play area's step heading, "Order the unranked players on
  Power", is the screen's one heading.

  "Set-aside" as a noun is gone from the screen. It appeared on this one step,
  undefined, and the book uses "set aside" only as a verb. The sentence says what
  happened instead: these players put no cards on the track.

  The vocabulary: "order", not "rank". Their ranks are already fixed at the foot of
  the track, and "rank" is the noun on the board beside it.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import '#lib/components/shared/actionButton.css';
	import type { Player } from '#lib/api/index.js';

	interface Props {
		players: Player[];
		/** The unranked players, in the order they would take the open ranks. */
		setAsideOrdering: number[];
		topTrackPlayerID: number;
		/** The track's name, as the board's header says it ("Power"). */
		trackName: string;
		isMyTurn: boolean;
		busy?: boolean;
		onReorder: (next: number[]) => void;
		onConfirm: () => void;
	}

	let {
		players,
		setAsideOrdering,
		topTrackPlayerID,
		trackName,
		isMyTurn,
		busy = false,
		onReorder,
		onConfirm,
	}: Props = $props();

	const nameOf = (id: number) => players.find((p) => p.id === id)?.display_name ?? 'player';

	function move(i: number, dir: -1 | 1) {
		const j = i + dir;
		if (j < 0 || j >= setAsideOrdering.length) return;
		const next = [...setAsideOrdering];
		[next[i], next[j]] = [next[j], next[i]];
		onReorder(next);
	}
</script>

<div class="placer">
	<!-- Source: Prologue rules, ordering the players who put no cards on a track:
	     the player at the top of the track decides their order (the server's
	     PlaceSetAsides check is the same rule). -->
	<p class="placer-sentence">
		{#each setAsideOrdering as pid, i (pid)}{#if i > 0}{i === setAsideOrdering.length - 1
					? ' and '
					: ', '}{/if}<PlayerName {players} id={pid} />{/each}
		put no cards on {trackName}.
		{#if isMyTurn}
			You top the track, so you choose their order.
		{:else}
			<PlayerName {players} id={topTrackPlayerID} /> tops the track, so
			<PlayerName {players} id={topTrackPlayerID} /> chooses their order.
		{/if}
	</p>

	<ol class="placer-list">
		{#each setAsideOrdering as pid, i (pid)}
			<li class="placer-row">
				<span class="placer-name"><PlayerName {players} id={pid} label size={12} /></span>
				{#if isMyTurn}
					<div class="placer-controls">
						<button
							type="button"
							class="arrow"
							aria-label={`Move ${nameOf(pid)} up`}
							disabled={i === 0 || busy}
							onclick={() => move(i, -1)}
						>
							↑
						</button>
						<button
							type="button"
							class="arrow"
							aria-label={`Move ${nameOf(pid)} down`}
							disabled={i === setAsideOrdering.length - 1 || busy}
							onclick={() => move(i, 1)}
						>
							↓
						</button>
					</div>
				{/if}
			</li>
		{/each}
	</ol>

	{#if isMyTurn}
		<button type="button" class="action-btn primary confirm" onclick={onConfirm} disabled={busy}>
			{busy ? '…' : 'Confirm order'}
		</button>
	{/if}
</div>

<style>
	.placer {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.placer-sentence {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}
	/* A list: a hairline between rows, no boxes. The arrows are the controls. */
	.placer-list {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
	}
	.placer-row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: 52px;
		border-bottom: 1px solid var(--color-border);
	}
	.placer-name {
		flex: 1;
		min-width: 0;
		font-size: var(--text-body);
	}
	.placer-controls {
		display: flex;
		gap: var(--space-2);
	}
	/* A control: neutral border, a control's corner, 44px each way. A disabled one
	   goes faint throughout (the greying is the whole signal). */
	.arrow {
		width: var(--size-tap);
		height: var(--size-tap);
		box-sizing: border-box;
		background: var(--color-surface);
		color: var(--color-text);
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		font-size: var(--text-heading);
		cursor: pointer;
	}
	/* A watcher's copy draws the actor's arrows as the actor sees them (lib/copyGuard.ts marks them
	   aria-disabled and keeps them still, with data-copy-inert, which is left out here), like .action-btn. */
	/* :global, because copyGuard sets the attribute at run time and the compiler would drop a selector for
	   an attribute no markup here writes. */
	.arrow:disabled,
	.arrow:global([aria-disabled='true']:not([data-copy-inert])) {
		color: var(--color-text-faint);
		border-color: var(--color-border);
		cursor: not-allowed;
	}
	.arrow:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	.confirm {
		align-self: flex-start;
	}
</style>
