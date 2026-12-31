<!-- Resolves a plan panel's chunk on demand, then renders it.
     Pairs with registry.ts, whose entries are dynamic imports rather than
     component references (see the note there for why). -->
<script lang="ts">
	import { untrack, type Component } from 'svelte';
	import type { PlanType, Plan } from '#lib/api/index.js';
	import type { PlanContext, PlanMode, PlanPanelProps } from './types';
	import { REGISTRY, loadPanel, loadedPanel } from './registry';
	import ReAimPanel from './ReAimPanel.svelte';
	import { parseResolutionData } from './shared';
	import { provideScreenPlayer } from '#lib/plans/screenPlayerContext.js';
	import { setStepRise, useStepRise } from '#lib/motion/stepRise.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import '#lib/components/shared/actionButton.css';

	interface Props {
		planType: PlanType;
		ctx: PlanContext;
		plan?: Plan;
		mode: PlanMode;
	}
	let { planType, ctx, plan, mode }: Props = $props();

	// Takeovers and the war drawer mount plan panels from here, outside PlanPanel, so they
	// publish the screen player too. `ctx` is already drawn as the screen's player in every mode,
	// so it is just `ctx.currentPlayerID`, and `ctx.copy` says whether anyone reads "you" (a copy: nobody).
	provideScreenPlayer(
		() => ctx.currentPlayerID,
		() => ctx.copy === true,
	);

	// A panel whose code isn't here yet shows `Loading…`, still; its card rises when it is drawn
	// (lib/motion/stepRise.ts), so whether it should is asked now.
	const rise = useStepRise();
	if (untrack(() => !loadedPanel(planType))) {
		const drawn = rise.later();
		setStepRise({ due: drawn, later: () => drawn });
	}

	// Starts as the panel when its chunk is already in hand, so it is drawn in its first frame.
	let Comp = $state<Component<PlanPanelProps> | null>(untrack(() => loadedPanel(planType) ?? null));
	let failed = $state(false);

	// Keyed on planType so switching plans loads the new panel. The token guard
	// drops a slow load whose plan is no longer the one on screen — without it,
	// opening B while A is still in flight can render A over B.
	let token = 0;
	$effect(() => {
		const wanted = planType;
		const mine = ++token;
		const entry = REGISTRY[wanted];
		if (!entry) {
			Comp = null;
			failed = true;
			return;
		}
		failed = false;
		const ready = loadedPanel(wanted);
		if (ready) {
			Comp = ready;
			return;
		}
		// Keep the previous panel on screen while the next one loads rather than
		// blanking: swapping straight to a spinner reads as the panel closing.
		loadPanel(wanted)
			.then((c) => {
				if (mine === token) Comp = c;
			})
			.catch(() => {
				if (mine === token) {
					Comp = null;
					failed = true;
				}
			});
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
	{const Panel = $derived(Comp)}
	<Panel {ctx} {plan} {mode} />
{:else if failed}
	<!-- The chunk could not be fetched, most often because the tab is older than the
	     build the server now runs (see "A tab left open across a deploy" in
	     docs/OPERATIONS.md). A reload, not a retry: a deploy removes the old file, and
	     Safari keeps a failed module download until the page is reloaded (seen in the iOS
	     Simulator with a preload link, as the build adds, in 27.2 and 27.3; without one it
	     stuck in 27.2 and asked again in 27.3).
	     Reloading is the viewer's own move, so inside a watcher's copy it is neither
	     faded nor switched off (app.css, [data-watching='off']). -->
	<div class="plan-form" data-watching="off">
		<ErrorText message="This plan's panel could not be loaded." variant="panel" />
		<div class="form-actions">
			<button class="action-btn secondary not-a-move" onclick={() => location.reload()}>Reload the page</button>
		</div>
	</div>
{:else}
	<div class="plan-form">
		<p class="form-hint">Loading…</p>
	</div>
{/if}
