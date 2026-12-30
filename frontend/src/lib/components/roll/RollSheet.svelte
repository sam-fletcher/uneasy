<!--
  RollSheet.svelte — the table page's one roll sheet, over Play (DECISIONS "The roll's sheet"). What
  it holds and when it shows is lib/roll/rollSheet; this draws it, and catches what goes wrong: a throw
  inside lets everything go, so a fault here can't keep a player from their table.

  Leaving by the button leaves a finger over Play, so for a moment after, taps go nowhere.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { onDestroy } from 'svelte';
	import { logBoundaryError } from '#lib/boundaryError.js';
	import { reportRenderCrash } from '#lib/renderCrash.js';
	import RollSheetCard from './RollSheetCard.svelte';

	type CardProps = ComponentProps<typeof RollSheetCard>;
	type Props = Omit<CardProps, 'held' | 'onLeave'> & {
		gameID: number | undefined;
		/** The player left by the button that names the next step. */
		onGo: () => void;
	};

	const { onGo, gameID, ...table }: Props = $props();

	const SHIELD_MS = 300;
	let shielded = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(timer));

	function leave(toStep: boolean) {
		shielded = true;
		timer = setTimeout(() => (shielded = false), SHIELD_MS);
		table.sheet.close();
		if (toStep) onGo();
	}
</script>

{#if table.sheet.state}
	{#key table.sheet.state.id}
		<svelte:boundary
			onerror={(error) => {
				logBoundaryError('roll sheet', error);
				reportRenderCrash('roll sheet', error, gameID);
				table.sheet.fail();
			}}
		>
			<RollSheetCard {...table} held={table.sheet.state} onLeave={leave} />
		</svelte:boundary>
	{/key}
{/if}

{#if shielded}
	<div class="tap-shield" aria-hidden="true"></div>
{/if}

<style>
	.tap-shield {
		position: fixed;
		inset: 0;
		z-index: 130;
	}
</style>
