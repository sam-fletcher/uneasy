<!-- Courtiers/MessyBreak.svelte
  Make, "messy": the exchange was messy, so the target breaks one of the preparer's
  marginalia before the plan completes. Everyone else sees the notes the target is
  choosing among, greyed out and inert. No line of its own for them: the open step's
  heading says who is breaking what.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import ErrorText from '$lib/components/shared/ErrorText.svelte';
	import { messyBreak, type Plan } from '$lib/api';
	import BreakPicker from '../BreakPicker.svelte';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { CourtiersScene } from './shared';

	let { ctx, plan, scene }: {
		ctx: PlanContext;
		plan: Plan;
		scene: CourtiersScene;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let messyMarginaliaID = $state<number | null>(null);
	let messyBusy = $state(false);
	// Its own error line, drawn in the step rather than ResolvingCard's.
	let messyError = $state('');

	async function onMessyBreak(p: Plan) {
		if (!messyMarginaliaID || messyBusy) return;
		messyBusy = true; messyError = '';
		try {
			await messyBreak(p.id, messyMarginaliaID);
			messyMarginaliaID = null;
			onPlansChanged();
		} catch (e) {
			messyError = e instanceof Error ? e.message : 'Could not complete messy break.';
		} finally { messyBusy = false; }
	}
</script>

{#if scene.isTarget}
	<div class="messy-break-section">
		<p class="ft-prompt">
			The exchange was messy. You may break one of
			<PlayerName {players} id={plan.preparer_id} />'s marginalia
			before this plan completes.
		</p>
		{#if messyError}<ErrorText message={messyError} variant="panel" />{/if}
		<!-- Tearing a courtier's last marginalia destroys it, which the owner can
		     avoid by adding another first: the picker gives the same heads-up
		     every other break picker does. -->
		<BreakPicker
			label="Marginalium to break"
			items={scene.preparerMarginaliaAssets}
			{players}
			emptyMessage="The preparer has no marginalia to break."
			selectedMarginaliaID={messyMarginaliaID}
			onSelect={(mID) => (messyMarginaliaID = mID)}
		/>
		<button class="action-btn primary" onclick={() => onMessyBreak(plan)}
			disabled={!messyMarginaliaID || messyBusy}>
			{messyBusy ? '…' : 'Break marginalia'}
		</button>
		<EndsNote text="This is the last step: Exchange Courtiers resolves when you submit." />
	</div>
{:else}
	<div class="messy-break-section">
		<fieldset class="resolve-mirror-wrap resolve-mirror" disabled>
			<BreakPicker
				label="Marginalium to break"
				items={scene.preparerMarginaliaAssets}
				{players}
				emptyMessage="The preparer has no marginalia to break."
				selectedMarginaliaID={null}
				onSelect={() => {}}
				readOnly
			/>
		</fieldset>
	</div>
{/if}
