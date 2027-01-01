<!-- MakeWar/PeaceFlow.svelte
  Open peace-proposal display + accept/reject voting. Proposing peace is
  not done here — it's an option inside the cost-of-battle picker, since
  proposing replaces paying cost that row. The proposer's own screen also
  takes the terms back here; a proposer watching a voter's copy does it
  below the copy (MakeWarPanel).
-->
<script lang="ts">
	import QuotedText from '../shared/QuotedText.svelte';
	import PlayerNames from '#lib/components/shared/PlayerNames.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import WithdrawPeace from './WithdrawPeace.svelte';
	import '#lib/components/shared/actionButton.css';
	import { votePeace, type Player, type WarStateResponse } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';

	type Proposal = NonNullable<WarStateResponse['open_proposal']>;

	let {
		proposal,
		planID,
		players,
		currentPlayerID,
		amFullParticipant,
		waitsOnOlder = false,
		onChanged,
		rereadWar,
		setError,
	}: {
		proposal: Proposal;
		planID: number;
		players: Player[];
		currentPlayerID: number | null;
		amFullParticipant: boolean;
		/** An older war pays its cost of battle first, so this war's vote is not open yet. */
		waitsOnOlder?: boolean;
		onChanged: () => Promise<void> | void;
		/** Reads the war and the assets again, after a move refused for what was sent (a 400). */
		rereadWar: () => void;
		setError: (msg: string) => void;
	} = $props();

	const myProposalVote = $derived(proposal.votes.find((v) => v.player_id === currentPlayerID) ?? null);
	const canVoteProposal = $derived(
		amFullParticipant && !waitsOnOlder && proposal.proposer_id !== currentPlayerID && !myProposalVote,
	);

	let voteBusy = $state(false);
	async function castVote(accepted: boolean) {
		if (voteBusy) return;
		voteBusy = true;
		// Held from the tap: it reports about the terms tapped on, which may be gone by the answer.
		const report = setError;
		report('');
		try {
			await votePeace(planID, proposal.id, accepted);
			await onChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not vote.');
			await afterFailedMove(e, rereadWar);
		} finally {
			voteBusy = false;
		}
	}
</script>

<!-- The terms and who has accepted them are one part of the step, quoted like the casus belli;
     what you do about them is the next. -->
<div class="terms">
	<QuotedText text={proposal.terms}>
		{#snippet label()}<PlayerName {players} id={proposal.proposer_id} />'s peace terms{/snippet}
	</QuotedText>
	<p class="choices-note accepted">
		Accepted by:
		{#if proposal.votes.filter((v) => v.accepted).length === 0}
			nobody yet
		{:else}
			<PlayerNames {players} ids={proposal.votes.filter((v) => v.accepted).map((v) => v.player_id)} />
		{/if}
	</p>
</div>

<div class="choices-section">
	{#if canVoteProposal}
		<div class="form-actions">
			<button class="action-btn primary" onclick={() => castVote(true)} disabled={voteBusy}>
				{voteBusy ? '…' : 'Accept'}
			</button>
			<button class="action-btn secondary" onclick={() => castVote(false)} disabled={voteBusy}>
				{voteBusy ? '…' : 'Reject'}
			</button>
		</div>
		<EndsNote
			show={proposal.awaiting.length === 1 && proposal.votes.every((v) => v.accepted)}
			text="Everyone else has accepted: if you accept, the war ends in peace. A rejection keeps it going."
		/>
	{:else if waitsOnOlder}
		<p class="choices-note muted">The older war pays its cost of battle first. The vote opens once it is settled.</p>
	{:else if myProposalVote}
		<p class="choices-note muted">
			You voted: {myProposalVote.accepted ? 'accept' : 'reject'}
		</p>
	{:else if !amFullParticipant}
		<p class="choices-note muted">Only active war participants vote on peace.</p>
	{/if}
	{#if proposal.proposer_id === currentPlayerID}
		<WithdrawPeace {planID} proposalID={proposal.id} {onChanged} {rereadWar} {setError} />
	{/if}
</div>

<style>
	.accepted {
		text-align: center;
	}
</style>
