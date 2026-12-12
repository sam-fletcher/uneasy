<!-- For peek.test.ts only: an asset's name inside each kind of surface that decides whether
     it presses. A component can't be handed to svelte/server's render as a child. -->
<script lang="ts">
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import Chip from '#lib/components/shared/Chip.svelte';
	import InControl from '#lib/components/shared/InControl.svelte';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import FinishedStep from '#lib/components/plans/shared/FinishedStep.svelte';

	const {
		where,
		id = 1,
	}: { where: 'chip' | 'option' | 'in-control' | 'not-control' | 'finished' | 'finished-detail'; id?: number } =
		$props();
</script>

{#if where === 'chip'}
	<Chip><AssetName {id} /></Chip>
{:else if where === 'option'}
	<OptionCard title="Stake">
		{#snippet description()}<AssetName {id} />{/snippet}
	</OptionCard>
{:else if where === 'in-control'}
	<InControl><AssetName {id} /></InControl>
{:else if where === 'not-control'}
	<InControl active={false}><AssetName {id} /></InControl>
{:else if where === 'finished'}
	<FinishedStep>
		{#snippet mark()}{/snippet}
		<AssetName {id} />
	</FinishedStep>
{:else}
	<FinishedStep>
		{#snippet mark()}{/snippet}
		<AssetName {id} />
		{#snippet detail()}more{/snippet}
	</FinishedStep>
{/if}
