<!-- ResolvingCard.svelte
  The frame of a resolving plan: its steps, in order.

      ⚑ otto prepared Make Demands against bob's Seek Answers (row 5)
                                            ← finished steps, one line each; the
                                              preparation line also carries the facts
                                              fixed at preparation (`against`)
      ✎ otto: “the harbour ledgers”
      ⚄ The roll: Make …                    ← the roll, from PlanPanel's frame
      Your move · also ◆ bob                ← the open step's who-line
      Pick make options                     ← and its heading
      …the plan's own body…                 ← the open step

  Each of the twelve plan panels wraps its body in this card, so the order is
  decided here once. The card draws what it knows (who prepared the plan, and
  what they wrote), then the roll step and the heading from the frame PlanPanel
  provides (plans/shared/stepFrame), then the panel's body. There is no box and
  no tint: nobody presses a plan as a whole, so it is a run of steps with a
  heading and some space. The old "Resolving" badge and the "by …" tag are
  gone; the lines say it in words.
-->
<script lang="ts">
	import { fromAction } from 'svelte/attachments';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import Quote from '#lib/components/shared/Quote.svelte';
	import './planPanel.css';
	import { untrack, type Snippet } from 'svelte';
	import type { Plan, Player } from '#lib/api/index.js';
	import { PLAN_SHORT, parseResolutionData } from './shared';
	import { useStepFrame } from './shared/stepFrame';
	import { useHeadingSlot } from './shared/headingSlot';
	import FinishedStep from './shared/FinishedStep.svelte';
	import DemandLine from './demand/DemandLine.svelte';
	import LogMark from '../LogMark.svelte';
	import StepHeading from '#lib/components/shared/StepHeading.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { copyGuard } from '#lib/plans/copyGuard.js';
	import StepCell from '#lib/components/shared/StepCell.svelte';

	interface Props {
		plan: Plan;
		players: Player[];
		error?: string;
		/** What the plan was prepared against (when `moved`, what it is aimed at now), said in the preparation line ("against
		    alice's Seek Answers (row 5)"). Facts fixed at preparation live here, not as
		    a lead line in the open step, so a resolving plan carries its own facts. */
		against?: Snippet;
		/** Set false to suppress the generic preparation-notes line and render
		    a custom version in the body (e.g. Spread Rumors' quoted rumor, which
		    must not show a secret rumor's draft as though it were stated). */
		showNotes?: boolean;
		/** Finished steps a plan adds after the preparation line and its notes: a step the
		    plan has settled whose outcome the later steps carry (Propose Duel's pairing).
		    Pass one <FinishedStep> per line. */
		finished?: Snippet;
		/** Which body `children` is drawing, for the next one to settle into its place: the panel's
		    `…Body` (its shared.ts), read by the same `{#if}` chain that draws it. Left out for a panel
		    with one body. */
		step?: string;
		children: Snippet;
	}
	let { plan, players, error = '', showNotes = true, against, finished, step = '', children }: Props = $props();

	const frame = useStepFrame();
	const f = $derived(frame?.() ?? null);

	// Tell the page the roll is drawn in here, for as long as this card is on
	// screen, so it does not draw it again below. Claimed ONCE, on mount: the
	// frame changes with every heading, and an effect that tracked it would let go
	// and re-claim each time, which would move the roll out and back in (and lose
	// what a player had drafted in it).
	$effect(() => untrack(() => frame?.().claimRoll()));

	// The card draws the heading when it has one and the roll is not open (an open
	// roll is the open step and draws it); it claims it from the page while it does,
	// so the page's default steps aside. A card with no heading to draw claims
	// nothing, or the state would show none.
	const slot = useHeadingSlot();
	const drawsHeading = $derived(!!f && !f.rollOpen && f.heading != null);
	$effect(() => {
		if (!drawsHeading) return;
		return untrack(() => slot?.claim());
	});

	// A plan's aim can move after preparation: its preparer re-aims it (a lost mark), or a Make
	// Demands winner settles where it points, and a kept target can't be told from a changed
	// one. The data holds only the current aim, so the line then says "now against …" rather
	// than claiming what was prepared.
	const aimMoved = $derived.by(() => {
		const rd = parseResolutionData(plan);
		return rd.reaim != null || rd.demand_retarget_finalized === true;
	});

	// A copy for whoever the game isn't waiting on, an open roll included: the roll is drawn
	// above the switch, in the finished lines' slot, so it answers for its own screen and a
	// readied roller keeps it live, while the body below is still a copy for them.
	const watching = $derived(!!f && !!f.heading?.watching);

	const notes = $derived(showNotes ? (plan.preparation_notes ?? '').trim() : '');
</script>

<div class="plan-panel resolving">
	<div class="done-steps">
		<FinishedStep>
			{#snippet mark()}<LogMark family="plan" />{/snippet}
			<PlayerName {players} id={plan.preparer_id} /> prepared {PLAN_SHORT[plan.plan_type] ??
				plan.plan_type}{#if against}{#if aimMoved},{' '}now{/if}{' '}{@render against()}{/if}
		</FinishedStep>

		{#if notes}
			<!-- `notes` is trimmed, so a break here is one between two of the preparer's lines. -->
			<FinishedStep breaks={notes.includes('\n')}>
				{#snippet mark()}<LogMark family="written" />{/snippet}
				<PlayerName {players} id={plan.preparer_id} />: <span class="prep-notes"><Quote text={notes} /></span>
			</FinishedStep>
		{/if}

		{#if finished}{@render finished()}{/if}

		<!-- The demand against this plan: one finished line, between what was prepared and the roll. -->
		{#if f}<DemandLine {plan} plans={f.plans ?? []} {players} />{/if}

		<!-- An open roll is the open step, so it takes the step gap above it, as every other open step does
		     (planPanel.css .roll-slot.open). A finished roll is one of the lines above and takes none. -->
		{#if f?.roll}<div class={['roll-slot', { open: f.rollOpen }]}>{@render f.roll()}</div>{/if}
	</div>

	<!-- The open step: its heading, any error and the panel's body. While the roll is
	     open it IS the open step and carries its own heading, so the card draws none.
	     When the game isn't waiting on the viewer, all of it is a copy of the first
	     waiting player's screen and is drawn faded: ONE switch here for every plan, from
	     the same waitees as the who-line (stepHeading.watching). The finished lines
	     above stay outside it. -->
	<!-- Two boxes under the one switch: the body settles in on its own (StepCell), under a heading
	     that turns over on its own. -->
	<div data-watching={watching} {@attach fromAction(copyGuard, () => watching)}>
		{#if f && !f.rollOpen}
			<StepHeading heading={f.heading} />
		{/if}

		{#if error}
			<ErrorText message={error} variant="panel" />
		{/if}
	</div>

	<!-- The panel's own body: a column of groups, with the group gap between them. An open roll is
	     the step, so no body takes another's place while it is out. -->
	<StepCell {watching} step={f?.rollOpen ? '' : step} mountsStill={f?.rollOpen} class="step-groups">
		<!-- Keyed on whose copy it is (null for a live step): a viewer who becomes a waitee mid-step, or
		     whose copy moves on to the next waitee, gets the step fresh. A copy's components hold the
		     first waitee's seeds (an amend box seeded with the law as it stood at their turn), and
		     keeping them across the flip would show a stale box. -->
		{#key watching ? (f?.heading?.copyOf ?? null) : null}
			{@render children()}
		{/key}
	</StepCell>
</div>

<style>
	/* A player's preparation notes keep their own line breaks once the line is opened,
	   as the log's quoted lines do (chat/LogEntry's .log-quote). The shut line is one line
	   and runs them together, so a note with a break opens even when it fits (`breaks`). The rule sits on the line's text, not on the notes inside
	   it: the cut measure (lineFit.ts) forces nowrap on that text while it measures, and
	   a child's own pre-wrap would win and read the line as no longer cut. */
	:global(.done-step:has(.prep-notes) .done-line.expanded .done-text) {
		white-space: pre-wrap;
	}
</style>
