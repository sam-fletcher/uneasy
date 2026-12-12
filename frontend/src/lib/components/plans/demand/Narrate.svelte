<!-- demand/Narrate.svelte
  The demand's own narration, before its roll: why the demander's character wants control
  of the plan, and what they are doing to take it (the book's pre-roll for Make Demands,
  ruled in 2026-12-03). The server posts it for the table, and only then opens the roll;
  the target plan's preparer and everyone else read it to decide whether to help or
  interfere.

  Called the "narration" here, never the "pre-roll": Make Demands' own "pre-roll" is the
  control-leverage and keep-or-change windows on the target plan's roll, a different step.

  Who acts is `planActors(...).deciderID`, the one resolver every panel uses. For a demand
  that is always the demander. Ruled: a perform-steps stand-in holds the post-roll steps only
  (the pre-roll stays with the preparer), and the server (requirePreRollOpen) admits only the
  preparer; also, no demand can be drafted on another demand, so no stand-in exists here. Everyone else
  sees the step as a grey copy of the demander's screen (PlanPanel draws it with
  `currentPlayerID` = the demander), so the form's words are the demander's.
-->
<script lang="ts">
	import { narrateDemand, type Plan } from '#lib/api/index.js';
	import PreRollStep from '../shared/PreRollStep.svelte';
	import { planActors } from '../shared';
	import type { PlanContext } from '../types';
	import { TEXT_LIMITS } from '#lib/textLimits.js';

	let {
		ctx,
		plan,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const canAct = $derived(ctx.currentPlayerID === planActors(plan, ctx.plans).deciderID);

	let busy = $state(false);
	async function submit(values: Record<string, string>, sent: () => void) {
		const narration = (values.narration ?? '').trim();
		if (busy || !narration) return;
		busy = true;
		error = '';
		try {
			const res = await narrateDemand(plan.id, narration);
			sent();
			if (res.roll) ctx.onRollCreated(res.roll);
			ctx.onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not open the roll.';
		} finally {
			busy = false;
		}
	}
</script>

<PreRollStep
	title="Make your demand"
	prompt="Demand that the target player allows you to take charge of their upcoming plan. Explain why your character wants this and what they're doing to try to take control."
	fields={[
		{
			key: 'narration',
			label: 'Your demand',
			placeholder: 'Why your character wants control, and what they are doing to take it.',
			rows: 4,
			max: TEXT_LIMITS.LONG_TEXT,
		},
	]}
	{canAct}
	{busy}
	{ctx}
	step={`${plan.id}:narrate`}
	onSubmit={submit}
/>
