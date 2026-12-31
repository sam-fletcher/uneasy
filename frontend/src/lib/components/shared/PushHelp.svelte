<!-- PushHelp.svelte
  What to do when this browser can't be turned on from a button: the steps for an iPhone or iPad
  without the app on its Home Screen, or for notifications the browser has blocked, and the notice
  for a browser with no push at all. The Profile's Notifications section and the lobby's row both
  draw it, so the two say the same (owner, 2026-12-26, DECISIONS "Notification help").

  lib/notifications/push.ts picks which lines a browser gets, and shared/StepList.svelte draws them.

  Nothing here waits: which lines to show is read from the browser once, as the component is made.
  The one exception is Android's version, which the screen reads and passes down.
-->
<script lang="ts">
	import './actionButton.css';
	import type { Snippet } from 'svelte';
	import { blockedSteps, installSteps, readDevice } from '#lib/notifications/push.js';
	import Notice from './Notice.svelte';
	import StepList from './StepList.svelte';

	interface Props {
		/** Which of the states no button can turn this browser on from. */
		need: 'ios-needs-install' | 'denied' | 'unsupported';
		/** False where the screen has already said why, as the lobby's row does for an iPhone. */
		lead?: boolean;
		/** Android's major version, where known: it decides a line under the installed app's blocked steps. */
		androidVersion?: number | null;
		/** On a blocked screen, what comes before the steps: "Play on the app" (shared/InstallRow.svelte).
		 *  The steps are then the other way, and say so. */
		first?: Snippet;
		/** Announce "Notifications are blocked" when it appears, as in the lobby's row. */
		live?: boolean;
	}

	const { need, lead = true, androidVersion = null, first, live = false }: Props = $props();

	const device = readDevice();
	const install = installSteps(device);
	const help = $derived(
		need === 'ios-needs-install' ? install : need === 'denied' ? blockedSteps(device, androidVersion) : null,
	);
	const offersCopy = $derived(need === 'unsupported' || (need === 'ios-needs-install' && install.copyLink));

	// "Link copied.", or the address itself where the clipboard refused (permissions, a page inside
	// another app, an insecure context), to copy by hand.
	let note = $state<{ text: string; copied: boolean } | null>(null);
	async function copyLink() {
		const url = window.location.href;
		try {
			await navigator.clipboard.writeText(url);
			note = { text: 'Link copied.', copied: true };
		} catch {
			note = { text: url, copied: false };
		}
	}
</script>

{#snippet copyButton()}
	<button type="button" class="action-btn secondary not-a-move" onclick={copyLink}>Copy link</button>
{/snippet}

<div class="push-help">
	{#if need === 'unsupported'}
		<Notice tone="warning">This browser can't show notifications.</Notice>
		<div class="elsewhere">
			<p>Open this page in Chrome, Edge, Firefox or Safari</p>
			{@render copyButton()}
		</div>
	{:else if help}
		{#if need === 'denied' && first}
			<Notice tone="warning" {live}>Notifications are blocked.</Notice>
			{@render first()}
			<p>Or allow them in this browser:</p>
		{:else if need === 'denied'}
			<Notice tone="warning" {live}>Notifications are blocked. To allow them:</Notice>
		{:else if lead}
			<p>Add to your Home Screen to get notifications:</p>
		{/if}
		<StepList steps={help.steps} />
		{#if help.footnote}<p class="footnote">{help.footnote}</p>{/if}
		{#if offersCopy}
			<div class="copy-row">{@render copyButton()}</div>
		{/if}
	{/if}
	{#if offersCopy}
		<p class={['copy-note', { copied: note?.copied }]} aria-live="polite">{note?.text ?? ''}</p>
	{/if}
</div>

<style>
	.push-help {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		line-height: 1.4;
	}
	p {
		margin: 0;
	}
	.footnote {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	/* Words on the left, the button at the right. */
	.elsewhere {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
	}
	.elsewhere p {
		min-width: 0;
	}
	.elsewhere .action-btn {
		flex: none;
		align-self: center;
	}
	.copy-row {
		display: flex;
		justify-content: flex-end;
	}
	.copy-note {
		font-size: var(--text-small);
		text-align: right;
		overflow-wrap: anywhere;
	}
	/* Always drawn, so that a screen reader is listening when it fills; until then it takes back the
	   gap above it. */
	.copy-note:empty {
		margin-top: calc(-1 * var(--space-2));
	}
	.copy-note.copied {
		color: var(--color-success);
	}
</style>
