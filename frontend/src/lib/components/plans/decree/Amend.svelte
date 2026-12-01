<!-- Decree/Amend.svelte
  Mar: the council amends the law in turn, lowest power first. The amender rewrites the
  body (or leaves it unchanged); everyone else is told who is next.
-->
<script lang="ts">
	import PlayerName from '$lib/components/shared/PlayerName.svelte';
	import { amendDecree, skipAmend, type Plan } from '$lib/api';
	import { TEXT_LIMITS } from '$lib/textLimits';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';

	let { ctx, plan, scene, error = $bindable('') }: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	let amendDraft = $state('');
	let amendBusy = $state(false);
	let amendSeededFor = $state<number | null>(null);
	// Seed the amend editor with the current law body when it becomes my turn.
	$effect(() => {
		if (scene.myAmendTurn && amendSeededFor !== plan.id) {
			amendDraft = scene.lawText;
			amendSeededFor = plan.id;
		}
	});
	async function submitAmend(p: Plan) {
		if (amendBusy || !amendDraft.trim()) return;
		amendBusy = true; error = '';
		try {
			await amendDecree(p.id, amendDraft.trim());
			amendSeededFor = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not amend the decree.';
		} finally { amendBusy = false; }
	}
	async function submitSkipAmend(p: Plan) {
		if (amendBusy) return;
		amendBusy = true; error = '';
		try {
			await skipAmend(p.id);
			amendSeededFor = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not skip your amendment.';
		} finally { amendBusy = false; }
	}
</script>

{#if scene.myAmendTurn}
	<div class="plan-form">
		<p class="ft-prompt">
			Rewrite the law's text. The next council member amends your version.
		</p>
		<label class="form-label">
			<textarea rows={3} bind:value={amendDraft} class="form-textarea" maxlength={TEXT_LIMITS.LONG_TEXT}
				placeholder="The amended law…"></textarea>
		</label>
		<div class="form-actions">
			<button class="action-btn primary"
				onclick={() => submitAmend(plan)}
				disabled={amendBusy || !amendDraft.trim()}>
				{amendBusy ? '…' : 'Submit amendment'}
			</button>
			<button class="action-btn secondary"
				onclick={() => submitSkipAmend(plan)}
				disabled={amendBusy}>
				{amendBusy ? '…' : 'Leave unchanged'}
			</button>
		</div>
		<EndsNote show={scene.amendmentsRemaining === 1}
			text="You are the last amender: amending or leaving it unchanged ends the amendments, and the signatory's addendum comes next." />
	</div>
{:else}
	<p class="choices-note muted">
		The council is amending the law ({scene.amendmentsRemaining} to go).
		{#if scene.nextAmender != null}Next: <PlayerName {players} id={scene.nextAmender} />.{/if}
	</p>
{/if}
