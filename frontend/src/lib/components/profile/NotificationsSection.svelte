<!--
  NotificationsSection.svelte — the Profile's Notifications section: what you
  get (reminders, pings), and whether this device gets it (DECISIONS, "Quieter
  reminders").

  Whatever the player can do next stands first, above the two rows (owner,
  2026-12-26, DECISIONS "Notification help"): turning this device on, or the
  steps where no button can (PushHelp). On, nothing stands there. Reminders and
  pings are turned on and off together, for this device: on by that button, off
  by the quiet one at the foot. Between "on" and "off" sits the mute on every
  table, which holds back reminders only and is the account's, not the device's.

  Until this browser has been read, the section claims nothing: the rows keep
  their places with no state, bell or button. An iPhone that hasn't added the
  app, and a browser with no push, are told at once.

  A device that is off offers no Mute, even when another device is on: the line
  above "Your tables" (EveryMutedLine) is where a running mute is ended from
  such a device.

  It reads nothing and sends nothing itself. The page does both, and draws each
  failed action's message here through `muteError` and `deviceError`.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import AtGlyph from '#lib/components/AtGlyph.svelte';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import PushHelp from '#lib/components/shared/PushHelp.svelte';
	import { untilDate } from '#lib/muteWords.js';
	import type { PushState } from '#lib/push.js';

	interface Props {
		/** Null until this browser has been read. */
		pushState: PushState | null;
		/** The server has push keys; without them no device can be turned on. */
		serverCanPush: boolean;
		/** False for an account that switched notifications off and has not turned
		 *  a device on since. No screen turns it off any more. */
		accountOn: boolean;
		/** The mute on every table while it runs, else null. */
		mutedUntil: string | null;
		/** A change to this device is out. */
		deviceBusy: boolean;
		/** The last tap on "Turn both on" left the device off: the prompt was closed without an answer. */
		nothingChanged?: boolean;
		deviceError?: string;
		/** A change to the mute failed and its sheet is shut. */
		muteError?: string;
		/** "Mute" or "Change": opens the sheet for every table. */
		onMute: () => void;
		onTurnOn: () => void;
		onTurnOff: () => void;
	}

	const {
		pushState,
		serverCanPush,
		accountOn,
		mutedUntil,
		deviceBusy,
		nothingChanged = false,
		deviceError,
		muteError,
		onMute,
		onTurnOn,
		onTurnOff,
	}: Props = $props();

	// What stands in for the button when this browser can't be turned on at all. A browser with no
	// push at all, or an iPhone without the app on its home screen, says that whatever the server is
	// set up to do.
	const cannot = $derived.by(() => {
		if (pushState === null) return null;
		if (pushState === 'unsupported' || pushState === 'ios-needs-install') return pushState;
		if (!serverCanPush) return 'unconfigured';
		return pushState === 'denied' ? 'denied' : null;
	});
	const on = $derived(cannot === null && pushState === 'on' && accountOn);
	const reminders = $derived(!on ? 'Off' : mutedUntil ? `Muted until ${untilDate(mutedUntil)}` : 'On');
</script>

{#snippet error()}
	{#if deviceError}<div data-error="push"><ErrorText message={deviceError} /></div>{/if}
{/snippet}

<!-- What the player can do next. -->
{#if pushState === null}
	<!-- The button's place. -->
	<div class="notify-next notify-next-space"></div>
{:else if !on}
	<div class="notify-next">
		{@render error()}
		{#if cannot === 'unconfigured'}
			<p class="muted-text small">Push isn't configured on this server yet.</p>
		{:else if cannot !== null}
			<PushHelp need={cannot} />
		{:else}
			<div class="notify-head">
				<span>Off on this device</span>
				<button type="button" class="action-btn primary" data-action="push" disabled={deviceBusy} onclick={onTurnOn}>
					{deviceBusy ? '…' : 'Turn both on'}
				</button>
			</div>
			{#if nothingChanged}
				<p class="muted-text small" role="status">Nothing changed. You can try again.</p>
			{/if}
		{/if}
	</div>
{/if}

<div class="notify-rows">
	<div class="notify-row">
		{#if muteError}<div data-error="mute-every"><ErrorText message={muteError} /></div>{/if}
		<div class="notify-head" data-action="mute-every">
			<span class="notify-words">
				{#if pushState === null}
					<span class="notify-glyph-space"></span>
					<span>Reminders</span>
				{:else}
					<BellGlyph size={16} struck={!on || mutedUntil !== null} />
					<span>Reminders: {reminders}</span>
				{/if}
			</span>
			{#if on}
				<button
					type="button"
					class="action-btn secondary"
					aria-haspopup="dialog"
					aria-label={mutedUntil ? 'Change the mute on every table' : 'Mute reminders at every table'}
					onclick={onMute}
				>
					{mutedUntil ? 'Change' : 'Mute'}
				</button>
			{/if}
		</div>
		<!-- The schedule in a sentence: handler/reminder_ladder.go (owner, 2026-12-12). -->
		<p class="notify-hint">
			When a table is waiting on you. After an hour, then less often over a week, never between 11pm and 8am.
		</p>
	</div>
	<div class="notify-row">
		<span class="notify-words">
			<AtGlyph size={16} />
			<span>{pushState === null ? 'Pings' : `Pings: ${on ? 'On' : 'Off'}`}</span>
		</span>
		<p class="notify-hint">When someone @mentions you in chat.</p>
	</div>
</div>

{#if on}
	{@render error()}
	<button type="button" class="action-btn quiet" data-action="push" disabled={deviceBusy} onclick={onTurnOff}>
		{deviceBusy ? '…' : 'Turn off both on this device'}
	</button>
{/if}

<style>
	/* The struck bell is cut in the colour it sits on: this section is on the page. */
	.notify-rows {
		--bell-strike-bg: var(--color-bg);
	}
	/* What to do next, with a line under it, as the rows have. */
	.notify-next {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		padding-bottom: var(--space-3);
		border-bottom: 1px solid var(--color-border);
	}
	.notify-next-space {
		min-height: var(--size-tap);
	}
	/* A line under each row. */
	.notify-row {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-3) 0;
		border-bottom: 1px solid var(--color-border);
	}
	.notify-row:first-child {
		padding-top: 0;
	}
	.notify-next + .notify-rows .notify-row:first-child {
		padding-top: var(--space-3);
	}
	/* Words on the left, the button at the right end; the button's height is the row's. */
	.notify-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		min-height: var(--size-tap);
	}
	.notify-head .action-btn {
		flex: none;
		align-self: center;
	}
	.notify-words {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		min-width: 0;
	}
	.notify-glyph-space {
		width: 16px;
	}
	/* "Turn off both" stands at the right, as the section's other buttons do. */
	.action-btn.quiet {
		align-self: flex-end;
		text-align: right;
	}
	.notify-hint {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
