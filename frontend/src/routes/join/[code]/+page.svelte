<!-- The invite link a lobby shares: /join/<code>. It seats whoever opens it and
  opens the table.

  Signed out, it goes to Sign up with itself kept in ?next=, so the player comes
  back here, and is seated, after signing up or logging in. The destination
  lives in the address rather than in storage, so it survives switching between
  Log in and Sign up, a wrong password, a cancelled passkey and a reload.

  No confirm step (owner, 2026-12-04, private DECISIONS "Sharing"): the server
  takes joins only in the lobby (handler/tables.go JoinTable), so an old link
  can't seat anyone in a game under way, and a fresh table is cheap. Opening a
  link to a table you already sit at just opens it: the join is idempotent. -->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/statusText.css';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { getMe, joinTable } from '#lib/api/index.js';
	import { joinCodeFrom, joinPath, joinRefusal } from '#lib/joinLink.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';

	// A refusal says why (lib/joinLink.ts joinRefusal), and the page offers a way on.
	let failure = $state<{ message: string; retry: boolean } | null>(null);

	async function takeSeat() {
		failure = null;
		const code = joinCodeFrom(page.params.code ?? '');
		try {
			const me = await getMe();
			if (!me) {
				const params = new URLSearchParams({ mode: 'signup', next: joinPath(code) });
				void goto(resolve(`/?${params.toString()}`), { replace: true }); // navigation: nothing follows it
				return;
			}
			const { game } = await joinTable(code);
			// Replace, so Back from the table doesn't land on this page and join again.
			void goto(resolve('/table/[id]', { id: String(game.id) }), { replace: true }); // navigation: nothing follows it
		} catch (e) {
			failure = joinRefusal(e);
		}
	}

	onMount(takeSeat);
</script>

<div class="join-page">
	<p class="wordmark">Uneasy Lies <span class="the">the</span> Head</p>
	{#if failure}
		<ErrorText message={failure.message} />
		<div class="actions">
			{#if failure.retry}
				<button class="action-btn primary" onclick={takeSeat}>Try again</button>
			{/if}
			<a class="action-btn secondary" href={resolve('/profile')}>Your tables</a>
		</div>
	{:else}
		<p class="muted-text" role="status">Taking your seat…</p>
	{/if}
</div>

<style>
	.join-page {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-4);
		max-width: 440px;
		margin: 0 auto;
		padding: var(--space-5) var(--space-4);
		text-align: center;
	}
	/* Profile's wordmark, so the page is recognisably the same site. */
	.wordmark {
		font-family: var(--font-display);
		text-transform: uppercase;
		letter-spacing: 0.05em;
		font-size: var(--text-title);
		color: var(--color-accent);
	}
	.wordmark .the {
		font-size: var(--text-small);
		letter-spacing: 0.1em;
	}
	.actions {
		display: flex;
		gap: var(--space-2);
		flex-wrap: wrap;
		justify-content: center;
	}
	/* "Your tables" is a link (it goes to a page) drawn as a button; the shared
	   button style doesn't cover an <a>'s underline. */
	.actions a.action-btn {
		text-decoration: none;
	}
</style>
