<!-- StepList.svelte
  Steps as a numbered list, one tap a line: the number, the button's own icon, then its name in deep
  gold (owner, 2026-12-26, DECISIONS "Notification help"). A line with no icon keeps the icon column
  empty. The icons are decoration, so a line that is only an icon and a place says the button's name
  in hidden words. It stays a real ordered list, numbered by the browser.

  `bulleted` is for lines in no order: the places to check when a test didn't show
  (lib/notifications/push.ts `checkList`). A step's `under` line says what to find there, in secondary text.
-->
<script lang="ts">
	import { stepWords, type Step } from '#lib/notifications/push.js';
	import StepGlyph from './StepGlyph.svelte';

	const { steps, bulleted = false }: { steps: Step[]; bulleted?: boolean } = $props();
</script>

<svelte:element this={bulleted ? 'ul' : 'ol'}>
	{#each steps as step, i (i)}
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
			{#if step.under}<span class="under">{step.under}</span>{/if}
		</li>
	{/each}
</svelte:element>

<style>
	/* Kept as a plain list, its marker the number: a flex or grid item has no marker, and drawing
	   numbers ourselves would take the list from VoiceOver. */
	ol,
	ul {
		margin: 0;
		padding-left: var(--space-5);
		list-style: decimal;
		--icon-column: 24px;
	}
	ul {
		list-style: disc;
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
		width: var(--icon-column);
		color: var(--color-text-gold);
	}
	.words {
		flex: 1;
		min-width: 0;
	}
	/* Under the words, past the icon's column. */
	.under {
		display: block;
		padding-left: calc(var(--icon-column) + var(--space-2));
		color: var(--color-text-secondary);
		font-size: var(--text-small);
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
</style>
