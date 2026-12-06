<!-- Legacy route: the combined entry screen now lives at `/`. Redirect, keeping ?next=. -->
<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { page } from '$app/state';

	onMount(() => {
		const next = page.url.searchParams.get('next');
		void goto(resolve(next ? `/?next=${encodeURIComponent(next)}` : '/'), { replace: true }); // navigation: nothing follows it
	});
</script>
