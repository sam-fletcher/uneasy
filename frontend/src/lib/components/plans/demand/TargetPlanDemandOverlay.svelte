<!-- TargetPlanDemandOverlay.svelte
  Cross-cutting Stage 4 UI rendered at the top of every per-plan resolve view
  (except Make Demands itself and Make War, which can't be a demand target).

  When a resolved+made Make Demands plan targets the rendered plan, this
  component:
   - Surfaces the four draft winners as a banner.
   - Renders the keep_or_change_target retarget picker for that winner.
   - Renders the control_leverage picker for that winner.
   - Notes the keep_assets winner (display-only — backend routing).
   - Exposes controlLeverageWinnerID via a bindable prop. Who makes the preparer's
     choices is not exposed: a panel asks `planActors` (../shared) itself.

  Self-contained: discovers the demand from the plans list and decodes
  winners from the demand's resolution_data — no extra fetches.

  This is the frame. The banner and the two forms are components of their own beside it:
  DemandBanner, RetargetForm (the keep_or_change_target winner's) and LeverageForm (the
  control_leverage winner's). `overlayScene` works out, once, the facts they share. The retarget
  form keeps its own picks; the leverage picks are held here, because that form shows only while
  the plan's roll is open.
-->
<script lang="ts">
	import type { Plan, Player, Asset } from '#lib/api/index.js';
	import '#lib/components/shared/actionButton.css';
	import { useActiveRoll } from './activeRollContext';
	import { overlayScene } from './overlayScene';
	import DemandBanner from './DemandBanner.svelte';
	import RetargetForm from './RetargetForm.svelte';
	import LeverageForm from './LeverageForm.svelte';

	interface Props {
		/** The plan being targeted (the resolve panel renders this). */
		plan: Plan;
		plans: Plan[];
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		/** Bindable: parent uses this to hide the target preparer's own
		 *  leverage button (backend would 403). null when no winner exists. */
		controlLeverageWinnerID?: number | null;
		/** A duel only: the viewer has laid their own stake, so the aim is closed. (The
		 *  opponent's stake is hidden until both commit; the server knows it, and 409s.) */
		ownStakeLaid?: boolean;
		/** The page's reread (ctx.onPlansChanged), for the forms after a refusal. */
		onPlansChanged: () => void;
	}

	let {
		plan,
		plans,
		players,
		assets,
		currentPlayerID,
		ownStakeLaid = false,
		onPlansChanged,
		controlLeverageWinnerID = $bindable(null),
	}: Props = $props();

	// The page's active roll, from context: the forms go with the roll once it has landed.
	const activeRoll = useActiveRoll();
	const scene = $derived(
		overlayScene({
			plan,
			plans,
			currentPlayerID,
			ownStakeLaid,
			activeRoll: activeRoll(),
		}),
	);

	// The leverage picks live here, not in LeverageForm: the form is mounted only while the
	// plan's roll is open, and a roll that drops out of context for a moment must not lose them.
	let selectedLeverageIDs = $state<number[]>([]);

	// Sync bindables out to the parent.
	$effect(() => {
		controlLeverageWinnerID = scene.winners.control_leverage ?? null;
	});
</script>

{#if scene.demand && scene.draftComplete}
	<div class="step-groups">
		<DemandBanner {plan} {players} {scene} />

		<!-- ── Retarget picker ─────────────────────────────────────────── -->
		{#if scene.showRetargetForm}
			<RetargetForm {plan} {players} {assets} {scene} {onPlansChanged} />
		{/if}

		<!-- ── Leverage picker ─────────────────────────────────────────── -->
		{#if scene.showLeverageForm}
			<LeverageForm {plan} {players} {assets} {scene} {onPlansChanged} bind:selectedLeverageIDs />
		{/if}
	</div>
{/if}
