<!--
  EveryMutedLine.svelte — while every table is muted, the line above "Your
  tables" that says so, on every device, and ends it (DECISIONS, "Quieter
  reminders"). It shows with no tables too: the mute is the account's.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import { untilDate } from '#lib/notifications/muteWords.js';

	interface Props {
		/** When the mute on every table ends. */
		until: string;
		/** A reminder write is out, so Unmute is off. */
		pending: boolean;
		/** A failed Unmute from here. A failed change in a sheet shows by what opened the sheet. */
		error?: string;
		onUnmute: () => void;
	}

	const { until, pending, error, onUnmute }: Props = $props();
</script>

<div class="every-muted" data-action="mute-line">
	{#if error}<div class="every-error" data-error="mute-line"><ErrorText message={error} /></div>{/if}
	<div class="every-words">
		<span class="every-title">
			<BellGlyph size={16} struck />
			<span>Reminders muted until {untilDate(until)}</span>
		</span>
		<span class="every-pings">Pings still reach you</span>
	</div>
	<button type="button" class="action-btn secondary" disabled={pending} onclick={onUnmute}>Unmute</button>
</div>

<style>
	.every-muted {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
		padding: var(--space-3) 0;
		border-top: 1px solid var(--color-border);
		border-bottom: 1px solid var(--color-border);
		/* The struck bell is cut in the colour it sits on: the page. */
		--bell-strike-bg: var(--color-bg);
	}
	.every-error {
		flex: 1 1 100%;
	}
	.every-words {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.every-title {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}
	.every-pings {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.every-muted .action-btn {
		flex: none;
		align-self: center;
	}
</style>
