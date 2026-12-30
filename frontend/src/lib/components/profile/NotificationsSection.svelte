<!--
  NotificationsSection.svelte — the Profile's Notifications section: what you
  get (reminders, pings), and whether this device gets it (DECISIONS, "Quieter
  reminders").

  Whatever the player can do next stands first, above the two rows (owner,
  2026-12-26, DECISIONS "Notification help"): turning this device on, or the
  steps where no button can (PushHelp). Under it, "Play on the app" (InstallRow), which stays once
  this device is on; on a blocked screen it comes first. With neither, nothing stands there. Reminders and
  pings are turned on and off together, for this device: on by that button, off
  by the quiet one at the foot. Between "on" and "off" sits the mute on every
  table, which holds back reminders only and is the account's, not the device's.

  Until this browser and the account have been read, the section claims nothing: the rows keep
  their places with no state, bell or button. An iPhone that hasn't added the
  app, and a browser with no push, are told at once.

  A device that is off offers no Mute, even when another device is on: the line
  above "Your tables" (EveryMutedLine) is where a running mute is ended from
  such a device.

  It reads nothing and sends nothing itself. The page does both, and draws each
  failed action's message here through `muteError` and `deviceError`. "Not getting them?" under
  Pings is the page's too (PushTestRow), passed in as `test`.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import AtGlyph from '#lib/components/AtGlyph.svelte';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import InstallRow from '#lib/components/shared/InstallRow.svelte';
	import PushHelp from '#lib/components/shared/PushHelp.svelte';
	import type { InstallRowState } from '#lib/notifications/install.js';
	import { keepInstallFocus } from '#lib/notifications/installFocus.svelte.js';
	import { untilDate } from '#lib/notifications/muteWords.js';
	import type { PushState } from '#lib/notifications/push.js';
	import type { Snippet } from 'svelte';

	interface Props {
		/** Whether this browser is on (lib/notifications/pushDevices.ts `browserState`, the account's part with it).
		 *  Null until this browser and the account have been read. */
		pushState: PushState | null;
		/** The server has push keys; without them no device can be turned on. */
		serverCanPush: boolean;
		/** The mute on every table while it runs, else null. */
		mutedUntil: string | null;
		/** A change to this device is out. */
		deviceBusy: boolean;
		/** The change out is "Try again", which shows its own wait: the buttons here keep their words. */
		swapping?: boolean;
		/** "Not getting them?", where it stands (lib/notifications/pushTest.ts `pushTestRowShows`). */
		test?: Snippet;
		/** The last tap on "Turn both on" left the device off: the prompt was closed without an answer. */
		nothingChanged?: boolean;
		deviceError?: string;
		/** A change to the mute failed and its sheet is shut. */
		muteError?: string;
		/** "Play on the app", where it stands (lib/notifications/install.ts `installScreen`). */
		install: InstallRowState;
		/** A tap on "Install". */
		onInstall: () => Promise<boolean>;
		/** "Mute" or "Change": opens the sheet for every table. */
		onMute: () => void;
		onTurnOn: () => void;
		onTurnOff: () => void;
	}

	const {
		pushState,
		serverCanPush,
		mutedUntil,
		deviceBusy,
		swapping = false,
		test,
		nothingChanged = false,
		deviceError,
		muteError,
		install,
		onInstall,
		onMute,
		onTurnOn,
		onTurnOff,
	}: Props = $props();

	keepInstallFocus(() => install.place, '#notifications');
	// On a blocked screen it comes before the steps; anywhere else it follows what can be done here.
	const leads = $derived(install.place === 'blocked' || install.place === 'installed');
	const follows = $derived(install.place === 'row');

	// What stands in for the button when this browser can't be turned on at all. A browser with no
	// push at all, or an iPhone without the app on its home screen, says that whatever the server is
	// set up to do.
	const cannot = $derived.by(() => {
		if (pushState === null) return null;
		if (pushState === 'unsupported' || pushState === 'ios-needs-install') return pushState;
		if (!serverCanPush) return 'unconfigured';
		return pushState === 'denied' ? 'denied' : null;
	});
	const on = $derived(cannot === null && pushState === 'on');
	const reminders = $derived(!on ? 'Off' : mutedUntil ? `Muted until ${untilDate(mutedUntil)}` : 'On');
</script>

{#snippet error()}
	{#if deviceError}<div data-error="push"><ErrorText message={deviceError} /></div>{/if}
{/snippet}

{#snippet installRow()}
	<InstallRow row={install} {onInstall} />
{/snippet}

<!-- What the player can do next. -->
{#if pushState === null}
	<!-- The button's place. -->
	<div class="notify-next notify-next-space"></div>
{:else if !on || follows}
	<div class="notify-next">
		{#if !on}
			{@render error()}
			{#if cannot === 'unconfigured'}
				<p class="muted-text small">Push isn't configured on this server yet.</p>
			{:else if cannot !== null}
				<PushHelp need={cannot} androidVersion={install.android} first={leads ? installRow : undefined} />
			{:else}
				<div class="notify-head">
					<span>Off on this device</span>
					<button type="button" class="action-btn primary" data-action="push" disabled={deviceBusy} onclick={onTurnOn}>
						{deviceBusy && !swapping ? '…' : 'Turn both on'}
					</button>
				</div>
				{#if nothingChanged}
					<p class="muted-text small" role="status">Nothing changed. You can try again.</p>
				{/if}
			{/if}
		{/if}
		<!-- Outside the blocks above, so that turning on leaves it in place, its steps open. -->
		{#if follows}{@render installRow()}{/if}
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
		<!-- The schedule in a sentence: handler/reminder_ladder.go (owner, 2026-12-12). "Usually", since a
		     mention can bring the first one sooner (handler/push_notifications.go). -->
		<p class="notify-hint">
			When a table is waiting on you. Usually after an hour, then less often over a week, never between 11pm and 8am.
		</p>
	</div>
	<div class="notify-row">
		<span class="notify-words">
			<AtGlyph size={16} />
			<span>{pushState === null ? 'Pings' : `Pings: ${on ? 'On' : 'Off'}`}</span>
		</span>
		<p class="notify-hint">When someone @mentions you in chat.</p>
	</div>
	{@render test?.()}
</div>

{#if on}
	{@render error()}
	<button type="button" class="action-btn quiet" data-action="push" disabled={deviceBusy} onclick={onTurnOff}>
		{deviceBusy && !swapping ? '…' : 'Turn off both on this device'}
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
