<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { getMe, type Account } from '#lib/api/index.js';
	import { connectionStatus } from '#lib/sync/connectionStatus.svelte.js';
	import ConnectionNotice from '#lib/components/table/ConnectionNotice.svelte';
	import HelpButton from '#lib/components/HelpButton.svelte';
	import UpdateBanner from '#lib/components/UpdateBanner.svelte';
	import { registerServiceWorker } from '#lib/notifications/push.js';
	// Loaded here so that it is listening for Chrome's install offer before any screen is drawn.
	import '#lib/notifications/install.js';
	import '../app.css';

	let { children }: { children: Snippet } = $props();

	let me = $state<Account | null>(null);
	let loaded = $state(false);

	const HIDDEN_PATHS = ['/login', '/signup', '/'];
	let showHeader = $derived(
		loaded && me !== null && !HIDDEN_PATHS.includes(page.url.pathname) && !page.url.pathname.startsWith('/table/'),
	);
	// The shared top bar currently renders only on /profile (the one logged-in
	// route that isn't an auth page or a full-bleed table). It shows the page
	// title on the left; extend this map as more top-level pages appear.
	const PAGE_TITLES: Record<string, string> = { '/profile': 'Profile' };
	const pageTitle = $derived(PAGE_TITLES[page.url.pathname] ?? '');
	const isTableRoute = $derived(page.url.pathname.startsWith('/table/'));
	// Routes whose own content column supplies the horizontal gutter, so main
	// must not add one on top (see main.flush). Only pages that participate in
	// the layout width system belong here — the auth pages are plain centered
	// cards with no cap to hit, and keep main's default gutter.
	const FLUSH_PATHS = ['/profile'];
	const isFlushRoute = $derived(FLUSH_PATHS.includes(page.url.pathname));

	onMount(async () => {
		try {
			me = await getMe();
		} catch {
			/* ignore */
		}
		loaded = true;
		// Register eagerly (not gated on notification opt-in) so the service
		// worker is already active by the time a player taps "enable" in
		// Profile or the lobby soft-ask — registration itself never prompts.
		void registerServiceWorker(); // it returns null on failure
	});
</script>

<svelte:head>
	<title>Uneasy Lies the Head</title>
</svelte:head>

<!-- The two strips about the app, not the game, on the raised grey at the very
     top: the connection warning first, the update banner under it. The table
     page owns the connection and publishes into connectionStatus; only a table
     page has a socket, so only there is the warning ever raised. -->
{#if connectionStatus.down && connectionStatus.retry}
	<ConnectionNotice onTry={connectionStatus.retry} />
{/if}
<UpdateBanner />

{#if showHeader && me}
	<header class="site-header">
		<!-- Not drawn empty: once the bar wraps, it would be a blank line above the links. -->
		{#if pageTitle}
			<h1 class="page-title">{pageTitle}</h1>
		{/if}
		<div class="header-actions">
			<a
				class="top-link"
				href="https://adambell.itch.io/uneasy-lies-the-head-2e"
				target="_blank"
				rel="noopener noreferrer"
				aria-label="Buy the book on itch.io (opens in a new tab)"
			>
				The Book
				<svg
					class="external-icon"
					viewBox="0 0 24 24"
					width="14"
					height="14"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M7 17L17 7" /><path d="M8 7h9v9" />
				</svg>
			</a>
			<a
				class="top-link"
				href="https://github.com/sam-fletcher/uneasy/"
				target="_blank"
				rel="noopener noreferrer"
				aria-label="View source on GitHub (opens in a new tab)"
			>
				GitHub
				<svg
					class="external-icon"
					viewBox="0 0 24 24"
					width="14"
					height="14"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="M7 17L17 7" /><path d="M8 7h9v9" />
				</svg>
			</a>
			<HelpButton />
		</div>
	</header>
{/if}

<main class={{ 'full-bleed': isTableRoute, flush: isFlushRoute }}>
	<!-- Keyed on the route's id so that going from /table/A to /table/B tears
	     the page down and builds it again. SvelteKit would otherwise reuse the
	     component for a change of parameter alone, and the page opens its
	     connection once, in onMount, for the id it first saw: B's URL would
	     show A's board, A's socket and A's connection warning. Only the table
	     route has a parameter; every other route's key never changes. -->
	{#key page.params.id}
		{@render children()}
	{/key}
</main>

<style>
	:global(*, *::before, *::after) {
		box-sizing: border-box;
		margin: 0;
		padding: 0;
	}

	:global(body) {
		font-family: var(--font-serif);
		/* Never algorithmically fake a weight we don't have a real cut for —
		   missing weights fall back to the nearest real face cleanly. */
		font-synthesis: none;
		background: var(--color-bg);
		color: var(--color-text);
		min-height: 100dvh;
	}

	/* Table route only: make the body a viewport-height flex column so the
	   two strips about the app (the connection warning and the update banner,
	   auto height) and the game shell (fills the rest) split the viewport
	   exactly. Without this the shell's own 100dvh would sit
	   *below* the banner and push the bottom-pinned chat strip off-screen.
	   Doing it in CSS rather than by measuring the bar in JS keeps the two in
	   sync through every reflow — the copy re-wraps at different widths, and a
	   measured value is always a frame behind. Other routes scroll normally
	   and just take the strips as ordinary blocks above them. */
	:global(body:has(main.full-bleed)) {
		display: flex;
		flex-direction: column;
		height: 100dvh;
	}

	/* The whole UI is Spectral (set on body above); the hero title opts into
	   --font-display.

	   Weight 400 is a deliberate reset, not a default. Left alone, every
	   heading in the app takes the UA's `bold` and lands on Spectral's real
	   600 cut — which is the one weight docs/STYLE_GUIDE.md reserves for
	   standalone numeric counters. The bold-usage audit (2026-07-13) swept
	   inline text and never reached heading defaults, so ~50 headings sat
	   bold on a rule that says they shouldn't be. Headings already carry
	   their hierarchy through size, gold, uppercase and letter-spacing;
	   weight was a fourth signal doing nothing the other three weren't.

	   h4–h6 are included even though they skip the font-family line above:
	   they inherit Spectral from body, but they inherit the UA's bold too.

	   A heading that genuinely needs weight should say so locally and say
	   why — this is the floor, not a ban. */
	:global(h1, h2, h3) {
		font-family: var(--font-serif);
	}
	:global(h1, h2, h3, h4, h5, h6) {
		font-weight: 400;
	}

	:global(button) {
		cursor: pointer;
		font-size: var(--text-body);
		padding: var(--space-2) var(--space-4);
		border-radius: var(--radius-control);
		border: none;
		font-family: inherit;
	}

	/* The text-field look, for the text-like types only. Written for every <input>,
	   it also reached checkboxes and radios: width: 100% stretched a checkbox across
	   its whole row, so the box sat in the middle and its words were pushed off the
	   phone (the surrender checkbox on Make War's cost of battle). A checkbox or
	   radio is left alone. The app has no plain ones now: <Checkbox> hides its input
	   under the drawn box, and the chat's switch draws its own. */
	:global(input:not([type='checkbox']):not([type='radio'])) {
		font-size: var(--text-body);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-control);
		border: 1px solid var(--color-border-control);
		background: var(--color-surface-2);
		color: inherit;
		font-family: inherit;
		width: 100%;
	}
	/* Focus is bright gold, the colour of "you" (docs/style/components/recipes.md "Focus"). */
	:global(input:focus) {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	/* The same height as the table page's title bar, so the two bars line up.
	   A thin rule divides it from the page; it takes no fill. At large text sizes
	   it wraps, and grows, so that nothing is pushed off the side. The rem flex
	   bases below follow the reader's text size, so no breakpoint is needed. */
	.site-header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		min-height: var(--layout-title-bar);
		padding: 0 var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}
	/* A running head, deliberately NOT a badge. It used to borrow a badge's
	   chip shape (warm fill + radius), and a playtester tried to tap it: a
	   filled rounded rect sitting in a row of controls is button anatomy — it
	   read as a button (then a raised fill with gold words; the secondary is
	   now a gold outline, which is a box with gold words all the same). The
	   title is the one *inert* item in the bar, so it stays pure
	   type — gold for the brand, but no container to press. The wide tracking carries the label register the
	   chip used to supply. */
	.page-title {
		margin: 0;
		/* Room above and below on a line of its own. Beside the links at ordinary
		   size it is shorter than they are, so it moves nothing. From half as large
		   again it is the taller of the two, and larger still, on a screen wide
		   enough for them to share a line, the bar grows to fit it. */
		padding-block: var(--space-2);
		font-size: var(--text-label);
		color: var(--color-accent);
		text-transform: uppercase;
		letter-spacing: 0.1em;
	}
	/* 13rem is less than a 320px screen leaves beside the title at ordinary text
	   size, so the links stay on its line there, and take their own when the text
	   is large. */
	.header-actions {
		flex: 1 1 13rem;
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		align-items: center;
		gap: var(--space-1);
	}
	/* Each link asks for less than its words, so that at ordinary size they share
	   a narrow line, squeezing, and only move down when they can't. */
	.top-link {
		flex: 1 1 5rem;
		max-width: max-content;
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: var(--size-tap);
		padding: 0 var(--space-2);
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		text-decoration: none;
		border-radius: var(--radius-control);
	}
	.top-link:hover {
		color: var(--color-accent);
	}
	.top-link:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	.external-icon {
		flex-shrink: 0;
	}

	main {
		max-width: 1500px;
		margin: 0 auto;
		padding: var(--space-4);
	}
	/* Pages whose own column supplies the gutter (FLUSH_PATHS above). Same
	   principle as .full-bleed: a column in the width system has to derive
	   from the raw viewport, or its cap is never the width it claims. With
	   main's gutter outside the capped box, /profile measured 408 at a 440
	   viewport while every other content column measured 440 — and its 888
	   two-up cap needed a 920 viewport to bind. The page keeps the vertical
	   padding and pads itself horizontally instead. */
	main.flush {
		padding-inline: 0;
	}
	/* Table route: immersive game UI fills the viewport edge-to-edge.
	   Horizontal padding here must stay ZERO — the layout width system
	   (docs/style/layout-widths.md "Layout widths") derives every column from the
	   raw viewport, so any gutter on this box is subtracted from the phase
	   column: a 0.2rem one used to leave the record-phase content 293.6px
	   on a 360 phone instead of the 300px floor components rely on, and put
	   both dock thresholds (790, 1070) ~4px short of the track widths they
	   were sized for.
	   overflow-x: clip guards against the table page's edge-to-edge strips
	   (see .top-strip in table/[id]/+page.svelte) landing a fraction of a
	   pixel past this box at fractional viewport widths — without it,
	   document.documentElement.scrollWidth can exceed clientWidth by ~1px,
	   letting the whole page rubber-band sideways on touch scroll. */
	main.full-bleed {
		max-width: 100%;
		padding: 0;
		overflow-x: clip;
		/* Undo the base rule's `margin: 0 auto`. That centres a block-level
		   main under the 1500px cap, but on the table route body is a flex
		   column (see body:has above) — and auto margins on the cross axis
		   suppress a flex item's default `stretch`, leaving main at its
		   shrink-to-fit width and centred with dead space either side. On a
		   412px phone the lobby rendered ~302px wide because of this. */
		margin-inline: 0;
		/* Claim the flex column's leftover height (see body:has above) and let
		   it shrink below content — the game shell scrolls internally. */
		flex: 1 1 auto;
		min-height: 0;
	}
</style>
