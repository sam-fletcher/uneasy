<!-- EndgameVotePanel.svelte
  Takeover panel for RowStateAwaitEndgameVote: row 7 is over, the public record
  is running out of rows, and the whole table votes on how the game ends before
  row 8 begins (adr/ENDGAME_VOTE_AND_FINALE_PLAN.md §7).

  Same shape as MainCharacterChoicePanel — a single blocking takeover of the
  phase column, driven by a row-state kind, visible to everyone. The only
  difference between players is whether their own vote is cast: every seated
  player votes, and there is NO facilitator control of any kind here. No close,
  no force, no skip, no timeout. A non-responder stalls the game, which is
  intended (adr/FACILITATOR_POWERS_AUDIT.md); the pressure comes from the
  clocks on the player chips, the who-line and the notification system, not
  from a button.

  Plain on purpose: no frame, no tint, and no colour that carries a meaning.
  The panel is one step, set out by its heading and the gaps between its parts.
  Each ending is a choice, so each is the house chip (shared/Chip.svelte) and
  the one you picked has the bright gold border; the endings are told apart by
  their words, because a colour on one would lean on the vote. What each ending
  does sits under its chip as plain text, because a chip is a short label and
  these descriptions are paragraphs.

  This is the first and only time a player sees this screen, so it explains
  itself in full: what is happening and why now, both modes in plain language
  with their consequences, the running tally and the tie-break rule stated UP
  FRONT so a tie is never a surprise.

  The panel draws no heading and no list of who is still to vote: the step's
  heading ("How will the game end?") and its who-line, above it, are both of those
  (Round 8, "Screens outside a plan" in the decisions file: say it once).
-->
<script lang="ts">
	import '#lib/components/shared/statusText.css';
	import type { EndgameMode, EndingVoteEntry, Player } from '#lib/api/index.js';
	import { castEndingVote, getEndingVote } from '#lib/api/index.js';
	import { useWindowEvents } from '#lib/useWindowEvents.js';
	import { refresher } from '#lib/sync/refresher.js';
	import { EventTypes, TABLE_RESYNCED } from '#lib/sync/ws.js';
	import { ENDING_MODES, applyVoteCast, endingModeLabel, summariseEndingVote } from '#lib/endgameVote.js';
	import Chip from '#lib/components/shared/Chip.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { onDestroy, onMount } from 'svelte';

	interface Props {
		gameID: number;
		/** The seated roster — every one of them owes a vote. */
		players: Player[];
		currentPlayerID: number | null;
		/** The facilitator, named because ties break to their side. Null only in
		 *  the broken state where a table has no facilitator. */
		facilitatorID: number | null;
	}

	let { gameID, players, currentPlayerID, facilitatorID }: Props = $props();

	// What each mode actually does, in play. Wording matches the server's
	// endingModeConsequence (handler/ending_vote.go) so the panel and the
	// resolution log post tell the same story.
	const MODE_COPY: Record<EndgameMode, { blurb: string; cost: string }> = {
		smooth_landing: {
			blurb: 'The game winds down using normal plan preparation.',
			cost: 'No plan may be prepared that would resolve after row 13. Fewer plans are available each row until only the shortest fit.',
		},
		explosive_finale: {
			blurb: 'Everything lands at once.',
			cost: 'Each player may prepare one plan with a reduced delay in order to fit on row 13. Row 13 then resolves all plans without scenes in between.',
		},
	};

	// ── The ballot ────────────────────────────────────────────────────────────
	// Fetched on mount, after a resync and after every vote event, and patched at once by the event too.
	// Merging is keyed by player_id because the vote is an upsert: a changed vote replaces that player's
	// entry rather than adding a second one. Only the newest read lands (lib/sync/refresher.ts, lib/sync/latestOnly.ts):
	// an event sends no read of its own, so each one asks for a new read, and a slower older answer (a resync's,
	// held up while others voted) is dropped instead of putting the ballot back. A failed read assigns nothing
	// and is asked once more.
	let votes = $state<EndingVoteEntry[]>([]);
	// True once a ballot is on screen (a read landed, or a vote did): after that a failed read says nothing,
	// since an error beside "Your vote" reads as if the vote had failed. It is for the empty first screen.
	let loaded = $state(false);
	let loadError = $state('');
	let actionError = $state('');
	let busy = $state(false);

	const reads = refresher(
		() => getEndingVote(gameID),
		(state) => {
			votes = state.votes;
			loaded = true;
			loadError = '';
		},
		(e) => {
			loadError = e instanceof Error ? e.message : 'Could not load the vote.';
		},
	);
	onDestroy(reads.destroy);
	const refresh = reads.refresh;
	onMount(refresh);

	// The page's resync too: a vote cast while the socket was away was never broadcast to this phone.
	useWindowEvents([TABLE_RESYNCED], () => void refresh());
	useWindowEvents([EventTypes.EndgameVoteCast], (e) => {
		const cast = (e as CustomEvent<EndingVoteEntry>).detail;
		if (cast?.player_id != null) {
			votes = applyVoteCast(votes, cast);
			loaded = true;
		}
		void refresh(); // what the event does not say: a vote made while this phone was between sockets
	});

	const summary = $derived(summariseEndingVote({ votes, players, currentPlayerID }));

	// The tie-break, stated up front rather than revealed at the tie. Only
	// clause 2 (ties go the facilitator's way) is surfaced: with two modes a tie
	// needs an even split down the middle, so the facilitator is necessarily on
	// one side and clause 3 cannot fire. Name it when Long Campaign ships.
	// A snippet below, not a string, so the facilitator's name is drawn by <PlayerName>.
	const facilitator = $derived(players.find((p) => p.id === facilitatorID) ?? null);

	async function vote(mode: EndgameMode) {
		if (busy || mode === summary.myMode) return;
		busy = true;
		actionError = '';
		try {
			const state = await castEndingVote(gameID, mode);
			// The route answers with the whole ballot as it was when this vote was cast, which another
			// vote's event may have moved on from: only the viewer's own entry is theirs to apply from it
			// (nobody else changes it), and the read after it catches the rest up. The last vote also
			// resolves the game's ending mode and completes the deferred row advance server-side; the
			// row_state.changed that follows swaps this panel away.
			const mine = state.votes.find((v) => v.player_id === currentPlayerID);
			if (mine) {
				votes = applyVoteCast(votes, mine);
				loaded = true;
			}
			void refresh();
		} catch (e) {
			actionError = e instanceof Error ? e.message : 'Could not record your vote.';
		} finally {
			busy = false;
		}
	}
</script>

{#snippet tieBreak()}{#if facilitatorID != null && facilitatorID === currentPlayerID}If the vote ties, your side wins:
		ties go to the facilitator.{:else if facilitator == null}If the vote ties, the facilitator's side wins.{:else}If the
		vote ties, <PlayerName player={facilitator} />'s side wins: ties go to the facilitator.{/if}{/snippet}

<div class="endgame-vote">
	<p class="lede">The public record is running out of rows, so it's time to vote on how the game ends.</p>

	<div class="modes" role="group" aria-label="Ending modes">
		{#each ENDING_MODES as mode (mode)}
			{const mine = $derived(summary.myMode === mode)}
			{const count = $derived(summary.counts[mode])}
			<div class="mode">
				<div class="mode-head">
					<Chip selected={mine} disabled={busy} aria-describedby="mode-text-{mode}" onclick={() => vote(mode)}>
						{endingModeLabel(mode)}
					</Chip>
					<span class="mode-count">{count} {count === 1 ? 'vote' : 'votes'}</span>
					{#if mine}<span class="status-word">Your vote</span>{/if}
				</div>
				<div class="mode-text" id="mode-text-{mode}">
					<p class="mode-blurb">{MODE_COPY[mode].blurb}</p>
					<p class="mode-cost">{MODE_COPY[mode].cost}</p>
				</div>
			</div>
		{/each}
	</div>

	{#if actionError}<ErrorText message={actionError} />{/if}
	{#if loadError && !loaded}<ErrorText message={loadError} />{/if}

	<!-- Where the vote stands and the rule for a tie, apart from the two endings
	     above it. Who still owes a vote is the who-line's, so it isn't repeated. -->
	<!-- Only the tally is a live region: every vote changes it, and re-reading the
	     rules after it each time would be noise. -->
	<p class="standing">
		<span role="status">{summary.votedCount} of {summary.seatedCount} votes in.</span>{' '}{#if summary.myMode}You may
			change your vote until the last one lands.{' '}{/if}{@render tieBreak()}
	</p>
</div>

<style>
	/* Set out by the gaps, with no frame, and no side padding of its own: it sits
	   in the Main Event's step column, under that step's heading, so it shares the
	   heading's left edge. 24 between blocks, as on every screen outside a plan. */
	.endgame-vote {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}
	.lede {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.5;
	}

	/* Always one column. The phase column is phone-width at every viewport
	   (docs/style/layout-widths.md "Layout widths"), so two endings side by side would be
	   cramped everywhere rather than roomy anywhere. Each ending is its chip and
	   its two paragraphs; the gap between endings is wider than the gap inside
	   one, so the spacing shows which words belong to which chip. */
	.modes {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}
	.mode {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}

	/* The chip, then its running tally and, on the one you picked, the words
	   that say so (the gold border alone isn't a signal for everyone). */
	.mode-head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-3);
	}
	.mode-count {
		font-size: var(--text-small);
		font-variant-numeric: tabular-nums;
		color: var(--color-text-faint);
	}

	.mode-text {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.mode-blurb,
	.mode-cost {
		margin: 0;
		line-height: 1.4;
	}
	.mode-blurb {
		font-size: var(--text-body);
	}
	.mode-cost {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* The tally and the tie-break are one small paragraph. */
	.standing {
		margin: 0;
		font-size: var(--text-small);
		line-height: 1.5;
		color: var(--color-text-secondary);
	}
</style>
