<!-- shared/Buffet.svelte
  Read-only "what can happen?" reference, shared across plans. It is the app's
  explainer row (shared/HelpDisclosure: the deep-gold "?", the title, a chevron
  and one closing line that moves under the open reference), collapsed by
  default and fully interactive for everyone — switching tabs commits nothing.
  The tabs and the open tab's list are BuffetTabs; this is the row around them.
  The actual choice is made via each plan's own picker; this is purely
  informational so players can weigh the consequences before they roll.

  Data-driven: pass `tabs`, each with an optional `always` line (an effect that
  applies on top of any chosen option), an optional `intro` line above the list,
  and an `opts` list of { label, desc }. A tab with only `always` (no opts)
  renders just that line (e.g. the festivity opt-out tab).
-->
<script lang="ts">
	import type { Player, Asset } from '#lib/api/index.js';
	import HelpDisclosure from '#lib/components/shared/HelpDisclosure.svelte';
	import BuffetTabs, { type BuffetTab as Tab, type BuffetOpt as Opt } from './BuffetTabs.svelte';

	// The plans import these types from here; they are BuffetTabs' own.
	export type BuffetOpt = Opt;
	export type BuffetTab = Tab;

	let {
		tabs,
		heading = 'What can happen?',
		defaultTab = '',
		open = false,
		slots,
	}: {
		tabs: BuffetTab[];
		heading?: string;
		defaultTab?: string;
		open?: boolean;
		/** See BuffetTabs: who fills each `{name}` slot in the tabs' text. */
		slots?: { players: Player[]; assets?: Pick<Asset, 'id' | 'name'>[]; ids?: Record<string, number | null> };
	} = $props();

	// One per mounted Buffet: a table can show two (Exchange Courtiers), and the
	// body's id is what the row's aria-controls points at.
	const uid = $props.id();
</script>

<div class="choices-section buffet">
	<HelpDisclosure title={heading} id={`buffet-${uid}`} defaultOpen={open}>
		<BuffetTabs {tabs} {defaultTab} {slots} />
	</HelpDisclosure>
</div>

<style>
	.buffet {
		gap: 0;
	}
</style>
