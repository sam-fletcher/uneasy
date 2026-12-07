<!--
  Below the sign-in form on the home page: what the game is like, for someone
  who has never heard of it. The phone-width version of the share poster
  (scripts/share-image/poster.html): the same hand of notecards, sentence,
  twelve plans and close, redrawn for a phone column rather than scaled down,
  so every word is one of the app's own type sizes. The poster's header
  comment says why it looks like this. The form stays first, so a friend
  arriving from an invite link still lands on what they came for.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';

	let { onSignUp }: { onSignUp: () => void } = $props();

	// The twelve plans under the ranking each one belongs to.
	const RANKINGS = [
		{ name: 'Power', plans: ['Make Demands', 'Propose Decree', 'Exchange Courtiers', 'Make War'] },
		{ name: 'Knowledge', plans: ['Make Introductions', 'Seek Answers', 'Chronicle Histories', 'Clandestinely Liaise'] },
		{ name: 'Esteem', plans: ['Spread Propaganda', 'Spread Rumors', 'Propose Duel', 'Host Festivity'] },
	];

	// The queen's card with its left margin torn off along a ragged line, and
	// the strip peeling away from it given the matching edge. A fixed seed, so
	// it tears the same way on every visit. Pixels match the sizes in the
	// style block (.hero is 174px tall, its margins 28px deep).
	const HEIGHT = 174;
	const tear: [number, number][] = [];
	let seed = 7;
	const rand = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
	for (let y = 0; y < HEIGHT; y += 5) tear.push([24 + rand() * 6, y]);
	tear.push([24 + rand() * 6, HEIGHT]);
	const heroClip = `polygon(100% 0, 100% 100%, ${tear
		.slice()
		.reverse()
		.map(([x, y]) => `${x}px ${y}px`)
		.join(', ')})`;
	const stripClip = `polygon(0 0, ${tear.map(([x, y]) => `${x + 2}px ${y}px`).join(', ')}, 0 100%)`;
</script>

<section class="pitch" aria-labelledby="pitch-caption">
	<div
		class="hand"
		role="img"
		aria-label="A hand of notecards. Queen Aveline's card is losing the note 'Monarch' from its margin, torn half away. Written on the back: 'Secret: I poisoned my sister, the heir.'"
	>
		<div class="card back holding">
			<p class="m top">Where the heir died</p>
			<p class="m left">Haunted, allegedly</p>
			<div class="box"><span class="type">Holding</span><span class="name">The Winter Castle</span></div>
		</div>
		<div class="card back artifact">
			<p class="m top">Never leaves her head</p>
			<p class="m right">Studded with rubies</p>
			<div class="box"><span class="type">Artifact</span><span class="name">The Hollow Crown</span></div>
		</div>
		<div class="card underside">
			<p class="seal">Secret</p>
			<p class="secret">I poisoned my sister, the heir.</p>
		</div>
		<div class="lift hero-lift">
			<div class="card hero" style:clip-path={heroClip}>
				<p class="m top">Still mourns her sister</p>
				<p class="m right">Second-born</p>
				<p class="m bottom">Loved by the people</p>
				<div class="box"><span class="type">Peer</span><span class="name">Queen Aveline</span></div>
			</div>
		</div>
		<div class="lift strip-lift"><div class="strip" style:clip-path={stripClip}><p>Monarch</p></div></div>
	</div>

	<p class="caption" id="pitch-caption">Leverage your assets to break your rivals’ and learn their secrets.</p>

	<!-- The dot stays with the first half if the line has to break. -->
	<h2 class="label">Three rankings&nbsp;· Twelve plans</h2>
	<div class="cols">
		{#each RANKINGS as ranking (ranking.name)}
			<div class="col">
				<h3>{ranking.name}</h3>
				<ul>
					{#each ranking.plans as plan (plan)}<li>{plan}</li>{/each}
				</ul>
			</div>
		{/each}
	</div>

	<p class="no">No book. No GM. No scheduling.</p>
	<p class="who">A roleplaying game for <span class="nowrap">2–5</span> friends, at your own pace.</p>
	<button class="action-btn primary" type="button" onclick={onSignUp}>Sign up free</button>
</section>

<style>
	.pitch {
		width: 100%;
		max-width: var(--layout-column-max);
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
	}

	/* ── The hand of notecards ──────────────────────────────────
	   A drawing, so its pieces are placed by hand in pixels. It is drawn for
	   a 375px phone; on a narrower one the back cards' outer edges run off the
	   screen, which the page clips. Paper and ink are primitives: no role in
	   the palette fits a notecard. The cards cast shadows, unlike anything
	   else outside a sheet, because they are objects on a table, not UI. */
	.hand {
		position: relative;
		width: 343px;
		height: 352px;
	}
	.card {
		--w: 280px;
		--h: 174px;
		--edge: 28px; /* the margins, where marginalia are written */
		position: absolute;
		width: var(--w);
		height: var(--h);
		background: var(--parchment-100);
		color: var(--neutral-875);
		box-shadow: 0 12px 24px rgba(0, 0, 0, 0.55);
	}
	.box {
		position: absolute;
		inset: var(--edge);
		border: 1px solid var(--neutral-875);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--space-1);
	}
	.type {
		font-size: var(--text-label);
		letter-spacing: 0.2em;
		line-height: 1;
		text-transform: uppercase;
		color: var(--neutral-500);
	}
	.name {
		font-family: var(--font-display);
		font-size: var(--text-title);
		line-height: 1;
		white-space: nowrap;
	}
	.m {
		position: absolute;
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		font-style: italic;
		font-size: var(--text-small);
		line-height: 1;
		white-space: nowrap;
	}
	.m.top {
		top: 0;
		left: var(--edge);
		right: var(--edge);
		height: var(--edge);
	}
	.m.bottom {
		bottom: 0;
		left: var(--edge);
		right: var(--edge);
		height: var(--edge);
	}
	.m.right {
		top: var(--edge);
		bottom: var(--edge);
		right: 0;
		width: var(--edge);
		writing-mode: vertical-rl;
	}
	.m.left {
		top: var(--edge);
		bottom: var(--edge);
		left: 0;
		width: var(--edge);
		writing-mode: vertical-rl;
		transform: rotate(180deg);
	}

	/* Cards behind the queen's show only their tops, so their names sit high. */
	.card.back {
		--w: 196px;
		--h: 128px;
		--edge: 20px;
		background: var(--parchment-250);
	}
	.back .box {
		justify-content: flex-start;
		padding-top: var(--space-2);
	}
	.back .type {
		color: var(--neutral-700);
	}
	.back .m {
		font-size: var(--text-label);
	}
	.back .name {
		font-size: var(--text-small);
	}
	.holding {
		left: -8px;
		top: 2px;
		transform: rotate(-5deg);
	}
	/* The torn strip hides the foot of this margin, so its note runs up
	   from the strip into the top corner instead of sitting centred. */
	.holding .m.left {
		top: 3px;
		justify-content: flex-end;
	}
	.artifact {
		left: 152px;
		top: 6px;
		transform: rotate(6deg);
	}

	/* The back of the queen's card, tucked under it. */
	.underside {
		left: 58px;
		top: 164px;
		transform: rotate(3.5deg);
	}
	.seal,
	.secret {
		position: absolute;
		left: var(--space-4);
		margin: 0;
		color: var(--red-500);
	}
	.seal {
		bottom: 36px;
		font-size: var(--text-label);
		letter-spacing: 0.26em;
		text-transform: uppercase;
	}
	.secret {
		bottom: 10px;
		font-style: italic;
		font-size: var(--text-heading);
		line-height: 1;
		white-space: nowrap;
	}

	/* The shadow sits on a wrapper, because the torn edge's clip-path would cut
	   a box-shadow off. */
	.lift {
		position: absolute;
		filter: drop-shadow(0 10px 12px rgba(0, 0, 0, 0.5));
	}
	.lift .card {
		position: relative;
		box-shadow: none;
	}
	.hero-lift {
		left: 40px;
		top: 92px;
		transform: rotate(-2.5deg);
	}

	/* The "Monarch" margin, half torn away: still held at the foot of the
	   card, peeling off from the top. */
	.strip-lift {
		left: 39px;
		top: 94px;
		transform-origin: 100% 100%;
		transform: rotate(-12deg);
	}
	.strip {
		position: relative;
		width: 32px;
		height: 174px;
		background: var(--parchment-100);
	}
	.strip p {
		position: absolute;
		inset: 0 4px 0 0;
		margin: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		writing-mode: vertical-rl;
		transform: rotate(180deg);
		font-style: italic;
		font-size: var(--text-body);
		letter-spacing: 0.04em;
		white-space: nowrap;
		color: var(--neutral-875);
	}

	/* ── The sentence, the plans and the close ─────────────────── */
	/* Upright: italic in the app means an asset's name, so it stays inside
	   the drawing, where it is handwriting. */
	.caption {
		margin-top: var(--space-4);
		font-size: var(--text-heading);
		line-height: 1.35;
		text-wrap: balance;
		color: var(--color-text-secondary);
	}
	.label {
		margin-top: var(--space-6);
		font-family: var(--font-display);
		font-size: var(--text-small);
		font-weight: normal;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		text-wrap: balance;
		color: var(--color-accent);
	}
	.cols {
		width: 100%;
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		margin-top: var(--space-3);
	}
	.col {
		padding: 0 var(--space-2);
	}
	.col + .col {
		border-left: 1px solid var(--color-border-warm-antique);
	}
	h3 {
		margin-bottom: var(--space-2);
		font-size: var(--text-label);
		font-weight: normal;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: var(--color-text-gold);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li {
		padding: var(--space-1) 0;
		font-size: var(--text-small);
		line-height: 1.2;
	}

	.no {
		margin-top: var(--space-6);
		font-family: var(--font-display);
		font-size: var(--text-title);
		line-height: 1.15;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		text-wrap: balance;
	}
	.who {
		margin-top: var(--space-2);
		text-wrap: balance;
		font-size: var(--text-body);
		color: var(--color-text-secondary);
	}
	/* A line may break after a dash, which split "2–5" across two lines. */
	.nowrap {
		white-space: nowrap;
	}
	.pitch > .action-btn {
		align-self: center;
		margin-top: var(--space-5);
	}
</style>
