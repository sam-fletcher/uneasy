<!-- Propaganda/GivePeer.svelte
  Mar, give_peer: one of the preparer's peers leaves their retinue and is handed to
  another player. The player acting works the live form; every other player sees the same
  picker greyed out and inert, with no button (the pickers take readOnly: their cards are
  not form controls, so the disabled fieldset alone would not stop the keyboard). Built from
  the preparer's public retinue. With no peer left to give, the pick can be skipped.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { spGivePeer, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import CardPicker from '../CardPicker.svelte';
	import PlayerChips from '../PlayerChips.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import MainCharacterNote from '../shared/MainCharacterNote.svelte';
	import { playersExcept } from '../shared';
	import { useUnansweredMove } from '#lib/plans/unansweredMove.svelte.js';
	import type { PlanContext } from '../types';
	import { LAST_STEP_TEXT, type PropagandaScene } from './shared';

	let {
		ctx,
		plan,
		scene,
		forfeit,
		forfeitBusy,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: PropagandaScene;
		/** Skip this pick for want of a target (AfterChoices owns the flag its two skips share). */
		forfeit: (step: 'give_peer') => void;
		forfeitBusy: boolean;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const assets = $derived(ctx.assets);
	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const amChoiceActor = $derived(scene.amChoiceActor);

	// Pick one of the preparer's peers and a recipient player.
	let givePeerID = $state<number | null>(null);
	let giveToPlayerID = $state<number | null>(null);
	let giveBusy = $state(false);
	// A peer no longer in the retinue is not a pick.
	const picked = $derived(scene.preparerPeers.some((a) => a.id === givePeerID) ? givePeerID : null);
	// The peer picked, so the line under the button can say whose main character it is.
	const chosenPeer = $derived(picked == null ? null : assets.find((a) => a.id === picked));
	const unanswered = useUnansweredMove(() => scene.givePeerDone);
	async function submitGivePeer(p: Plan) {
		if (giveBusy || picked == null || giveToPlayerID == null) return;
		giveBusy = true;
		error = '';
		try {
			const [peer, to] = [picked, giveToPlayerID];
			unanswered.sent(scene.givePeerDone, [peer, to], () => {
				if (givePeerID !== peer || giveToPlayerID !== to) return;
				givePeerID = null;
				giveToPlayerID = null;
			});
			await spGivePeer(p.id, peer, to);
			unanswered.answered();
			givePeerID = null;
			giveToPlayerID = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not give up peer.';
			unanswered.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			giveBusy = false;
		}
	}
</script>

{#snippet noPeersToGive()}<PlayerName {players} id={plan.preparer_id} reader possessive start /> retinue has no peers to give.{/snippet}

<div class="plan-form">
	<p class="choices-header">Give up a peer</p>
	<p class="ft-prompt">
		{#if amChoiceActor}
			A peer leaves <PlayerName {players} id={plan.preparer_id} reader possessive /> retinue. Hand it to another player.
		{:else}
			A peer leaves <PlayerName {players} id={plan.preparer_id} reader possessive /> retinue, to be handed to another player.
		{/if}
		{#if scene.givePeerPicked > 1}{scene.givePeerPicked - scene.givePeerDone} of {scene.givePeerPicked} remaining.{/if}
	</p>
	<CardPicker
		label="Peer to give up"
		items={scene.preparerPeers}
		{players}
		emptyMessage={noPeersToGive}
		selected={picked}
		onSelect={(id) => (givePeerID = id)}
	/>
	{#if scene.preparerPeers.length === 0}
		<p class="choices-note muted">Nothing left to give — this pick has no valid target.</p>
		{#if amChoiceActor}
			<button class="action-btn primary" onclick={() => forfeit('give_peer')} disabled={forfeitBusy}>
				{forfeitBusy ? '…' : 'Skip — no valid targets'}
			</button>
			<EndsNote show={scene.stepsOwed === scene.givePeerPicked - scene.givePeerDone} text={LAST_STEP_TEXT} />
		{/if}
	{:else}
		<PlayerChips
			players={playersExcept(players, plan.preparer_id)}
			isActive={(pl) => giveToPlayerID === pl.id}
			onSelect={(pl) => (giveToPlayerID = pl.id)}
		/>
		{#if amChoiceActor}
			<button
				class="action-btn primary"
				onclick={() => submitGivePeer(plan)}
				disabled={giveBusy || picked == null || giveToPlayerID == null}
			>
				{giveBusy ? '…' : 'Give up peer'}
			</button>
			<MainCharacterNote asset={chosenPeer} {players} />
			<EndsNote show={scene.stepsOwed === 1} text={LAST_STEP_TEXT} />
		{/if}
	{/if}
</div>
