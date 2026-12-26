<!--
  NotificationsSection.svelte — the Profile's Notifications section: what you
  get (reminders, pings), and whether this device gets it (DECISIONS, "Quieter
  reminders").

  Reminders and pings are turned on and off together, for this device, by the
  one button at the foot. Between "on" and "off" sits the mute on every table,
  which holds back reminders only and is the account's, not the device's.

  Until this browser has been read, the section claims nothing: the rows keep
  their places with no state, bell or button.

  A device that is off offers no Mute, even when another device is on: the line
  above "Your tables" (EveryMutedLine) is where a running mute is ended from
  such a device.

  It reads nothing and sends nothing itself. The page does both, and draws each
  failed action's message here through `muteError` and `deviceError`.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import PushBlockedHelp from '#lib/components/shared/PushBlockedHelp.svelte';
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
		deviceError,
		muteError,
		onMute,
		onTurnOn,
		onTurnOff,
	}: Props = $props();

	// What stands in for the button at the foot when this browser can't be turned on at all. A
	// browser with no push at all, or an iPhone without the app on its home screen, says that
	// whatever the server is set up to do.
	const cannot = $derived.by(() => {
		if (pushState === null) return null;
		if (pushState === 'unsupported' || pushState === 'ios-needs-install') return pushState;
		if (!serverCanPush) return 'unconfigured';
		return pushState === 'denied' ? 'denied' : null;
	});
	const on = $derived(cannot === null && pushState === 'on' && accountOn);
	const reminders = $derived(!on ? 'Off' : mutedUntil ? `Muted until ${untilDate(mutedUntil)}` : 'On');
</script>

<div class="notify-rows">
	<div class="notify-row">
		{#if muteError}<div data-error="mute-every"><ErrorText message={muteError} /></div>{/if}
		<div class="notify-head" data-action="mute-every">
			<span class="notify-words">
				{#if pushState === null}
					<span class="notify-bell-space"></span>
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
		<span>{pushState === null ? 'Pings' : `Pings: ${on ? 'On' : 'Off'}`}</span>
		<p class="notify-hint">When someone @mentions you in chat.</p>
	</div>
</div>

{#if deviceError}<div data-error="push"><ErrorText message={deviceError} /></div>{/if}
{#if pushState === null}
	<!-- The button's place. -->
	<div class="notify-foot-space"></div>
{:else if cannot === 'unconfigured'}
	<p class="muted-text small">Push isn't configured on this server yet.</p>
{:else if cannot === 'unsupported'}
	<p class="muted-text small">Push notifications aren't supported in this browser.</p>
{:else if cannot === 'ios-needs-install'}
	<p class="muted-text small">
		Add Uneasy to your Home Screen (Share → Add to Home Screen) to enable push on iPhone/iPad.
	</p>
{:else if cannot === 'denied'}
	<div class="notify-blocked">
		<PushBlockedHelp
			lead="Blocked by your browser. We can't ask again from here — this switch only exists in your browser's own settings:"
		/>
	</div>
{:else if on}
	<button type="button" class="action-btn quiet" data-action="push" disabled={deviceBusy} onclick={onTurnOff}>
		{deviceBusy ? '…' : 'Turn off both on this device'}
	</button>
{:else}
	<button type="button" class="action-btn primary" data-action="push" disabled={deviceBusy} onclick={onTurnOn}>
		{deviceBusy ? '…' : 'Turn both on for this device'}
	</button>
{/if}

<style>
	/* The struck bell is cut in the colour it sits on: this section is on the page. */
	.notify-rows {
		--bell-strike-bg: var(--color-bg);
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
	/* Words on the left, Mute or Change at the right end; the button's height is the row's. */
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
	.notify-bell-space {
		width: 16px;
	}
	.notify-foot-space {
		min-height: var(--size-tap);
	}
	.notify-hint {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.notify-blocked {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
	}
</style>
