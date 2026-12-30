<!--
  InControl.svelte — says that what it wraps is part of a control, so an asset's name in it
  stays plain (AssetName; DECISIONS "Asset peeks": a press there is the control's). For a
  control that is only sometimes one, such as a finished step's line while it is cut; a
  control component of its own calls provideNameInControl itself.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { provideNameInControl } from '#lib/peek/assetPeek.svelte.js';

	const { active = true, children }: { active?: boolean; children: Snippet } = $props();

	provideNameInControl(() => active);
</script>

{@render children()}
