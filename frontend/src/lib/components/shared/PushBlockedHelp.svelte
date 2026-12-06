<!-- PushBlockedHelp.svelte
  What to do when the browser has notifications blocked for this origin.

  This is the one push state no code of ours can clear: there is no API to
  reset a permission and no way to prompt a second time (Chrome resolves the
  request 'denied' on the spot and shows its own blocked bubble). The switch
  is in browser settings, in a different place per browser — deriveBlockedHelp
  picks the branch, this renders it. Shown by the Profile push row and by the
  lobby soft-ask once an attempt has actually been refused.

  Drawn as a warning notice (its `lead`, the mark and orange text) with the
  steps under it as a plain ordered list. Ruled 2026-11-30 (R14-34-push-notice),
  like the retinue's "No device set up for reminders": a notice is a mark and
  coloured text, and a list of steps is a plain list. Each caller passes its own
  lead-in, so its wording stays where it was.
-->
<script lang="ts">
	import { deriveBlockedHelp, isIOSDevice } from '#lib/push.js';
	import Notice from './Notice.svelte';

	interface Props {
		/** The first line, said as a warning. Each caller words it for its own screen. */
		lead: string;
	}

	const { lead }: Props = $props();

	const help = deriveBlockedHelp({
		ua: typeof navigator === 'undefined' ? '' : navigator.userAgent,
		isIOS: isIOSDevice(),
	});
</script>

<div class="push-blocked">
	<Notice tone="warning">{lead}</Notice>
	<ol>
		{#each help.steps as step, i (i)}
			<li>{step}</li>
		{/each}
	</ol>
	{#if help.note}
		<p class="note">{help.note}</p>
	{/if}
</div>

<style>
	.push-blocked {
		margin: var(--space-1) 0;
	}
	/* Kept as block flow rather than a flex column: a flex item's marker box is
	   inconsistent across engines, and the step numbers are the point here. */
	ol {
		margin: var(--space-2) 0 0;
		padding-left: var(--space-4);
		list-style: decimal;
		color: var(--color-text);
		font-size: var(--text-small);
		line-height: 1.4;
	}
	li + li {
		margin-top: var(--space-1);
	}
	.note {
		margin: var(--space-2) 0 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.4;
	}
</style>
