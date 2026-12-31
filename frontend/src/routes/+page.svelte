<!-- Combined entry screen: title + log in / sign up in one mobile-first page. -->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/chip.css';
	import '#lib/components/shared/statusText.css';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount, tick } from 'svelte';
	import { page } from '$app/state';
	import { getMe, login, createAccount } from '#lib/api/index.js';
	import HelpButton from '#lib/components/HelpButton.svelte';
	import CharCounter from '#lib/components/CharCounter.svelte';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import ErrorText from '#lib/components/shared/ErrorText.svelte';
	import HomePitch from '#lib/components/home/HomePitch.svelte';
	import { scrollBehavior } from '#lib/reducedMotion.js';
	import { safeNext } from '#lib/safeNext.js';
	import { isJoinPath } from '#lib/joinLink.js';
	import { Attempt } from '#lib/sync/attempt.svelte.js';
	import { wasSignedIn } from '#lib/boot/signedInMark.js';
	import {
		passkeysSupported,
		devicePasskeyAvailable,
		signUpWithPasskey,
		logInWithPasskey,
		passkeyErrorMessage,
		cancelledByPlayer,
	} from '#lib/passkey.js';

	type Mode = 'login' | 'signup';

	let mode = $state<Mode>(page.url.searchParams.get('mode') === 'signup' ? 'signup' : 'login');
	let formReady = $state(false);

	let username = $state('');
	let password = $state('');
	let email = $state('');
	let error = $state('');
	// Which button the error belongs to, so it renders beside the control that
	// failed: on Log in the passkey button and the password form are apart.
	let errorFrom = $state<'passkey' | 'password'>('password');
	let loading = $state(false);
	// Which button is working, so only that one says "Logging in…".
	let busyWith = $state<'passkey' | 'password'>('password');

	// Passkeys first where they work (DECISIONS "Both entry tabs are
	// passkey-first"). Log in offers one whenever the browser speaks WebAuthn,
	// since a phone's passkey can sign in a laptop; Sign up leads with one only
	// when this device can keep it (lib/passkey.ts devicePasskeyAvailable).
	let passkeyLogin = $state(false);
	let passkeySignup = $state(false);
	// "Use a password instead": Sign up's way back to the password form.
	let signupWithPassword = $state(false);
	const passkeyFirstSignup = $derived(mode === 'signup' && passkeySignup && !signupWithPassword);

	// Where to go once signed in. Every redirect there replaces this screen in
	// history: Back from the destination shouldn't land on a sign-in form that
	// would only bounce the player forward again (with a join link, through the
	// join page and back to the table).
	const dest = () => safeNext(page.url.searchParams.get('next'));
	// Arrived from a table's invite link (routes/join/[code]): say why we're
	// asking for an account, since the friend came for a game, not a form.
	const invited = isJoinPath(page.url.searchParams.get('next'));

	// A player who was signed in here is most likely being sent on, so the page stays behind
	// the loading title until the check says. It draws after all if the check finds nobody,
	// fails or has not answered in HELD_MS.
	let held = $state(wasSignedIn());
	const HELD_MS = 10_000;
	onMount(() => {
		const timer = setTimeout(() => (held = false), HELD_MS);
		return () => clearTimeout(timer);
	});

	// The session check: whether to send the player on or show the form. If it
	// fails, the page says so where the form would be rather than showing it,
	// since a signed-in player would think they had been signed out.
	const session = new Attempt(
		async () => {
			// Detected alongside the session check, so the form appears once, in its
			// final shape, rather than gaining a button a moment later.
			try {
				const [me, deviceKeeps] = await Promise.all([getMe(), devicePasskeyAvailable()]);
				if (me) {
					// Awaited, so the page stays held until it is left.
					// eslint-disable-next-line svelte/no-navigation-without-resolve -- dest() is the ?next= path, already checked by safeNext to be a page of this site; it is a runtime value, not a route id
					await goto(dest(), { replace: true });
				} else {
					passkeyLogin = passkeysSupported();
					passkeySignup = deviceKeeps;
					formReady = true;
				}
			} finally {
				held = false;
			}
		},
		'Could not check whether you are logged in.',
		'load',
	);
	onMount(() => void session.run());

	function setMode(next: Mode) {
		if (mode === next || loading) return;
		mode = next;
		error = '';
	}

	// The pitch's "Sign up free": back up to the form, on Sign up. Focus goes to
	// the Sign up tab rather than the name field, so a phone's keyboard
	// doesn't open over the form before the player has seen it.
	// `entry` is the form, or the notice standing in for it.
	let entry = $state<HTMLElement>();
	let signupTab = $state<HTMLButtonElement>();
	async function startSignUp() {
		setMode('signup');
		if (formReady) return showEntry();
		// With no form yet (the session check failed) this tap tries the check
		// again: up to the notice while it does, and on to the form if it gets through.
		const retried = session.run();
		await showEntry();
		await retried;
		if (formReady) await showEntry();
	}

	async function showEntry() {
		// Sign up's form is shorter than Log in's: wait for it to draw, so the
		// scroll centres the form the player will see.
		await tick();
		entry?.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
		signupTab?.focus({ preventScroll: true });
	}

	function setSignupWithPassword(on: boolean) {
		signupWithPassword = on;
		error = '';
	}

	// The passkey prompt being waited on, so Cancel can stop the wait. A
	// password manager can take the prompt over and never answer (lib/passkey.ts
	// waitForBrowser), and the whole form is disabled meanwhile, so the page
	// offers its own way out rather than relying on the prompt's.
	let passkeyWait: AbortController | null = null;

	function cancelPasskey() {
		passkeyWait?.abort();
	}

	/** Runs one passkey ceremony with the form busy. A wait the player
	 *  cancelled ends quietly (lib/passkey.ts cancelledByPlayer). */
	async function withPasskey(action: 'signup' | 'login', ceremony: (cancel: AbortSignal) => Promise<unknown>) {
		loading = true;
		busyWith = 'passkey';
		error = '';
		const wait = new AbortController();
		passkeyWait = wait;
		try {
			await ceremony(wait.signal);
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- dest() is the ?next= path, already checked by safeNext to be a page of this site; it is a runtime value, not a route id
			void goto(dest(), { replace: true }); // navigation: nothing follows it
		} catch (e) {
			if (!cancelledByPlayer(e, wait.signal)) {
				errorFrom = 'passkey';
				error = passkeyErrorMessage(e, action);
			}
		} finally {
			passkeyWait = null;
			loading = false;
		}
	}

	async function passkeySignUp() {
		if (!username.trim()) {
			errorFrom = 'passkey';
			error = 'Choose a player name first.';
			return;
		}
		await withPasskey('signup', (cancel) => signUpWithPasskey(username.trim(), cancel));
	}

	async function passkeyLogIn() {
		await withPasskey('login', (cancel) => logInWithPasskey(cancel));
	}

	async function submit() {
		// Enter in the name field on a passkey-first Sign up makes the passkey.
		if (passkeyFirstSignup) {
			await passkeySignUp();
			return;
		}
		errorFrom = 'password';
		if (!username.trim() || !password) {
			error = 'Player name and password are required.';
			return;
		}
		loading = true;
		busyWith = 'password';
		error = '';
		try {
			if (mode === 'login') {
				await login(username.trim(), password);
			} else {
				await createAccount({
					username: username.trim(),
					password,
					email: email.trim() || null,
				});
			}
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- dest() is the ?next= path, already checked by safeNext to be a page of this site; it is a runtime value, not a route id
			void goto(dest(), { replace: true }); // navigation: nothing follows it
		} catch (e) {
			error = e instanceof Error ? e.message : `${mode === 'login' ? 'Login' : 'Sign up'} failed.`;
		} finally {
			loading = false;
		}
	}
</script>

<!-- Beside a busy passkey button: the way out of a prompt that never answers.
     A secondary, as the style guide has Cancel; beside rather than under, so
     the form below doesn't jump while the page waits. -->
{#snippet cancelWait()}
	{#if loading && busyWith === 'passkey'}
		<button class="action-btn secondary" type="button" onclick={cancelPasskey}>Cancel</button>
	{/if}
{/snippet}

{#if held}
	<p class="muted-text" data-page-loading>Loading…</p>
{/if}

<div class={['screen', { held }]}>
	<div class="top-actions">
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

	<!-- The title and the form fill the first screen; the pitch starts below. -->
	<div class="first">
		<header class="hero">
			<p class="kicker">Adam Bell's</p>
			<h1>
				<span class="line">Uneasy</span>
				<span class="line">Lies <span class="the">the</span></span>
				<span class="line">Head</span>
			</h1>
			<!-- The link-preview card's and the share poster's line, so a friend who
		     followed a shared link lands on the words they were sent. -->
			<p class="subtitle">Royal court intrigue in your pocket</p>
		</header>

		{#if formReady}
			<form
				class="entry"
				bind:this={entry}
				onsubmit={(e) => {
					e.preventDefault();
					void submit(); /* catches its own errors */
				}}
			>
				{#if invited}
					<p class="invited">Sign up or log in to take your seat at the table.</p>
				{/if}
				<div class="toggle" role="tablist" aria-label="Log in or sign up">
					<button
						type="button"
						class={['chip', { selected: mode === 'login' }]}
						role="tab"
						aria-selected={mode === 'login'}
						onclick={() => setMode('login')}
						disabled={loading}
					>
						Log in
					</button>
					<button
						type="button"
						class={['chip', { selected: mode === 'signup' }]}
						bind:this={signupTab}
						role="tab"
						aria-selected={mode === 'signup'}
						onclick={() => setMode('signup')}
						disabled={loading}
					>
						Sign up
					</button>
				</div>

				{#if mode === 'login' && passkeyLogin}
					<!-- The one filled button on Log in. The password form below
				     still submits on Enter. -->
					<div class="passkey-actions">
						<button class="action-btn primary" type="button" onclick={passkeyLogIn} disabled={loading}>
							{loading && busyWith === 'passkey' ? 'Logging in…' : 'Log in with a passkey'}
						</button>
						{@render cancelWait()}
					</div>
					{#if error && errorFrom === 'passkey'}<ErrorText message={error} />{/if}
					<p class="or-rule"><span>or</span></p>
				{/if}

				<div class="field">
					<input
						id="u"
						autocomplete="username"
						placeholder=" "
						bind:value={username}
						maxlength={TEXT_LIMITS.USERNAME}
						disabled={loading}
					/>
					<label for="u">Player name</label>
					<!-- Sign-up only: on log in the name is already chosen, and a
				     counter on a remembered credential is just noise. -->
					{#if mode === 'signup'}
						<span class="field-counter"><CharCounter value={username} max={TEXT_LIMITS.USERNAME} /></span>
					{/if}
				</div>

				{#if !passkeyFirstSignup}
					<div class="field">
						<input
							id="c"
							type="password"
							autocomplete={mode === 'login' ? 'current-password' : 'new-password'}
							placeholder=" "
							bind:value={password}
							disabled={loading}
						/>
						<label for="c">Password</label>
					</div>
				{/if}

				<!-- {#if mode === 'signup'}
				<div class="field" transition:slide={{ duration: 180 }}>
					<input id="e" type="email" autocomplete="email" placeholder=" " bind:value={email} disabled={loading} />
					<label for="e">Email (optional: recovery & notifications)</label>
				</div>
			{/if} -->

				{#if passkeyFirstSignup}
					{#if error}<ErrorText message={error} />{/if}
					<div class="passkey-actions">
						<button class="action-btn primary" type="submit" disabled={loading}>
							{loading ? 'Creating…' : 'Sign up with a passkey'}
						</button>
						{@render cancelWait()}
					</div>
					<button class="switch-link" type="button" onclick={() => setSignupWithPassword(true)} disabled={loading}>
						Use a password instead
					</button>
				{:else}
					{#if error && errorFrom === 'password'}<ErrorText message={error} />{/if}
					<!-- Plain beside a passkey button on Log in, so a screen keeps one
				     filled button; filled everywhere else, as before. -->
					<button
						class={[
							'action-btn',
							{ primary: !(mode === 'login' && passkeyLogin), secondary: mode === 'login' && passkeyLogin },
						]}
						type="submit"
						disabled={loading}
					>
						{#if loading && busyWith === 'password'}
							{mode === 'login' ? 'Logging in…' : 'Creating…'}
						{:else}
							{mode === 'login' ? 'Log in' : 'Sign up'}
						{/if}
					</button>
					{#if mode === 'signup' && passkeySignup}
						<button class="switch-link" type="button" onclick={() => setSignupWithPassword(false)} disabled={loading}>
							Use a passkey instead
						</button>
					{/if}
				{/if}

				{#if mode === 'login'}
					<p class="reset-line">
						Can't log in? <a href={resolve('/locked-out')}>Request a reset</a>.
					</p>
				{/if}
			</form>
		{:else if session.error}
			<div class="entry" bind:this={entry}>
				<ErrorText message={session.error} />
				<button class="action-btn primary" type="button" onclick={() => void session.run()} disabled={session.busy}>
					{session.busy ? 'Trying…' : 'Try again'}
				</button>
			</div>
		{/if}
	</div>

	<!-- With the form, so a signed-in visitor being sent on never sees it flash;
	     and with a failed check, since it says nothing about the account. -->
	{#if formReady || session.error}
		<HomePitch onSignUp={startSignUp} />
	{/if}

	<p class="credits">
		Digital adaption by
		<a href="https://sam-fletcher.itch.io/" target="_blank" rel="noopener noreferrer">Sam Fletcher</a>
	</p>
</div>

<style>
	.screen {
		position: relative;
		/* Cancels the shared <main> wrapper's padding on every side. At the top,
		   so the first screen (.first) measures from the screen's own top edge.
		   At the sides, out to the screen's edges, with that gutter put back as
		   padding: the form keeps its width, while the pitch's notecards can use
		   the whole screen. They are drawn for a 375px phone and run off a
		   narrower one; clipping them here keeps the page from scrolling
		   sideways. */
		margin: calc(-1 * var(--space-4));
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: var(--space-6);
		padding: 0 calc(2 * var(--space-4)) var(--space-5);
		overflow-x: clip;
	}
	.screen.held {
		display: none;
	}

	/* The title and the form, centred in the first screen. It stops short of
	   the screen's foot, so on a tall phone the tops of the pitch's cards show
	   below the form and say there is more. The top padding keeps the title
	   clear of the links above it on a short phone. */
	.first {
		width: 100%;
		min-height: calc(100dvh - 7rem);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-5);
		padding-top: calc(var(--size-tap) + var(--space-3));
	}

	/* "The Book" and GitHub, with Help, top-right. The links keep the touch
	   floor, so each is a 44px target while the text stays unobtrusive. */
	.top-actions {
		position: absolute;
		top: max(var(--space-2), env(safe-area-inset-top));
		/* Where it sat before .screen reached the screen's edge. */
		right: calc(var(--space-4) + max(var(--space-2), env(safe-area-inset-right)));
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.top-link {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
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

	.hero {
		text-align: center;
	}
	.kicker {
		font-family: var(--font-display);
		text-transform: uppercase;
		letter-spacing: 0.28em;
		/* Trailing letter-spacing pushes the centred text right; this pulls it back. */
		margin-right: calc(-1 * var(--space-1));
		font-size: var(--text-small);
		color: var(--color-accent);
	}
	h1 {
		display: flex;
		flex-direction: column;
		align-items: center;
		margin-top: var(--space-1);
		font-family: var(--font-display);
		font-size: var(--text-display);
		line-height: 0.95;
		text-transform: uppercase;
		letter-spacing: 0.01em;
		color: var(--color-accent);
	}
	/* "the" is half the title's size, so it stays a small word in the line at
	   every width. */
	h1 .the {
		font-size: calc(var(--text-display) * 0.5);
		letter-spacing: 0.12em;
	}
	.subtitle {
		margin-top: var(--space-3);
		font-family: var(--font-serif);
		font-size: var(--text-body);
		color: var(--color-text-secondary);
	}

	/* The sign-in form sits on the page with no box: a section gets space, and
	   only the controls in it are boxed. */
	.entry {
		width: 100%;
		max-width: 380px;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	/* Above the tabs when the player came from an invite link: plain text, the
	   reason for the form rather than part of it. */
	.invited {
		text-align: center;
		font-size: var(--text-body);
		color: var(--color-text);
	}

	/* Log in and Sign up, as two chips: the one you're on wears the selected
	   border, the way any choice does. */
	.toggle {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: var(--space-2);
	}
	.toggle button:disabled {
		cursor: not-allowed;
	}

	/* Floating-label fields: the label sits inside the input, then shrinks to
	   the top edge on focus or when filled — saving idle vertical space without
	   ever hiding the field's name. */
	.field {
		position: relative;
	}
	.field input {
		min-height: var(--size-tap);
		padding: var(--space-5) var(--space-3) var(--space-1);
	}
	/* Pinned to the field's top-right, opposite the floating label, so the
	   counter appearing mid-typing never reflows the form. */
	.field-counter {
		position: absolute;
		top: var(--space-2);
		right: var(--space-3);
		pointer-events: none;
	}
	.field label {
		position: absolute;
		left: var(--space-3);
		top: 50%;
		transform: translateY(-50%);
		color: var(--color-text-faint);
		font-size: var(--text-body);
		pointer-events: none;
		transition:
			top 0.15s ease,
			font-size 0.15s ease,
			color 0.15s ease,
			transform 0.15s ease;
		max-width: calc(100% - var(--space-5));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.field input:focus + label,
	.field input:not(:placeholder-shown) + label {
		top: var(--space-2);
		transform: none;
		font-size: var(--text-label);
		color: var(--color-accent);
	}
	/* Reduced motion (docs/style/motion.md "Motion & the deck"): the label still
	   docks to the top of the field in the accent colour — that is what tells
	   you the field is live and what it wants — it simply appears there rather
	   than sliding and shrinking on the way. The colour is bundled in with the
	   travel here because it is one shorthand; the state it announces is
	   unaffected. */
	@media (prefers-reduced-motion: reduce) {
		.field label {
			transition: none;
		}
	}

	.entry > .action-btn {
		margin-top: var(--space-1);
		align-self: center;
	}
	/* A passkey button, and its Cancel while it waits, on one centred line. */
	.passkey-actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-2);
		margin-top: var(--space-1);
	}

	/* "or" between the passkey button and the password form: a hairline each
	   side of a small word. */
	.or-rule {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		color: var(--color-text-faint);
		font-size: var(--text-small);
	}
	.or-rule::before,
	.or-rule::after {
		content: '';
		flex: 1;
		border-top: 1px solid var(--color-border);
	}

	/* "Use a password instead" / "Use a passkey instead": the quiet way to the
	   other form, set as a link in the accent colour (like "Request a reset")
	   but a button, since it changes the form rather than the page. Still a
	   44px target. */
	.switch-link {
		align-self: center;
		min-height: var(--size-tap);
		padding: 0 var(--space-3);
		background: none;
		border: none;
		color: var(--color-accent);
		font-size: var(--text-small);
		text-decoration: underline;
		cursor: pointer;
		border-radius: var(--radius-control);
	}
	.switch-link:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}
	.switch-link:disabled {
		color: var(--color-text-faint);
		cursor: not-allowed;
	}

	.reset-line {
		text-align: center;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.reset-line a {
		color: var(--color-accent);
	}

	/* At the very end, after the pitch. */
	.credits {
		padding-bottom: env(safe-area-inset-bottom);
		font-size: var(--text-label);
		color: var(--color-text-secondary);
		text-align: center;
		white-space: nowrap;
	}
	.credits a {
		color: var(--color-accent);
		text-decoration: none;
	}
	.credits a:hover {
		color: var(--color-accent-hover);
	}
	.credits a:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
		border-radius: var(--radius-control);
	}
</style>
