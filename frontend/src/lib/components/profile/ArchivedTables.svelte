<!--
  ArchivedTables.svelte — the profile's Archived group: tables nobody has played
  in a long while, after the finished ones and shut until asked for, so they
  never lengthen the page (owner, 2026-12-12).

  It is the house disclosure row (tapRow.css) wearing the group headings' type,
  so it reads as one more group. Not ChecklistRow: its title is body text, which
  here would read as one more table. The rows each carry their own line, so the
  last one is already the closing line under what opened; .disclosure-body
  would draw a second.

  Open or shut is this component's own state: shut on every visit, and kept
  while the page refetches the list, since the page keeps one of these for as
  long as any table is archived.
-->
<script lang="ts">
	import '#lib/components/shared/tapRow.css';
	import './groupHeading.css';
	import RowMark from '#lib/components/shared/RowMark.svelte';
	import TableRow from './TableRow.svelte';
	import type { MyTable } from '#lib/api/index.js';

	interface Props {
		heading: string;
		tables: MyTable[];
		/** Where it starts. The page leaves it off; tests render it open. */
		defaultOpen?: boolean;
	}

	const { heading, tables, defaultOpen = false }: Props = $props();

	// The initial value only: a refetch must not move what the reader set.
	// svelte-ignore state_referenced_locally
	let open = $state(defaultOpen);

	const listID = $props.id();
</script>

<h3 class={['archived-heading disclosure', { 'has-body': open }]}>
	<button
		type="button"
		class="tap-row"
		aria-expanded={open}
		aria-controls={open ? listID : undefined}
		onclick={() => (open = !open)}
	>
		<!-- On the words, not the heading: a button resets letter case and spacing. -->
		<span class="archived-words table-group-type">{heading} · {tables.length}</span>
		<RowMark kind="caret" {open} />
	</button>
</h3>
{#if open}
	<ul class="archived-list" id={listID} aria-label={heading}>
		{#each tables as t (t.game_id)}
			<TableRow table={t} />
		{/each}
	</ul>
{/if}

<style>
	.archived-heading {
		margin-top: var(--space-2);
	}
	.archived-words {
		flex: 1;
	}
	.archived-list {
		list-style: none;
	}
</style>
