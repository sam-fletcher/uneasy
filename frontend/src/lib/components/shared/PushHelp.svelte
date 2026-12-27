<!-- PushHelp.svelte
  What to do when this browser can't be turned on from a button: the steps for an iPhone or iPad
  without the app on its Home Screen, or for notifications the browser has blocked, and the notice
  for a browser with no push at all. The Profile's Notifications section and the lobby's row both
  draw it, so the two say the same (owner, 2026-12-26, DECISIONS "Notification help").

  The steps are one tap a line: the number, the button's own icon, then its name in deep gold, and
  lib/push.ts picks which lines a browser gets. A line with no icon keeps the icon column empty. The
  icons are decoration, so a line that is only an icon and a place says the button's name in hidden
  words. It stays a real ordered list, numbered by the browser.

  Nothing here waits: which lines to show is read from the browser once, as the component is made.
-->
<script lang="ts">
	import './actionButton.css';
	import { blockedSteps, installSteps, readDevice, stepWords } from '#lib/push.js';
	import Notice from './Notice.svelte';
	import StepGlyph from './StepGlyph.svelte';

	interface Props {
		/** Which of the states no button can turn this browser on from. */
		need: 'ios-needs-install' | 'denied' | 'unsupported';
		/** False where the screen has already said why, as the lobby's row does for an iPhone. */
		lead?: boolean;
	}

	const { need, lead = true }: Props = $props();

	const device = readDevice();
	const install = installSteps(device);
	const help = $derived(need === 'ios-needs-install' ? install : need === 'denied' ? blockedSteps(device) : null);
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
		{#if need === 'denied'}
			<Notice tone="warning">Notifications are blocked. To allow them:</Notice>
		{:else if lead}
			<p>Add to your Home Screen to get notifications:</p>
		{/if}
		<ol>
			{#each help.steps as step, i (i)}
				<li>
					<span class="line">
						<span class="step-icon" aria-hidden="true">
							{#if step.icon}<StepGlyph name={step.icon} />{/if}
						</span>
						<!-- The space after the hidden name is in the expression: Svelte trims one in the markup. -->
						<span class="words">
							{#if step.name}<span class="sr-only">
									{`${step.name}, `}
								</span>{/if}{#each stepWords(step.words) as piece, j (j)}{#if piece.name}<strong>
										{piece.text}
									</strong>{:else}{piece.text}{/if}{/each}
						</span>
					</span>
				</li>
			{/each}
		</ol>
		{#if help.footnote}<p class="footnote">{help.footnote}</p>{/if}
		{#if offersCopy}
			<div class="copy-row">{@render copyButton()}</div>
		{/if}
	{/if}
	{#if offersCopy}
		<p class="copy-note" class:copied={note?.copied} aria-live="polite">{note?.text ?? ''}</p>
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
	/* Kept as a plain list, its marker the number: a flex or grid item has no marker, and drawing
	   numbers ourselves would take the list from VoiceOver. */
	ol {
		margin: 0;
		padding-left: var(--space-5);
		list-style: decimal;
	}
	li + li {
		margin-top: var(--space-2);
	}
	li::marker {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}
	/* Baseline alignment, so the marker sits level with the words and not with the icon. */
	.line {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
	}
	.step-icon {
		display: flex;
		justify-content: center;
		align-self: center;
		flex: none;
		width: 24px;
		color: var(--color-text-gold);
	}
	.words {
		flex: 1;
		min-width: 0;
	}
	/* The names a player looks for on their own screen. */
	strong {
		color: var(--color-text-gold);
		font-weight: 600;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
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
