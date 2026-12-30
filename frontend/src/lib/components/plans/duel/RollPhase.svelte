<!-- Duel/RollPhase.svelte
  Final-roll phase: the bouts feed accumulated dice into the plan's dice
  roll (handled by the parent's <DiceRollPanel>). Once it resolves, the
  winner takes N of the loser's staked assets:
    make → preparer's side wins, takes `result` staked assets from the target.
           The server gives the claim to planActors().recipientID, and the
           choice of which to the decider (a Make Demands perform-steps
           stand-in, else the preparer).
    mar  → target wins,   takes `adjusted_difficulty` staked assets from the
           preparer

  On a make the pick is only offered when it is one: if the preparer's budget
  covers every stake the loser put up (or is zero) the server applies the claim
  itself as the roll resolves, and the duel completes without a click.
  On a mar the opponent always decides, because the book says they MAY take: they
  take the staked assets (all of them, or a pick when the difficulty is smaller than
  the pile) or spare the loser, all or nothing. The count is never negotiable.

  Whenever there is a decision it is one list and one main button, no take-or-spare
  layer in front. The loser's staked assets are listed at once and the button's label
  follows the pick: "Spare alice" with nothing ticked (a mar only), "Pick 1 more" while
  short of the count (disabled), "Take 2 staked assets" at the full count. Fewer than
  the count is never submitted: a make's take is mandatory (book p.60) and a mar's is
  all or nothing (owner ruling 2026-11-03), and the server refuses anything else
  (pduelCheckSpare / ApplyChoice).
-->
<script lang="ts" module>
	/**
	 * What the one button does for a pick of `picked` out of `count`. A mar's opponent
	 * with nothing ticked spares the loser; anything short of the count waits, because
	 * a make's take is mandatory and a mar's is all or nothing. Exported so the states
	 * are pinned without ticking boxes in a render test.
	 */
	export type TakeButton =
		| { kind: 'spare'; disabled: false }
		| { kind: 'more'; disabled: true; need: number }
		| { kind: 'over'; disabled: true; extra: number }
		| { kind: 'take'; disabled: false };
	export function takeButton(outcome: 'make' | 'mar', picked: number, count: number): TakeButton {
		if (outcome === 'mar' && picked === 0) return { kind: 'spare', disabled: false };
		if (picked < count) return { kind: 'more', disabled: true, need: count - picked };
		if (picked > count) return { kind: 'over', disabled: true, extra: picked - count };
		return { kind: 'take', disabled: false };
	}
</script>

<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import '#lib/components/shared/actionButton.css';
	import { makeChoice, type Asset, type DiceRoll, type DuelStake, type Plan, type Player } from '#lib/api/index.js';
	import CardPicker from '../CardPicker.svelte';
	import DemandHandBeside from '../demand/DemandHandBeside.svelte';
	import { duelTakerID, planActors } from '../shared';
	import type { DuelRes } from './shared';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import { afterFailedMove } from '#lib/plans/stepError.js';

	let {
		plan,
		plans,
		duelRes,
		players,
		assets,
		currentPlayerID,
		stakes,
		activeRoll,
		rollOutcome,
		initialPicked = [],
		onPlansChanged,
	}: {
		plan: Plan;
		/** Every plan at the table, for the Make Demands stand-in and keeper. */
		plans: Plan[];
		duelRes: DuelRes;
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		stakes: DuelStake[];
		activeRoll: DiceRoll | null;
		rollOutcome: 'make' | 'mar' | null;
		initialPicked?: number[];
		onPlansChanged: () => void;
	} = $props();

	const takeCount = $derived.by(() => {
		if (!activeRoll || rollOutcome == null) return 0;
		if (rollOutcome === 'make') return activeRoll.result ?? 0;
		return activeRoll.adjusted_difficulty ?? activeRoll.difficulty;
	});
	// A make's pick is made by the perform-steps stand-in (deciderID), a mar's by the challenged
	// player. Who the stakes go to is `duelTakerID`: the keep-assets winner where the preparer's side
	// gains, and also on a mar when the challenged player is hosting the festivity the duel was
	// fought at (RULINGS, Make Demands, "Keep-assets follows").
	const actors = $derived(planActors(plan, plans));
	const takerID = $derived(rollOutcome == null ? null : duelTakerID(plan, plans, rollOutcome));
	const claimantID = $derived(
		rollOutcome == null ? null : rollOutcome === 'make' ? actors.deciderID : plan.target_player_id,
	);
	const loserID = $derived(
		rollOutcome == null ? null : rollOutcome === 'make' ? plan.target_player_id : plan.preparer_id,
	);
	const amClaimant = $derived(claimantID != null && currentPlayerID === claimantID);
	const loserStakes = $derived(stakes.filter((s) => s.player_id === loserID));
	// The take operates on the loser's staked Asset records; CardPicker wants
	// Asset objects, so resolve each stake's asset (dropping any that have since
	// been destroyed: a destroyed asset can't be taken).
	const loserStakeAssets = $derived(
		loserStakes
			.map((s) => assets.find((a) => a.id === s.asset_id))
			.filter((a): a is Asset => a != null && !a.is_destroyed),
	);
	const effectiveTake = $derived(Math.min(takeCount, loserStakeAssets.length));
	const choicesApplied = $derived(duelRes.phase === 'done');
	// The winner is only asked when the claim is a real subset pick. When the
	// budget covers every stake the loser put up, "take all" is the one legal
	// answer, and when it's zero there is nothing to take — the server settles
	// both the moment the roll lands (pduelResolveClaim), so no picker here.
	// design principle 3: if you can't name the decision, it
	// isn't a step.
	const claimIsAChoice = $derived(effectiveTake > 0 && effectiveTake < loserStakeAssets.length);
	// A mar's opponent may spare the loser, so with anything to take they decide
	// even when "take all" is the only way to take (principle 6).
	const marMayBeSpared = $derived(rollOutcome === 'mar' && loserStakeAssets.length > 0);
	const needsDecision = $derived(claimIsAChoice || marMayBeSpared);

	// `initialPicked` seeds the ticks, for a render test (svelte/server can't click).
	// svelte-ignore state_referenced_locally
	let takeSelectionIDs = $state<number[]>(initialPicked);
	let takeBusy = $state(false);
	let takeError = $state('');

	// Only what is still on the table counts: a ticked staked asset that has left the
	// list (destroyed) must neither count towards the button nor be sent (the server
	// would answer 422). Nothing in play destroys one while a take waits (see pduelClaimable).
	const liveSelection = $derived(takeSelectionIDs.filter((id) => loserStakeAssets.some((a) => a.id === id)));
	const button = $derived(takeButton(rollOutcome ?? 'make', liveSelection.length, effectiveTake));

	/** Whether the panel leaves its read's line `words` unsaid: the take's button is saying them, or the take is
	 *  out (a failed one asks for the table, and a load that gets through has the duel read again). One lost
	 *  connection, one line. */
	export function speaksFor(words: string): boolean {
		return takeBusy || takeError === words;
	}

	async function submit(choices: string[]) {
		if (takeBusy) return;
		takeBusy = true;
		takeError = '';
		try {
			await makeChoice(plan.id, rollOutcome!, choices);
			takeSelectionIDs = [];
			onPlansChanged();
		} catch (e) {
			takeError = e instanceof Error ? e.message : 'Could not apply duel result.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			takeBusy = false;
		}
	}

	const submitMain = () => (button.kind === 'spare' ? submit(['spare']) : submit(liveSelection.map(String)));
</script>

<!-- While the dice are out the roll is the open step and carries its own heading, so
     nothing here is drawn until it lands. The roll says only the take: the bouts'
     finished line above already states the dice (BoutsLine), so there is no heading
     for the roll itself and no sentence about the dice feeding it. -->
{#if rollOutcome != null && !choicesApplied}
	<div class="choices-section">
		{#snippet claimNote()}
			<p class="choices-note">
				{#if marMayBeSpared}
					<PlayerName {players} id={plan.target_player_id} /> may take {effectiveTake}
					{effectiveTake === 1 ? 'staked asset' : 'staked assets'} from
					<PlayerName {players} id={loserID} />{#if takerID !== plan.target_player_id && takerID !== loserID}
						{' '}for <PlayerName {players} id={takerID} />, or spare <PlayerName {players} id={loserID} />.
					{:else}, or spare them.{/if}
				{:else}
					<PlayerName {players} id={takerID === loserID ? plan.preparer_id : takerID} /> takes {effectiveTake}
					{effectiveTake === 1 ? 'staked asset' : 'staked assets'} from
					<PlayerName {players} id={loserID} />.
				{/if}
				{#if takerID === loserID}
					Anything taken stays with <PlayerName {players} id={loserID} />.
				{/if}
				Afterwards, every staked asset on both sides is leveraged.
			</p>
		{/snippet}
		<!-- One hand for the step, not one per staked card. It draws nothing unless the taker is not
		     the victor. A mar redirects only for a host at their own festivity. -->
		<DemandHandBeside
			{plan}
			{plans}
			{players}
			claim={rollOutcome}
			gain={rollOutcome === 'make' ? 'propose_duel/step/claim' : 'host_festivity/step/duel_claim'}
		>
			{@render claimNote()}
		</DemandHandBeside>
		{#if !needsDecision}
			<p class="choices-note muted">
				{effectiveTake === 0 ? 'Nothing to take — settling the duel.' : 'Nothing to choose — settling the duel.'}
			</p>
		{:else if amClaimant}
			<!-- The whole pile at once; the count is the cap, and the one button follows
			     the pick (see the header). The heading above already says take or spare. -->
			<CardPicker
				label="Check the staked assets to take"
				labelHidden
				items={loserStakeAssets}
				{players}
				multi
				max={effectiveTake}
				selectedMulti={liveSelection}
				onSelectMulti={(ids) => (takeSelectionIDs = ids)}
			/>
			{#if takeError}<ErrorText message={takeError} variant="panel" />{/if}
			<div class="step-actions">
				<button class="action-btn primary" onclick={submitMain} disabled={takeBusy || button.disabled}>
					{#if takeBusy}…
					{:else if button.kind === 'spare'}Spare <PlayerName {players} id={loserID} />
					{:else if button.kind === 'more'}Pick {button.need} more
					{:else if button.kind === 'over'}Untick {button.extra}
					{:else}Take {effectiveTake} staked {effectiveTake === 1 ? 'asset' : 'assets'}
					{/if}
				</button>
			</div>
			{#if rollOutcome === 'mar'}
				<EndsNote text="Either choice is the last step: Propose Duel resolves when you submit." />
			{:else}
				<EndsNote text="This is the last step: Propose Duel resolves when you submit." />
			{/if}
		{/if}
	</div>
{/if}
