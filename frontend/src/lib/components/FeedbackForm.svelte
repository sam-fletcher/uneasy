<!-- FeedbackForm.svelte
  Login-gated feedback intake (adr/FEEDBACK_AND_RESET_PLAN.md). Rendered
  inside a RetinueSheet by its callers (HelpButton, the profile page) — this component is just the sheet content,
  mirroring how HelpContent works.

  gameId/route/phase are client-side context the server can't see on its
  own; in-game callers pass the current table/phase, the profile page passes
  none of them.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import { onMount } from 'svelte';
	import { getMe, sendKeyIsSpent, submitFeedback } from '#lib/api/index.js';
	import { SavedText } from '#lib/savedText.svelte.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import { Attempt } from '#lib/sync/attempt.svelte.js';

	let { gameId, route, phase }: { gameId?: string; route?: string; phase?: string } = $props();

	let loggedIn = $state<boolean | null>(null);
	// Held in memory only (the form has no seat to save under, and goes with its sheet): what it
	// gives is the send key, so a second tap after a lost answer sends nothing twice
	// (handler/move_requests.go). An edit of either field makes a new message.
	const body = new SavedText(() => null);
	let contact = $state('');
	let submitting = $state(false);
	let submitted = $state(false);
	let error = $state('');

	const account = new Attempt(
		async () => {
			loggedIn = (await getMe()) !== null;
		},
		'Could not check whether you are logged in.',
		'load',
	);
	onMount(() => void account.run());

	async function submit() {
		const text = body.value.trim();
		if (!text || submitting) return;
		submitting = true;
		error = '';
		const key = body.sendKey();
		const sent = body.sending();
		try {
			await submitFeedback(
				{
					body: text,
					contact: contact.trim() || undefined,
					game_id: gameId !== undefined ? Number(gameId) : undefined,
					route,
					phase,
				},
				key,
			);
			sent();
			submitted = true;
		} catch (e) {
			if (sendKeyIsSpent(e)) body.forgetSendKey();
			error = e instanceof Error ? e.message : 'Could not send feedback.';
		} finally {
			submitting = false;
		}
	}
</script>

<div class="feedback-form">
	{#if loggedIn === null && account.error}
		<ErrorText message={account.error} />
		<button class="action-btn primary" type="button" onclick={() => void account.run()} disabled={account.busy}>
			{account.busy ? 'Trying…' : 'Try again'}
		</button>
	{:else if loggedIn === null}
		<p class="muted-text">Loading…</p>
	{:else if !loggedIn}
		<p class="muted-text">Log in to send feedback.</p>
	{:else if submitted}
		<Notice tone="success" live>Thanks — it's been recorded.</Notice>
	{:else}
		<label class="field-label" for="feedback-body">What's on your mind?</label>
		<textarea
			id="feedback-body"
			rows={5}
			bind:value={body.value}
			maxlength={TEXT_LIMITS.NARRATIVE}
			placeholder="A bug, something confusing, an idea — whatever it is."
			disabled={submitting}></textarea>

		<label class="field-label" for="feedback-contact">How to reach you (optional)</label>
		<input
			id="feedback-contact"
			type="text"
			bind:value={contact}
			oninput={() => body.forgetSendKey()}
			maxlength={TEXT_LIMITS.EMAIL}
			placeholder="Email, Discord, whatever's easiest"
			disabled={submitting}
		/>

		<p class="privacy-note muted-text small">Stored with your account name so we can follow up.</p>

		{#if error}<ErrorText message={error} />{/if}

		<button class="action-btn primary" onclick={submit} disabled={submitting || !body.value.trim()}>
			{submitting ? 'Sending…' : 'Send feedback'}
		</button>
	{/if}
</div>

<style>
	.feedback-form {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
	.field-label {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	/* The global input rule (+layout.svelte) doesn't cover <textarea>, so the
	   same look is spelled out here. Inside a sheet, a field sits one step
	   above the sheet's own surface. */
	textarea {
		background: var(--color-surface-2);
		color: inherit;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-control);
		font: inherit;
		font-size: var(--text-body);
		padding: var(--space-2) var(--space-3);
		resize: vertical;
		min-height: 100px;
	}
	textarea:focus {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	/* Each text field is a touch target, so it is at least the touch floor. */
	.feedback-form input {
		min-height: var(--size-tap);
	}
	.privacy-note {
		margin: 0;
	}
	.action-btn {
		align-self: flex-start;
	}
</style>
