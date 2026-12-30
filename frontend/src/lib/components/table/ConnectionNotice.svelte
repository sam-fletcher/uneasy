<!--
  ConnectionNotice.svelte — the strip that says the table has stopped updating.

  It shows while the live connection is down (the table page decides when: ws.ts
  waits out short blips first) and is one of the two strips about the app
  rather than the game, the other being the update banner. A dropped connection
  is not about any one pane or step, and the board looks perfectly fine while it
  is wrong, so it can't live inside a step. It sits at the very top of the
  screen, above everything, because under the player row it implied the chips
  below it were still live when nothing on the page updates once the socket is
  gone. +layout.svelte draws it there, above UpdateBanner, from
  #lib/sync/connectionStatus (the table page publishes the state; this component only
  draws it).

  Like the update banner it stands on the raised grey (`--color-surface`), the
  sheet's ground, with a 1px line under it; a notice inside the game takes no
  ground (docs/style/components/recipes.md "Notices"). Its words are a warning Notice (a mark
  and orange words) with the house secondary button beside it. Warning rather
  than danger because nothing is lost: the table is catching up the moment the
  connection returns. The words carry the meaning and the colour only repeats
  it. Notice's `live` makes a screen reader announce it as it appears.

  The button is "Try now": the retry loop is already running, and this just
  skips the wait. It is always live, with no "Trying…" state: the words already
  say "Reconnecting…", and each tap asks ws.ts's retryNow again, which will not
  open a second socket while an attempt is in flight.
-->
<script lang="ts">
	import Notice from '#lib/components/shared/Notice.svelte';
	import '#lib/components/shared/actionButton.css';

	interface Props {
		onTry: () => void;
	}

	const { onTry }: Props = $props();
</script>

<div class="connection-notice">
	<div class="words">
		<Notice tone="warning" live>Connection lost. This table isn't updating. Reconnecting…</Notice>
	</div>
	<button type="button" class="action-btn secondary" onclick={onTry}>Try now</button>
</div>

<style>
	/* The words and the button are one centred group, like the title and the
	   player chips above it. The words' column is `minmax(0, max-content)`: as
	   wide as the sentence when there is room (a desktop, where the button then
	   sits right beside it) and no wider than what the button leaves when there
	   isn't (a phone, where the sentence wraps to two lines and the group fills
	   the row). The button never shrinks, and never drops to a line of its own.
	   The gutter matches the update banner's, which this sits above. */
	.connection-notice {
		display: grid;
		grid-template-columns: minmax(0, max-content) auto;
		justify-content: center;
		align-items: center;
		gap: var(--space-2) var(--space-4);
		flex: none;
		padding: var(--space-2) var(--space-4);
		background: var(--color-surface);
		border-bottom: 1px solid var(--color-border);
	}
	.words {
		min-width: 0;
	}
</style>
