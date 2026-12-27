<!-- Propaganda/PickOptions.svelte
  The mar's option picker. The choice actor picks; everyone else sees the same option
  list greyed out and inert (ADR-006's mirror, as Spread Rumors draws it). The counts a
  watcher sees are their own zeroed local state: mirroring the actor's uncommitted ticks
  would need the resolve-draft channel, which is not built, and a draft must never carry
  anything the table has not been told.

  Only the mar is picked by hand: a make's single option (create_artifact) applies itself
  when the dice land (ForcedChoicer), so there is nothing to pick.
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import SlotText from '#lib/components/shared/SlotText.svelte';
	import { makeChoice, getRoll, type Plan, type DiceRollDie } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { counterPropLine } from '#lib/plans/interference.js';
	import { plainSlots, playerSlot, possessiveSlot } from '#lib/slotText.js';
	import { useReader } from '#lib/screenPlayerContext.js';
	import Stepper from '../shared/Stepper.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import { MAR_OPTIONS } from '../shared';
	import type { PlanContext } from '../types';
	import type { PropagandaScene } from './shared';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: PropagandaScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const readerID = useReader();
	const players = $derived(ctx.players);
	const rankings = $derived(ctx.rankings);
	const rollOutcome = $derived(ctx.rollOutcome);
	const activeRoll = $derived(ctx.activeRoll);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const amChoiceActor = $derived(scene.amChoiceActor);
	const originalPlanID = $derived(scene.spData.original_plan_id);
	// A primitive of its own: the dice effect below must re-run when this flips, and not
	// whenever a new scene object is built (that would fetch the roll again each time).
	const choicesDone = $derived(scene.choicesDone);

	let choicesBusy = $state(false);

	// give_peer / break_self are genuinely repeatable — each pick owes a
	// separate sub-flow step (a peer handed over, an asset broken) — but only up
	// to what there is to spend it on. lay_low / counter_prop fire a single
	// immediate effect (an esteem lockout flag; a guarded one-shot recursive
	// plan), so a second pick would just spend budget for nothing.
	//
	// Every option is therefore capped at its live target count (marCap below),
	// and greyed with a reason when it has none — the same shape as Seek Answers'
	// picker. An uncapped picker let three give_peer picks commit against one
	// peer, after which /complete refused forever ("2 of 3 give-peer pick(s)
	// still to resolve") with nothing at the table able to satisfy them.
	let marCounts = $state<Record<string, number>>({
		give_peer: 0,
		lay_low: 0,
		break_self: 0,
		counter_prop: 0,
	});
	const marTotalPicked = $derived(Object.values(marCounts).reduce((a, b) => a + b, 0));
	const marRequiredPicks = $derived.by(() => {
		const result = activeRoll?.result;
		const difficulty = activeRoll?.adjusted_difficulty ?? activeRoll?.difficulty ?? null;
		if (result == null || difficulty == null) return null;
		return Math.max(0, difficulty - result);
	});

	// counter_prop needs someone to have interfered with THIS roll: the top
	// interferer is who spreads propaganda of their own. The dice aren't on the
	// plan context, so fetch them once the mar picker is up. Fail OPEN on a fetch
	// error — the server re-checks and stays the authority; failing closed would
	// strand a legitimate pick behind a flaky request.
	//
	// Every player fetches them, not just the one choosing: a watcher's greyed copy of
	// the picker has to grey the same options for the same reasons, or its counter-
	// propaganda row would read "checking who interfered…" for good. The mar has
	// resolved by now, so every die is revealed and the route is open to the table
	// (it is the same roll the dice panel already shows everyone).
	let rollDice = $state<{ rollID: number; dice: DiceRollDie[] | null } | null>(null);
	$effect(() => {
		const rollID = activeRoll != null && activeRoll.plan_id === plan.id ? activeRoll.id : null;
		if (rollID == null || rollOutcome !== 'mar' || choicesDone) return;
		let stale = false;
		getRoll(rollID)
			.then((d) => {
				if (!stale) rollDice = { rollID, dice: d.dice };
			})
			.catch(() => {
				if (!stale) rollDice = { rollID, dice: null };
			});
		return () => {
			stale = true;
		};
	});
	/** Why counter_prop can't be picked right now, or null when it can. */
	const coOptBlocker = $derived.by((): string | null => {
		if (originalPlanID != null) return 'not available on counter-propaganda';
		if (rollDice == null || rollDice.rollID !== activeRoll?.id) return 'checking who interfered…';
		if (rollDice.dice == null) return null;
		return rollDice.dice.some((d) => d.is_interference) ? null : 'nobody interfered with this roll';
	});

	// Who the counter-propaganda option would go to, for the line under it. Empty
	// until the dice have loaded, when nobody interfered (the option is then greyed
	// with that reason), and on a counter-propaganda plan, where the option is shut.
	const topInterfererLine = $derived(
		counterPropLine({
			isCounter: originalPlanID != null,
			dice: rollDice != null && rollDice.rollID === activeRoll?.id ? rollDice.dice : null,
			rankings,
			nameOf: playerSlot,
		}),
	);

	const marCap = $derived<Record<string, number>>({
		lay_low: 1,
		counter_prop: coOptBlocker == null ? 1 : 0,
		give_peer: scene.preparerPeers.length,
		break_self: scene.breakSelfCap,
	});
	const marCapacity = $derived(Object.values(marCap).reduce((a, b) => a + b, 0));
	// "Choose options equal to (difficulty − result)" — but if fewer picks have a
	// valid target than that, the preparer takes every one they can. Requiring the
	// full count would leave Apply disabled for good once the caps bind.
	const marPicksNeeded = $derived(marRequiredPicks == null ? null : Math.min(marRequiredPicks, marCapacity));
	function marNote(key: string): string | null {
		const cap = marCap[key] ?? 0;
		if (cap === 0) {
			if (key === 'give_peer') return 'no peers to give';
			// A fact about the preparer: the name reads "your" to them (design principle 10).
			if (key === 'break_self') return `none of ${possessiveSlot(playerSlot(plan.preparer_id))} assets left to break`;
			if (key === 'counter_prop') return coOptBlocker;
			return null;
		}
		if ((marCounts[key] ?? 0) >= cap) {
			return key === 'lay_low' || key === 'counter_prop' ? 'already chosen' : 'all targets picked';
		}
		return null;
	}
	function bumpMar(key: string, delta: number) {
		if (delta > 0 && (marCounts[key] ?? 0) >= (marCap[key] ?? 0)) return;
		if (delta > 0 && marPicksNeeded != null && marTotalPicked >= marPicksNeeded) return;
		const next = Math.max(0, (marCounts[key] ?? 0) + delta);
		marCounts = { ...marCounts, [key]: next };
	}
	function marFlatChoices(): string[] {
		const flat: string[] = [];
		for (const opt of MAR_OPTIONS.spread_propaganda ?? []) {
			for (let i = 0; i < (marCounts[opt.key] ?? 0); i++) flat.push(opt.key);
		}
		return flat;
	}

	async function onApplyChoices(p: Plan, outcome: 'mar') {
		if (choicesBusy) return;
		choicesBusy = true;
		error = '';
		try {
			await makeChoice(p.id, outcome, marFlatChoices());
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not apply choices.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			choicesBusy = false;
		}
	}
</script>

<fieldset class="resolve-mirror-wrap choices-section">
	<p class="choices-header">
		<span class="outcome-mar">Mar</span> options
	</p>
	<!-- The player choosing is told what to do; everyone else, what the actor is doing. -->
	<p class="choices-note">
		{#if amChoiceActor}Pick options{:else}<PlayerName {players} id={scene.actorID} /> picks options{/if} equal to (difficulty
		− result) (repeatable){#if marPicksNeeded != null}: {amChoiceActor ? 'choose exactly' : 'exactly'}
			{marPicksNeeded}{/if}.
	</p>
	{#if marRequiredPicks != null && marPicksNeeded != null && marPicksNeeded < marRequiredPicks}
		<p class="choices-note muted">
			Only {marPicksNeeded} of the {marRequiredPicks} picks have a valid target, so {#if amChoiceActor}take every one
				you can{:else}<PlayerName {players} id={scene.actorID} /> takes every one that can be{/if}.
		</p>
	{/if}
	{#each MAR_OPTIONS.spread_propaganda ?? [] as opt (opt.key)}
		{@const note = marNote(opt.key)}
		{@const slots = { preparer: plan.preparer_id }}
		<Stepper
			label={plainSlots(opt.label, { players, ids: slots, readerID: readerID() })}
			count={marCounts[opt.key] ?? 0}
			onstep={(d) => bumpMar(opt.key, d)}
			dimmed={(marCap[opt.key] ?? 0) === 0}
			incDisabled={(marCounts[opt.key] ?? 0) >= (marCap[opt.key] ?? 0) ||
				(marPicksNeeded != null && marTotalPicked >= marPicksNeeded)}
		>
			<SlotText text={opt.label} {players} ids={slots} reader />{#if note}<span class="choices-note muted">
					{' '}— <SlotText text={note} {players} reader />
				</span>{/if}
		</Stepper>
		{#if opt.key === 'counter_prop' && topInterfererLine}
			<p class="choices-note muted"><SlotText text={topInterfererLine} {players} /></p>
		{/if}
	{/each}
	<p class="choices-note">
		Total picks: <strong>{marTotalPicked}</strong>{#if marPicksNeeded != null}{' '}/ {marPicksNeeded}{/if}
	</p>
	<!-- A watcher's copy draws the button too, greyed out and inert (round 16). -->
	<button
		class="action-btn primary"
		onclick={() => onApplyChoices(plan, 'mar')}
		disabled={!amChoiceActor ||
			choicesBusy ||
			marTotalPicked === 0 ||
			(marPicksNeeded != null && marTotalPicked !== marPicksNeeded)}
	>
		{choicesBusy ? '…' : 'Apply choices'}
	</button>
	{#if amChoiceActor}
		<EndsNote
			show={marTotalPicked > 0 && (marCounts.give_peer ?? 0) === 0 && (marCounts.break_self ?? 0) === 0}
			text="No step is left after these picks, so Spread Propaganda resolves when you apply them."
		/>
	{/if}
</fieldset>
