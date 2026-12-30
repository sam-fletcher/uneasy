<!-- Festivity/ChallengeBanner.svelte
  Display + accept/decline UI for an outstanding duel challenge. While
  this is present, all other festivity actions pause. Targets who took
  `accept_duels` cannot decline.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import '#lib/components/shared/actionButton.css';
	import { respondChallenge, type Player } from '#lib/api/index.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { StepLine } from '#lib/plans/stepLine.svelte.js';

	type Challenge = { challenger_id: number; target_id: number; duel_type?: 'arms' | 'wits'; notes?: string };

	let {
		planID,
		challenge,
		players,
		currentPlayerID,
		mustAccept,
		onPlansChanged,
	}: {
		planID: number;
		challenge: Challenge;
		players: Player[];
		currentPlayerID: number | null;
		mustAccept: boolean;
		onPlansChanged: () => void;
	} = $props();

	const challengeIsForMe = $derived(currentPlayerID != null && challenge.target_id === currentPlayerID);
	// The target reads "you"; a watcher's copy of their screen names them (design principle 10).
	const readerID = useReader();

	let respondBusy = $state(false);
	// Filed under the challenge it answers: a page that was behind can go straight to another one.
	const line = new StepLine(() => `${challenge.challenger_id}:${challenge.target_id}`);

	async function onRespond(accept: boolean) {
		if (respondBusy) return;
		respondBusy = true;
		line.text = '';
		try {
			await respondChallenge(planID, accept, challenge.challenger_id);
			onPlansChanged();
		} catch (e) {
			line.text = e instanceof Error ? e.message : 'Could not respond.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			respondBusy = false;
		}
	}
</script>

<div class="choices-section">
	<p class="choices-header">Duel challenge</p>
	<p class="ft-prompt">
		<PlayerName {players} id={challenge.challenger_id} /> challenges
		<PlayerName {players} id={challenge.target_id} />{#if challenge.duel_type}{' '}to a duel of {challenge.duel_type}{/if}.
	</p>
	{#if challenge.notes}
		<p class="plan-notes">"{challenge.notes}"</p>
	{/if}
	{#if challengeIsForMe}
		{#if line.text}<ErrorText message={line.text} variant="panel" />{/if}
		<div class="step-actions">
			<button class="action-btn primary" onclick={() => onRespond(true)} disabled={respondBusy}>
				{respondBusy ? '…' : 'Accept challenge'}
			</button>
			<button class="action-btn secondary" onclick={() => onRespond(false)} disabled={respondBusy || mustAccept}>
				Decline
			</button>
		</div>
		<!-- Said on the page: a greyed button explained only by a tooltip says
		     nothing on a touch screen, which has no hover. -->
		{#if mustAccept}
			<p class="choices-note muted">
				{#if readerID() === challenge.target_id}You must accept any duel challenge during this event, so you can't
					decline.{:else}<PlayerName {players} id={challenge.target_id} /> must accept any duel challenge during this event,
					so they can't decline.{/if}
			</p>
		{/if}
	{:else}
		<p class="choices-note muted">Awaiting the target's response. All festivity actions are paused.</p>
	{/if}
</div>
