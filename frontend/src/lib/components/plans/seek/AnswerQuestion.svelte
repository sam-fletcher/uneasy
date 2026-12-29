<!-- Seek/AnswerQuestion.svelte
  The questioned player answers truthfully — or vetoes, if they outrank the preparer on
  knowledge (once, on the first question). Shown in place of the sub-step area to the
  player a question is pending for.
-->
<script lang="ts">
	import Quote from '#lib/components/shared/Quote.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import RecordField from '#lib/components/shared/RecordField.svelte';
	import { vetoQuestion, answerQuestion, type Plan } from '#lib/api/index.js';
	import { afterFailedMove } from '#lib/plans/stepError.js';
	import EndsNote from '../shared/EndsNote.svelte';
	import type { PlanContext } from '../types';
	import type { SeekScene } from './shared';
	import type { SeekDrafts } from './drafts.svelte';
	import { readsAsYou } from '#lib/plans/copyContext.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import { sentUnlessEdited } from '#lib/plans/unansweredMove.svelte.js';

	let {
		ctx,
		plan,
		scene,
		pendingQuestion,
		drafts,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: SeekScene;
		pendingQuestion: NonNullable<SeekScene['pendingQuestion']>;
		drafts: SeekDrafts;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	// Target's answer/veto of the open question.
	let answerBusy = $state(false);
	async function submitAnswer(p: Plan) {
		if (answerBusy || !drafts.answerText.trim()) return;
		answerBusy = true;
		error = '';
		try {
			const sent = drafts.texts.answer.sending();
			const answer = drafts.answerText.trim();
			const vetoed = scene.askVetoedTargetID != null;
			const answered = scene.done.answer;
			const step = drafts.owed.answer.sent(
				answered,
				// The count is part of it: the same words to a later question are another answer.
				[pendingQuestion.question, answer, vetoed, answered],
				sentUnlessEdited(drafts.texts.answer),
				{ draft: drafts.texts.answer, compared: true },
			);
			await answerQuestion(p.id, answer, { step, vetoed });
			drafts.owed.answer.answered();
			sent();
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not answer.';
			drafts.owed.answer.failed(e);
			await afterFailedMove(e, onPlansChanged);
		} finally {
			answerBusy = false;
		}
	}
	async function submitVeto(p: Plan) {
		if (answerBusy) return;
		answerBusy = true;
		error = '';
		try {
			await vetoQuestion(p.id);
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not veto.';
			await afterFailedMove(e, onPlansChanged);
		} finally {
			answerBusy = false;
		}
	}
</script>

<div class="plan-form">
	<p class="choices-header">A question for <PlayerName {players} id={pendingQuestion.target_id} reader /></p>
	<p class="ft-prompt"><PlayerName {players} id={plan.preparer_id} /> asks:</p>
	<p class="q-quote"><Quote text={pendingQuestion.question} /></p>
	<RecordField>
		<label class="form-label">
			Your truthful answer
			<textarea
				rows={3}
				bind:value={drafts.answerText}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="Answer the question…"></textarea>
		</label>
	</RecordField>
	<div class="form-actions">
		<button
			class="action-btn primary"
			onclick={() => submitAnswer(plan)}
			disabled={answerBusy || !drafts.answerText.trim()}
		>
			{answerBusy ? '…' : 'Answer'}
		</button>
		{#if pendingQuestion.vetoable}
			<button class="action-btn secondary" onclick={() => submitVeto(plan)} disabled={answerBusy}>
				Veto (ask another)
			</button>
		{/if}
	</div>
	<EndsNote
		show={scene.totalOwed === 1 && scene.aqRemaining === 1}
		text="Answering is the last step: Seek Answers resolves when you answer. A veto ends nothing."
	/>
	{#if pendingQuestion.vetoable}
		<p class="choices-note muted">
			{#if readsAsYou(ctx, pendingQuestion.target_id)}You outrank <PlayerName {players} id={plan.preparer_id} /> on knowledge,
				so you may veto this first question — they'll have to ask another.{:else}<PlayerName
					{players}
					id={pendingQuestion.target_id}
				/> outranks <PlayerName {players} id={plan.preparer_id} /> on knowledge. You may veto this first question, and <PlayerName
					{players}
					id={plan.preparer_id}
				/> will have to ask another.{/if}
		</p>
	{/if}
</div>

<style>
	/* The question put to a player, in quotation marks. Quoted player text is not
	   styled (the style guide keeps italic for asset names), so it is body text
	   with no margin of its own: the same as the rumor in Spread Rumors. */
	.q-quote {
		margin: 0;
	}
</style>
