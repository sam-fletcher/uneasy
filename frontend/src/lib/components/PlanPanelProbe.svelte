<!-- A stand-in for LazyPlanPanel in PlanPanel.test.ts: says what the plan's panel is
     handed (the shared context and the step frame) instead of drawing a plan. -->
<script lang="ts">
	import type { Plan } from '#lib/api/index.js';
	import type { PlanContext } from './plans/types';
	import { useStepFrame } from './plans/shared/stepFrame';

	let { ctx, plan }: { ctx: PlanContext; plan?: Plan; mode?: string; planType?: string } = $props();
	const frame = useStepFrame();
	const f = $derived(frame?.() ?? null);
</script>

<p>plan={plan?.id}</p>
<p>outcome={ctx.rollOutcome ?? 'none'}</p>
<p>active={ctx.rollActive}</p>
<p>roll={ctx.activeRoll?.id ?? 'none'}</p>
<p>drawn={f?.roll != null}</p>
<p>open={f?.rollOpen}</p>
