<!-- Resolves a plan panel's chunk on demand, then renders it.
     Pairs with registry.ts, whose entries are dynamic imports rather than
     component references (see the note there for why). -->
<script lang="ts">
	import type { Component } from 'svelte';
	import type { PlanType, Plan } from '$lib/api';
	import type { PlanContext, PlanMode, PlanPanelProps } from './types';
	import { REGISTRY } from './registry';
	import ReAimPanel from './ReAimPanel.svelte';
	import { parseResolutionData } from './shared';
	import { provideScreenPlayer, screenPlayerOf } from '$lib/screenPlayerContext';

	interface Props {
		planType: PlanType;
		ctx: PlanContext;
		plan?: Plan;
		mode: PlanMode;
	}
	let { planType, ctx, plan, mode }: Props = $props();

	// Takeovers and the war drawer mount plan panels from here, outside PlanPanel, so they
	// publish the screen player too. A preparation panel (mode prep) is a mirror of the focus
	// player, so it must answer the focus player: a provider here that answered the viewer
	// would override PlanPanel's correct one for every card inside a prep form.
	provideScreenPlayer(() => screenPlayerOf(mode !== 'prep', ctx));

	let Comp = $state<Component<PlanPanelProps> | null>(null);
	let failed = $state(false);

	// Keyed on planType so switching plans loads the new panel. The token guard
	// drops a slow load whose plan is no longer the one on screen — without it,
	// opening B while A is still in flight can render A over B.
	let token = 0;
	$effect(() => {
		const wanted = planType;
		const mine = ++token;
		const entry = REGISTRY[wanted];
		if (!entry) { Comp = null; failed = true; return; }
		failed = false;
		// Keep the previous panel on screen while the next one loads rather than
		// blanking: swapping straight to a spinner reads as the panel closing.
		entry.load()
			.then((c) => { if (mine === token) Comp = c; })
			.catch(() => { if (mine === token) { Comp = null; failed = true; } });
	});
</script>

<!-- A plan paused because its prepare-time target is gone shows the re-aim step in
     place of its own panel: the server refuses every other route on it meanwhile
     (handler/plan_reaim.go), so its controls would only lead to 409s. -->
{#if mode === 'resolve' && plan && plan.status === 'resolving' && parseResolutionData(plan).reaim?.owed}
	<ReAimPanel
		{plan}
		plans={ctx.plans}
		players={ctx.players}
		assets={ctx.assets}
		currentPlayerID={ctx.currentPlayerID}
		onPlansChanged={ctx.onPlansChanged}
		onRollCreated={ctx.onRollCreated}
	/>
{:else if Comp}
	{@const Panel = Comp}
	<Panel {ctx} {plan} {mode} />
{:else if failed}
	<!-- The chunk could not be fetched — nearly always a stale tab across a
	     redeploy, where the hashed asset no longer exists (see
	     reference_stale_tab_after_redeploy). A reload fixes it. -->
	<div class="plan-form">
		<p class="form-hint">
			This plan's panel could not be loaded. Refresh the page to try again.
		</p>
	</div>
{:else}
	<div class="plan-form">
		<p class="form-hint">Loading…</p>
	</div>
{/if}
