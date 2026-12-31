<!-- shared/NoRoll.svelte
  Where the difficulty piece would be, on a plan that never rolls: its DIFFICULTY label and
  "No roll" (owner, 2026-12-31). The label's column is the piece's own.
-->
<p class="no-roll">
	<span class="lab">Difficulty</span>
	<span>No roll</span>
</p>

<style>
	.no-roll {
		display: grid;
		grid-template-columns: 5.25rem 1fr;
		align-items: center;
		min-height: 34px;
		margin: 0;
	}
	.lab {
		font-size: var(--text-label);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-text-faint);
	}
	.no-roll > span:last-child {
		padding-left: var(--space-5);
	}
</style>
