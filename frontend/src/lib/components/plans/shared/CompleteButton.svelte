<!-- plans/shared/CompleteButton.svelte
  The press that completes a plan (the preparer's Complete, or a Chronicle Histories
  actor's Wrap the scene). Every one of them reads and fails the same way: a busy flag
  (the label shows '…' while the call is out, so a second press does nothing), and a
  failure lands in the panel's error line, which ResolvingCard draws.

  `label` is the words when idle; `disabled` holds the button shut on top of the busy
  flag (Chronicle Histories' mar waits until every player has chosen).
-->
<script lang="ts">
	import { completePlan, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import type { PlanContext } from '../types';

	let {
		ctx,
		plan,
		label = 'Complete plan',
		disabled = false,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		label?: string;
		disabled?: boolean;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);

	let busy = $state(false);
	async function onComplete() {
		if (busy) return;
		busy = true;
		error = '';
		try {
			await completePlan(plan.id);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not complete plan.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			busy = false;
		}
	}
</script>

<button class="action-btn primary" onclick={onComplete} disabled={busy || disabled}>
	{busy ? '…' : label}
</button>
