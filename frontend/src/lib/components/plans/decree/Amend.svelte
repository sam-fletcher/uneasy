<!-- Decree/Amend.svelte
  Mar: the council amends the law in turn, lowest power first. The amender rewrites the
  body (or leaves it unchanged); everyone else sees the amender's own screen, as a copy.
-->
<script lang="ts">
	import { amendDecree, skipAmend, type Plan } from '#lib/api/index.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';
	import type { PlanContext } from '../types';
	import type { DecreeScene } from './shared';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import { useSavedPlanText } from '#lib/savedText.svelte.js';
	import RecordField from '#lib/components/shared/RecordField.svelte';

	let {
		ctx,
		plan,
		scene,
		reportFor,
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: DecreeScene;
		/** Writes the panel's error line, for the step the request was sent from. */
		reportFor: () => (text: string) => void;
	} = $props();

	const onPlansChanged = $derived(ctx.onPlansChanged);

	// The editor opens on the law as it stands at the drawn player's own turn (each amender
	// has their own saved text); what they haven't rewritten follows the law.
	const amend = useSavedPlanText(
		() => ctx,
		() => `${plan.id}:amend:${scene.nextAmender}`,
		() => scene.lawText,
	);
	let amendBusy = $state(false);
	async function submitAmend(p: Plan) {
		if (amendBusy || !amend.value.trim()) return;
		amendBusy = true;
		const report = reportFor();
		report('');
		try {
			const sent = amend.sending();
			await amendDecree(p.id, amend.value.trim());
			sent();
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not amend the decree.');
			await afterFailedMove(e, onPlansChanged);
		} finally {
			amendBusy = false;
		}
	}
	async function submitSkipAmend(p: Plan) {
		if (amendBusy) return;
		amendBusy = true;
		const report = reportFor();
		report('');
		try {
			const sent = amend.sending();
			await skipAmend(p.id);
			sent();
			onPlansChanged();
		} catch (e) {
			report(e instanceof Error ? e.message : 'Could not skip your amendment.');
			await afterFailedMove(e, onPlansChanged);
		} finally {
			amendBusy = false;
		}
	}
</script>

{#if scene.myAmendTurn}
	<div class="plan-form">
		<p class="ft-prompt">
			Rewrite the law's text. The next council member amends <PlayerName
				players={ctx.players}
				id={ctx.currentPlayerID}
				reader
				possessive
			/> version.
		</p>
		<RecordField>
			<label class="form-label">
				<textarea
					rows={3}
					bind:value={amend.value}
					class="form-textarea"
					maxlength={TEXT_LIMITS.LONG_TEXT}
					placeholder="The amended law…"></textarea>
			</label>
		</RecordField>
		<div class="form-actions">
			<button class="action-btn primary" onclick={() => submitAmend(plan)} disabled={amendBusy || !amend.value.trim()}>
				{amendBusy ? '…' : 'Submit amendment'}
			</button>
			<button class="action-btn secondary" onclick={() => submitSkipAmend(plan)} disabled={amendBusy}>
				{amendBusy ? '…' : 'Leave unchanged'}
			</button>
		</div>
		<EndsNote show={scene.amendmentsRemaining === 1}>
			{#if readsAsYou(ctx, ctx.currentPlayerID)}You are{:else}<PlayerName
					players={ctx.players}
					id={ctx.currentPlayerID}
				/>
				is{/if} the last amender: amending or leaving it unchanged ends the amendments, and the signatory's addendum comes
			next.
		</EndsNote>
	</div>
{/if}
