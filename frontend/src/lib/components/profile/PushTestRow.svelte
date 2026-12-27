<!-- PushTestRow.svelte
  "Not getting them?" on the Profile: send this device a test, say whether it showed, and what to do
  if it didn't (DECISIONS "Notification help"). lib/pushTest.ts holds what it says; this draws it.

  The row's header never moves: everything grows under it. "Turn off both on this device" sits just
  below in the same column as these buttons and acts on one tap, so from a send on the body keeps
  the height of its "lost" words, and a change nobody tapped for (the test arriving, or 20 seconds
  running out) never makes it shorter.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import { tick, untrack } from 'svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import Notice from '#lib/components/shared/Notice.svelte';
	import StepList from '#lib/components/shared/StepList.svelte';
	import type { CheckList } from '#lib/push.js';
	import type { PushTestView } from '#lib/pushTest.js';

	interface Props {
		view: PushTestView;
		/** What may be hiding a test on this browser's kind of device. */
		list: CheckList;
		onSend: () => void;
		onTryAgain: () => void;
		/** "Yes" or "No" to "Did you see it?". */
		onSaw: (yes: boolean) => void;
		onOpen: () => void;
	}

	const { view, list, onSend, onTryAgain, onSaw, onOpen }: Props = $props();

	const hiding = $derived(`Something on your ${list.thing} may be hiding it.`);
	// What a screen reader is told. A failed send is an alert already (ErrorText).
	const said = $derived(
		view.busy
			? 'Sending'
			: {
					ready: '',
					failed: '',
					arrived: 'It got here. Did you see it?',
					yes: 'This device works.',
					no: hiding,
					lost: "It hasn't got here.",
					limited: "You've sent five this hour. Try again later.",
				}[view.shows],
	);

	let root: HTMLDivElement;
	// Keyboard and screen-reader users keep a place when the button they're on is redrawn away: the
	// first button there now, else the row's header.
	$effect.pre(() => {
		void view.shows;
		untrack(() => {
			const focused = document.activeElement;
			if (!root?.contains(focused)) return;
			void tick().then(() => {
				if (focused?.isConnected) return;
				const next =
					root.querySelector<HTMLElement>('.row-body button') ?? root.querySelector<HTMLElement>('.row-head');
				next?.focus({ preventScroll: true });
			});
		});
	});

	let body = $state<HTMLDivElement>();
	/** The body's height before a change nobody tapped for. */
	let held = $state(0);
	$effect.pre(() => {
		const tapped = view.shows === 'ready' || view.shows === 'yes' || view.shows === 'no';
		untrack(() => {
			held = tapped ? 0 : (body?.offsetHeight ?? 0);
		});
	});
</script>

{#snippet button(words: string, onclick: () => void)}
	<button
		type="button"
		class="action-btn secondary not-a-move"
		aria-disabled={view.busy || undefined}
		aria-label={view.busy ? 'Sending' : undefined}
		{onclick}
	>
		{view.busy ? '…' : words}
	</button>
{/snippet}

<div bind:this={root} data-push-test-row>
	<HelpDisclosure title="Not getting them?" id="push-test-body" {onOpen}>
		<div class="test" class:sent={view.attempt > 0} style:--held="{held}px" bind:this={body}>
			{#if view.shows === 'ready'}
				<div class="ask">
					<p>Send one to this device</p>
					{@render button('Send a test', onSend)}
				</div>
			{:else if view.shows === 'arrived'}
				<div class="ask wraps">
					<p>It got here. Did you see it?</p>
					<div class="buttons">
						{@render button('No', () => onSaw(false))}
						{@render button('Yes', () => onSaw(true))}
					</div>
				</div>
			{:else if view.shows === 'yes'}
				<Notice tone="success">This device works.</Notice>
				<!-- The reminder times: handler/reminder_ladder.go; the hour after using a table and the
				     muted table: handler/push_notifications.go (DECISIONS "Notification help"). -->
				<p class="quiet">
					Nothing comes in the first hour of your move, within an hour of using that table, or from 11pm to 8am.
					Reminders don't come from a table you've muted.
				</p>
			{:else if view.shows === 'no'}
				{#if list.steps.length}
					<p>{hiding} Check:</p>
					<StepList bulleted steps={list.steps} />
				{:else}
					<p>{hiding}</p>
					<p>Check your computer's own notification settings.</p>
				{/if}
				<div class="ask">
					<p>Checked?</p>
					{@render button('Send another', onSend)}
				</div>
			{:else if view.shows === 'lost'}
				<Notice tone="warning">It hasn't got here.</Notice>
				{#if view.error}<ErrorText message={view.error} />{/if}
				<div class="ask">
					<p>Set this device up again</p>
					{@render button('Try again', onTryAgain)}
				</div>
			{:else if view.shows === 'failed'}
				<!-- Redrawn after each send, so that a second failure is announced too. -->
				{#key view.attempt - (view.busy ? 1 : 0)}
					<ErrorText message="Couldn't send it. Try again in a moment." />
				{/key}
				<div class="buttons">
					{@render button('Send another', onSend)}
				</div>
			{:else}
				<p>You've sent five this hour. Try again later.</p>
			{/if}
			<p class="sr-only" role="status">{said}</p>
		</div>
	</HelpDisclosure>
</div>

<style>
	.test {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		line-height: 1.4;
		min-height: var(--held, 0px);
	}
	/* The "lost" words' two lines: the notice, and the words beside a button. */
	.test.sent {
		min-height: max(var(--held, 0px), calc(var(--text-small) * 1.4 + var(--space-2) + var(--size-tap)));
	}
	p {
		margin: 0;
	}
	/* Words on the left, the button at the right. */
	.ask {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.ask p {
		min-width: 0;
	}
	/* The two answers go under the question where they don't fit beside it. */
	.wraps {
		flex-wrap: wrap;
	}
	.wraps .buttons {
		margin-left: auto;
	}
	.action-btn {
		flex: none;
		align-self: center;
	}
	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}
	.quiet {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	/* Takes no room and adds no gap. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
