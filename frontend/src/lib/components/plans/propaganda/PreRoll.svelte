<!-- Propaganda/PreRoll.svelte
  Pre-roll: summarise the message, say how it is spreading, then cast.

  OnResolve parks the plan with no roll; the preparer's narration is posted for the table
  (who read it to decide whether to help or interfere) and only then does the roll open.
  A counter-propaganda plan (mar option d) opens at this same step, but its preparer — the
  top interferer — may decline instead of rolling.
-->
<script lang="ts">
	import {
		castSpreadPropagandaRoll, declineCounterPropaganda, type Plan,
	} from '$lib/api';
	import PreRollStep from '../shared/PreRollStep.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { PropagandaScene } from './shared';
	import { TEXT_LIMITS } from '$lib/textLimits';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: PropagandaScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);

	// One busy flag for the cast and the decline, which are alternatives.
	let preRollBusy = $state(false);
	async function submitPreRoll(p: Plan, values: Record<string, string>) {
		if (preRollBusy) return;
		preRollBusy = true; error = '';
		try {
			const res = await castSpreadPropagandaRoll(p.id, (values.narration ?? '').trim());
			if (res.roll) ctx.onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not open the roll.';
		} finally { preRollBusy = false; }
	}

	async function declineCounter(p: Plan) {
		if (preRollBusy) return;
		preRollBusy = true; error = '';
		try {
			await declineCounterPropaganda(p.id);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not decline.';
		} finally { preRollBusy = false; }
	}
</script>

<PreRollStep
	title={scene.isCounter ? 'Answer with propaganda of your own' : 'Spread your message'}
	prompt={scene.isCounter
		? "You interfered, and the plan marred. Summarize the message you want the public to take from your own propaganda and describe how you're spreading it, or decline."
		: "Summarize the message you want the public to take from your propaganda and describe again how you've been spreading it."}
	fields={[{
		key: 'narration',
		label: 'Your message',
		placeholder: 'What should the public take from this, and how have you been getting it out?',
		draft: plan.preparation_notes,
		rows: 4,
		max: TEXT_LIMITS.LONG_TEXT,
	}]}
	canAct={scene.isPreparer}
	busy={preRollBusy}
	onSubmit={(v) => submitPreRoll(plan, v)}
/>
{#if scene.isCounter && scene.isPreparer}
	<!-- Declining is a move, not a dodge: a flop would land on you. -->
	<button class="action-btn secondary" onclick={() => declineCounter(plan)} disabled={preRollBusy}>
		Decline: spread nothing
	</button>
	<EndsNote text={scene.parentStatus === 'resolving'
		? 'Declining ends this counter-propaganda with no effect. The Spread Propaganda it answers carries on.'
		: scene.parentStatus === 'resolved'
			? 'Declining ends this counter-propaganda with no effect. The Spread Propaganda it answers has already ended.'
			: 'Declining ends this counter-propaganda with no effect.'} />
{/if}
