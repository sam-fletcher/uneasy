<!-- Seek/AskQuestion.svelte
  Sub-step: ask a player a question (they must be truthful). A two-sided flow: the
  target answers (or, if they outrank the preparer on knowledge, vetoes the first
  question once — AnswerQuestion). While one is pending this reads who is being waited
  on; after a veto the replacement question stays with the same player.
-->
<script lang="ts">
	import Quote from '#lib/components/shared/Quote.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { askQuestion, type Plan } from '#lib/api/index.js';
	import PlayerChips from '../PlayerChips.svelte';
	import type { PlanContext } from '../types';
	import type { SeekScene } from './shared';
	import type { SeekDrafts } from './drafts.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';

	let {
		ctx,
		plan,
		scene,
		drafts,
		error = $bindable(''),
	}: {
		ctx: PlanContext;
		plan: Plan;
		scene: SeekScene;
		drafts: SeekDrafts;
		/** The panel's error line (ResolvingCard draws it). */
		error?: string;
	} = $props();

	const players = $derived(ctx.players);
	const onPlansChanged = $derived(ctx.onPlansChanged);

	const canSubflow = $derived(scene.amChoiceActor);
	const pendingQuestion = $derived(scene.pendingQuestion);
	const askVetoedTargetID = $derived(scene.askVetoedTargetID);

	// A veto locks the target: "ask another [question] in its stead" goes to the
	// same player, so the chip row collapses to them, pre-selected.
	const aqTargetID = $derived(askVetoedTargetID ?? drafts.aqPickedID);
	const aqChoices = $derived(
		askVetoedTargetID != null ? scene.questionTargets.filter((p) => p.id === askVetoedTargetID) : scene.questionTargets,
	);
	let aqBusy = $state(false);
	async function submitAskQuestion(p: Plan) {
		if (aqBusy || aqTargetID == null || !drafts.aqQuestion.trim()) return;
		aqBusy = true;
		error = '';
		try {
			const sent = drafts.texts.ask.sending();
			await askQuestion(p.id, aqTargetID, drafts.aqQuestion.trim());
			sent();
			drafts.aqPickedID = null;
			onPlansChanged();
		} catch (e) {
			error = e instanceof Error ? e.message : 'Could not ask question.';
		} finally {
			aqBusy = false;
		}
	}
</script>

<div class="plan-form">
	<p class="choices-header">Ask a player a question</p>
	<p class="choices-note">{scene.aqRemaining} remaining.</p>
	{#if pendingQuestion != null}
		<p class="choices-note">
			The question for <PlayerName {players} id={pendingQuestion.target_id} reader />,
			{pendingQuestion.vetoable ? 'to answer or veto' : 'to answer'}:
		</p>
		<p class="q-quote"><Quote text={pendingQuestion.question} /></p>
	{:else}
		{#if askVetoedTargetID != null}
			<p class="choices-note muted">
				The last question was vetoed by
				<PlayerName {players} id={askVetoedTargetID} reader /> — ask them another (it can't be vetoed).
			</p>
		{/if}
		<PlayerChips
			players={aqChoices}
			isActive={(p) => p.id === aqTargetID}
			onSelect={(p) => (drafts.aqPickedID = p.id)}
			readOnly={!canSubflow || askVetoedTargetID != null}
			theirs={!canSubflow}
		/>
		<label class="form-label">
			<!-- Named, never "your": the question is asked under the preparer's name (design principle 10). -->
			<span>
				{#if aqTargetID != null}Question for <PlayerName {players} id={aqTargetID} reader />{:else}Question{/if}
			</span>
			<textarea
				rows={2}
				bind:value={drafts.aqQuestion}
				class="form-textarea"
				maxlength={TEXT_LIMITS.NARRATIVE}
				placeholder="Ask a question they must answer truthfully…"></textarea>
		</label>
		{#if canSubflow}
			<button
				class="action-btn primary"
				onclick={() => submitAskQuestion(plan)}
				disabled={aqBusy || aqTargetID == null || !drafts.aqQuestion.trim()}
			>
				{aqBusy ? '…' : 'Ask question'}
			</button>
		{/if}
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
