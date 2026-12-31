<!--
  NotificationsOffLine.svelte — "Notifications are off ›", above "Your tables" while no device of
  the account can be reached (DECISIONS "Notification help", `NH2-30`; lib/notifications/pushDevices.ts
  `reachable`). A tap row that goes to the Notifications section, with no button: half the cases
  have no one-tap fix.

  `held` keeps the row's place, blank, on a revisit while the account is read again, so the tables
  don't move under a finger.
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import BellGlyph from '#lib/components/BellGlyph.svelte';
	import RowMark from '#lib/components/shared/RowMark.svelte';

	interface Props {
		held?: boolean;
		onOpen: () => void;
	}

	const { held = false, onOpen }: Props = $props();
</script>

<button type="button" class={['tap-row off-line', { held }]} onclick={onOpen}>
	<BellGlyph size={16} struck />
	<span class="off-words">Notifications are off</span>
	<RowMark kind="arrow" />
</button>

<style>
	.off-line {
		/* The tables' own list draws no line above its first row. */
		border-top: 1px solid var(--color-border);
		color: var(--color-warning);
		/* The struck bell is cut in the colour it sits on: the page. */
		--bell-strike-bg: var(--color-bg);
	}
	/* A hovered tap row lifts to the raised surface (tapRow.css). */
	@media (hover: hover) {
		.off-line:hover {
			--bell-strike-bg: var(--color-surface);
		}
	}
	.held {
		visibility: hidden;
	}
	.off-words {
		flex: 1;
		min-width: 0;
	}
</style>
