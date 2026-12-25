<!-- Seek/PreRoll.svelte
  Pre-roll: restate methods + one thing learned, then cast.

  OnResolve opens the plan with no roll; the preparer writes their pre-roll narration
  and casts via cast-roll, which posts it and creates the dice. The step is the shared
  PreRollStep, so its button says it opens the roll. It asks in two fields, the research
  and then what was learned, and only the second is a truth on the Public Record (owner,
  2026-12-13). The research field starts from the preparation note ("Research methods and
  topics", `plans.preparation_notes`, on the plan every player already receives), since it
  asks for the same thing; what was learned starts blank. The narration is the preparer's
  own; only they get the form, and everyone else reads the open step's heading for
  whose move it is.
-->
<script lang="ts">
	import { castSeekAnswersRoll, type Plan } from '#lib/api/index.js';
	import PreRollStep from '../shared/PreRollStep.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import type { PlanContext } from '../types';
	import type { SeekScene } from './shared';
	import { TEXT_LIMITS } from '#lib/textLimits.js';

	let {
		ctx,
		plan,
		scene,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: SeekScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);
	const onRollCreated = $derived(ctx.onRollCreated);

	let preRollBusy = $state(false);
	async function submitPreRoll(p: Plan, values: Record<string, string>, sent: () => void) {
		const research = (values.narration ?? '').trim();
		const learned = (values.learned ?? '').trim();
		if (preRollBusy || !research || !learned) return;
		preRollBusy = true;
		error = '';
		try {
			const res = await castSeekAnswersRoll(p.id, research, learned);
			sent();
			if (res.roll) onRollCreated(res.roll);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not cast your dice.';
		} finally {
			preRollBusy = false;
		}
	}
</script>

{#snippet title()}<PlayerName players={ctx.players} id={ctx.currentPlayerID} reader possessive start /> research{/snippet}

<PreRollStep
	{title}
	fields={[
		{
			// The key the single field saved under, so words half-typed across the
			// deploy that split it are still here.
			key: 'narration',
			// The two labels are the halves of the book's pre-roll line (owner, 2026-12-13).
			label: 'Restate your methods of research',
			// Offered back from the preparation (owner, 2026-12-13): PreRollStep shows it
			// until the player types, marked as a sketch, and their own saved words win.
			draft: plan.preparation_notes,
			rows: 3,
			max: TEXT_LIMITS.LONG_TEXT,
		},
		{
			key: 'learned',
			label: "Describe one thing you've learned while researching",
			// The words join the Rumors tab as a truth (owner, 2026-12-13).
			onRecord: true,
			rows: 3,
			max: TEXT_LIMITS.LONG_TEXT,
		},
	]}
	canAct={scene.isPreparer}
	busy={preRollBusy}
	{ctx}
	step={`${plan.id}:preroll`}
	onSubmit={(v, sent) => submitPreRoll(plan, v, sent)}
/>
