<!-- InstallRow.svelte
  "Play on the app", with "Install": under "Turn on" on the Profile and in the lobby's row, and first
  on a blocked screen (DECISIONS "Notification help", board NH3). Where it stands and what a tap does
  are lib/notifications/install.ts's; this draws it.

  A button that can't be pressed keeps the focus (aria-disabled), so a keyboard player stays on it
  while the browser's prompt is open. lib/notifications/installFocus.svelte.ts finds them a place when the row goes.
-->
<script lang="ts">
	import './actionButton.css';
	import { MENU_INSTALL_STEPS } from '#lib/notifications/push.js';
	import type { InstallRowState } from '#lib/notifications/install.js';
	import StepList from './StepList.svelte';

	interface Props {
		row: InstallRowState;
		/** A tap on "Install". Resolves true where the browser menu's steps should open. */
		onInstall: () => Promise<boolean>;
	}

	const { row, onInstall }: Props = $props();

	// The menu's steps, open under the row. They stay if an offer arrives, and a second tap shuts them.
	let steps = $state(false);

	async function press() {
		if (row.disabled) return;
		if (steps) {
			steps = false;
			return;
		}
		if (await onInstall()) steps = true;
	}

	// The second lines are the owner's (2026-12-26). The first stands wherever the row does: it is there
	// to encourage installing, not to state a fact about one browser or version.
	const why = $derived(
		row.place === 'blocked' ? 'Turn on notifications there instead.' : 'Better notification controls',
	);
</script>

{#if row.place === 'installed'}
	<!-- Said "once": `appinstalled` comes some seconds before the app is on the phone. -->
	<p class="installed">Once it's installed, open the app and turn on notifications there.</p>
{:else if row.place !== null}
	<div class="install">
		<div class="head">
			<span class="words">
				<span>Play on the app</span>
				<span class="why">{why}</span>
			</span>
			<button
				type="button"
				class="action-btn not-a-move"
				class:primary={row.place === 'blocked'}
				class:secondary={row.place !== 'blocked'}
				data-action="install"
				aria-disabled={row.disabled}
				aria-expanded={steps ? true : undefined}
				onclick={press}
			>
				Install
			</button>
		</div>
		{#if steps}
			<p>In Chrome's menu:</p>
			<StepList steps={MENU_INSTALL_STEPS} />
		{/if}
	</div>
{/if}

<style>
	p {
		margin: 0;
	}
	.install {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		line-height: 1.4;
	}
	/* Words on the left, the button at the right. */
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: var(--size-tap);
	}
	.words {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}
	.why {
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.35;
	}
	.head .action-btn {
		flex: none;
		align-self: center;
	}
</style>
