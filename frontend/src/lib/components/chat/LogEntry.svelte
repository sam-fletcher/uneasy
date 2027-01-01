<!--
	LogEntry.svelte — a line, or a group of lines, that the app writes in the feed: a log line (a
	roll's with "See the dice"), a Prologue claim's row and its lines, or a ranking. The dividers and
	the spans a scene or a plan folds into are not these. It holds no state: which claims are open is
	lib/chat/chatFoldState's, and whose time shows is the panel's. The time's chip is chat/timeChip.css,
	which messages wear too. The panel finds these lines by `data-post-id`, and a row's `.time-chip`.
-->
<script lang="ts">
	import '#lib/components/shared/actionButton.css';
	import '#lib/components/shared/inlineText.css';
	import '#lib/components/chat/timeChip.css';
	import type { Asset, ChatPost, Plan, Player } from '#lib/api/index.js';
	import {
		assetTypeForLogPost,
		joinedPlayerID,
		markForCode,
		toneForCode,
		type FeedItem,
		type MarkTone,
	} from '#lib/chat/chatFeed.js';
	import { fmtFullTime, fmtTime, playerByID as playerIn } from '#lib/chat/chatText.js';
	import { claimLineWords, claimNoteWords, readClaim, type ClaimLine } from '#lib/chat/prologueClaim.js';
	import { pressSeeTheDice, rollLine } from '#lib/roll/rollLine.js';
	import type { RollsSeen } from '#lib/roll/rollsSeen.svelte.js';
	import { SEVERITY } from '#lib/chat/severity.js';
	import LogMark from '#lib/components/LogMark.svelte';
	import AssetTypeIcon from '#lib/components/AssetTypeIcon.svelte';
	import NoAssetGlyph from '#lib/components/NoAssetGlyph.svelte';
	import ClaimRow from '#lib/components/chat/ClaimRow.svelte';
	import BarbuteMark from '#lib/components/shared/BarbuteMark.svelte';
	import DemandHandMark from '#lib/components/shared/DemandHandMark.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';

	interface Props {
		item: Extract<FeedItem, { kind: 'post' | 'ranking-group' | 'claim-group' }>;
		players: Player[];
		assets: Asset[];
		plans: Plan[];
		currentPlayerID: number | null;
		/** A log body as HTML (lib/chat/logMarkup). */
		renderBody: (post: ChatPost) => string;
		/** The one post whose time a tap has shown. */
		revealedTimeID: number | null;
		toggleTimeReveal: (id: number, row: HTMLElement) => void;
		/** The claims that are open, by first post id. */
		openClaims: { has(postID: number): boolean };
		toggleClaim: (postID: number) => void;
		rollsSeen?: Pick<RollsSeen, 'state' | 'ask'>;
		openRoll?: (rollID: number) => void;
	}

	const {
		item,
		players,
		assets,
		plans,
		currentPlayerID,
		renderBody,
		revealedTimeID,
		toggleTimeReveal,
		openClaims,
		toggleClaim,
		rollsSeen,
		openRoll,
	}: Props = $props();

	const playerByID = (id: number | null) => playerIn(players, id);
</script>

<!--
	One log line: a family mark, then the words. War's lines wear the barbute in
	war red in the mark's place (a war posts a line for every player on every row,
	so they are worth picking out). An asset line wears its asset's type icon, the
	mark the app shows for that asset everywhere (assetTypeForLogPost says which
	type; a line whose asset is not in the list gets an empty slot, never a crest).
	A log line for an asset taken, destroyed or leveraged, or a note torn, colours its mark
	(toneForCode); its words keep their colour.
	A join line wears the joiner's shape in their colour, empty if the roster
	lacks them. Every other family is one of LogMark's.
-->
{#snippet logMark(
	family: string | null,
	assetType: Asset['asset_type'] | null = null,
	joiner: Player | null = null,
	tone: MarkTone | null = null,
)}
	<span class="log-mark" data-tone={tone} aria-hidden="true">
		{#if family === 'war'}
			<BarbuteMark />
		{:else if family === 'demand'}
			<!-- The hand stays red on an important line too, where most marks turn gold. -->
			<DemandHandMark />
		{:else if family === 'no_asset'}
			<NoAssetGlyph size={16} />
		{:else if family === 'asset'}
			{#if assetType}<AssetTypeIcon type={assetType} size={16} />{/if}
		{:else if family === 'player'}
			{#if joiner}<PlayerShape player={joiner} />{/if}
		{:else}
			<LogMark {family} />
		{/if}
	</span>
{/snippet}

<!--
	One entry inside an opened Prologue claim: a law or rumor, an asset with the notes the claim
	wrote on it, or "no other asset". A log line, so a tap shows its time, but with no sentence
	around it: colour says how an asset came (gold from the tile, the text's colour for one made
	from a card, blue for a take, which also says "Took"). Each post it draws is marked with its
	id, so what has been on screen is counted as for any line.
-->
{#snippet claimLine(line: Exclude<ClaimLine, { kind: 'other' }>)}
	<!-- A title's note goes on the main character, who is always a peer. -->
	{const assetType = $derived(
		line.kind === 'asset' ? (line.from === 'title' ? 'peer' : assetTypeForLogPost(line.post, assets)) : null,
	)}
	{const words = $derived(claimLineWords(line, assetType))}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class={[
			['log', 'claim-line', line.kind, line.kind === 'asset' && `from-${line.from}`],
			{ 'show-time': revealedTimeID === line.post.id },
		]}
		data-post-id={line.post.id}
		data-code={line.post.system_code}
		title={fmtFullTime(line.post.created_at)}
		onclick={(e) => toggleTimeReveal(line.post.id, e.currentTarget)}
	>
		{#if line.kind === 'words'}
			{@render logMark(line.family)}
		{:else if line.kind === 'asset'}
			{@render logMark('asset', assetType)}
		{:else}
			{@render logMark('no_asset')}
		{/if}
		<span class="log-body">
			{#if words}<span class="sr-only">{words} </span>{/if}
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			{@html renderBody({ ...line.post, body: line.body })}
		</span>
		<span class="time-chip log-time">{fmtTime(line.post.created_at)}</span>
		{#if line.kind === 'asset'}
			{#each line.notes as note (note.post.id)}
				<span class="claim-note" data-post-id={note.post.id === line.post.id ? undefined : note.post.id}>
					<span class="note-mark" aria-hidden="true"><LogMark family="marginalia" /></span>
					<span class="note-words">
						<span class="sr-only">{claimNoteWords(line)} </span>
						<!-- eslint-disable-next-line svelte/no-at-html-tags -->
						{@html renderBody({ ...note.post, body: note.body })}
					</span>
				</span>
			{/each}
		{/if}
	</div>
{/snippet}

<!--
	One log line, the whole of an ordinary post by the app.

	A roll's line (lib/roll/rollLine) is the exception in two ways (DECISIONS "The roll's sheet"). Until
	this player has seen the dice it keeps the result back. And it has "See the dice" under it, seen or
	not, which opens the roll's sheet; it is there before the list of seen rolls has answered, so the
	line's height doesn't change when it does.
-->
{#snippet logLine(post: ChatPost, continuesRun: boolean)}
	{const roll = $derived(rollsSeen ? rollLine(post, plans, currentPlayerID) : null)}
	{const rollState = $derived(roll ? rollsSeen?.state(roll.rollID) : undefined)}
	{const keptBack = $derived(rollState === 'unseen' || rollState === 'asking' ? (roll?.keptBack ?? null) : null)}
	<!-- Tap-to-reveal the timestamp; supplementary metadata only (the
	     full date also lives in `title`), so the row stays a plain div. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class={[
			'log',
			{
				important: post.severity >= SEVERITY.IMPORTANT,
				trace: post.severity < SEVERITY.DEFAULT,
				'continues-run': continuesRun,
				'show-time': revealedTimeID === post.id,
			},
		]}
		data-post-id={post.id}
		data-code={post.system_code}
		title={fmtFullTime(post.created_at)}
		onclick={(e) => toggleTimeReveal(post.id, e.currentTarget)}
	>
		{@render logMark(
			markForCode(post.system_code),
			assetTypeForLogPost(post, assets),
			playerByID(joinedPlayerID(post)),
			toneForCode(post.system_code),
		)}
		<span class="log-body" id={roll ? `roll-words-${post.id}` : undefined}>
			<!-- eslint-disable-next-line svelte/no-at-html-tags -->
			{@html renderBody(keptBack == null ? post : { ...post, body: keptBack })}
		</span>
		<span class="time-chip log-time">{fmtTime(post.created_at)}</span>
		{#if roll}
			<button
				type="button"
				class="action-btn secondary roll-see"
				aria-haspopup="dialog"
				aria-describedby="roll-words-{post.id}"
				onclick={(e) => pressSeeTheDice(e, roll.rollID, openRoll)}
			>
				See the dice
			</button>
		{/if}
	</div>
{/snippet}

{#if item.kind === 'ranking-group'}
	<div
		class={['ranking-group', { 'continues-run': item.continuesRun }]}
		data-post-id={item.posts[0].id}
		data-code={item.posts[0].system_code}
	>
		{#each item.posts as post (post.id)}
			{#if post.system_code === 'ranking.category'}
				<h4 class="ranking-category" data-post-id={post.id}>
					<!-- eslint-disable-next-line svelte/no-at-html-tags -->
					{@html renderBody(post)}
				</h4>
			{:else if post.system_code === 'ranking.standing'}
				<div class="ranking-standing" data-post-id={post.id}>
					<!-- eslint-disable-next-line svelte/no-at-html-tags -->
					{@html renderBody(post)}
				</div>
			{:else if post.system_code === 'ranking.updated'}
				<!-- The group's own mark slot (log-marks S2). This post is
				     SeverityBoundary but never reaches the panel's boundary branch
				     — every ranking.* post collapses in here — so the headline is
				     where the podium goes. -->
				<div class="ranking-headline" data-post-id={post.id}>
					{@render logMark('ranking')}
					<!-- eslint-disable-next-line svelte/no-at-html-tags -->
					<span>{@html renderBody(post)}</span>
					<span class="time-chip log-time">{fmtTime(post.created_at)}</span>
				</div>
			{:else}
				<div class="ranking-line" data-post-id={post.id}>
					<!-- eslint-disable-next-line svelte/no-at-html-tags -->
					{@html renderBody(post)}
				</div>
			{/if}
		{/each}
	</div>
{:else if item.kind === 'claim-group'}
	{const claim = $derived(readClaim(item.posts))}
	{const isOpen = $derived(openClaims.has(claim.postID))}
	<!-- The row carries the first post's id, so a claim is seen, jumped to and held in place as
	     one; its lines, drawn only when it is open, carry their own. -->
	<div class={['claim disclosure', { 'has-body': isOpen, 'after-claim': item.afterClaim }]}>
		<ClaimRow
			{claim}
			{players}
			expanded={isOpen}
			data-post-id={claim.postID}
			data-code={item.posts[0].system_code}
			aria-controls={isOpen ? `claim-body-${claim.postID}` : undefined}
			onclick={() => toggleClaim(claim.postID)}
		/>
		{#if isOpen}
			<div class="claim-body" id={`claim-body-${claim.postID}`}>
				{#each claim.lines as line (line.post.id)}
					{#if line.kind === 'other'}
						{@render logLine(line.post, false)}
					{:else}
						{@render claimLine(line)}
					{/if}
				{/each}
			</div>
		{/if}
	</div>
{:else}
	{@render logLine(item.post, item.continuesRun)}
{/if}

<style>
	/* ── Log lines ────────────────────────────────────────────────────────── */

	.log {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: var(--space-2);
		align-items: baseline;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	/* Important system posts (hierarchy-plan S2): the game's own colour, deep
	   gold. Weight and colour are importance (one job per channel), so there is no
	   rule beside it: a line down the side would collide with a span's own rule.
	   Same `auto 1fr` grid as plain rows, so toggling "Hide edits"
	   never reflows a row's shape, only its colour. The chat tab itself carries no
	   gold for an important event, only the blue dot (Screen anatomy). */
	.log.important {
		color: var(--color-accent);
	}
	/* Trace tier (hierarchy-plan S2): visible only with "Hide edits" off. Faint,
	   so the ledger keeps three legible registers (important, plain, trace)
	   without a fourth size. */
	.log.trace {
		color: var(--color-text-faint);
	}

	/* More room under the button than the 8px over it, so it reads as its own line's: a run of log lines
	   closes up to 4px, which would put it nearer the next one. */
	.roll-see {
		grid-column: 2;
		justify-self: start;
		margin-bottom: var(--space-3);
	}

	/* The family mark's slot (adr/LOG_MARKS_PLAN.md). Sizes the box that
	   LogMark.svelte's svg fills, and carries the colour it strokes with.

	   16px and centred, both measured. `line-height` is never set anywhere in
	   this chain, so Spectral's own hhea metrics decide the row: 21.00px at
	   14px... a 16px mark centred in the row grows it by 0px, where one aligned
	   to the baseline would add 1.50px. Hence centre, not baseline. (Optical
	   centring is also simply what a geometric mark wants; baseline alignment is
	   for letterforms, which is what these no longer are.) War's barbute brings
	   its own colour (BarbuteMark), so this only sets the default. */
	.log-mark {
		display: flex;
		width: 16px;
		height: 16px;
		align-self: center;
		flex-shrink: 0;
		color: var(--color-text-faint);
	}
	.log.important .log-mark {
		color: var(--color-accent);
	}
	/* A taken, broken or leveraged asset's mark keeps its meaning colour, on an important line too
	   (so these follow the gold rule). */
	.log .log-mark[data-tone='taken'] {
		color: var(--color-highlight);
	}
	.log .log-mark[data-tone='broken'] {
		color: var(--color-danger);
	}
	.log .log-mark[data-tone='leveraged'] {
		color: var(--color-leveraged);
	}
	/* An asset line's type icon paints itself --color-text (AssetTypeIcon's own rule);
	   in the log slot it takes the slot's ink: faint, gold on an important line, or its meaning colour. */
	.log-mark :global(.type-icon),
	.log-mark :global(.no-asset-glyph) {
		color: inherit;
	}
	/* A join line's shape keeps its 12px (the size it has beside a name) in the
	   middle of the 16px slot, and its own player colour. */
	.log-mark :global(.player-shape) {
		margin: auto;
	}

	/* Player-name and asset-name marks (hierarchy-plan S4). A log body that
	   names a player paints the name in that player's own colour, and one that
	   names an asset sets it in italics. Both come out of renderLogBody as the
	   same classes <PlayerName> and <AssetName> use, and their look is the one
	   shared sheet (shared/inlineText.css, imported above), so there is nothing
	   to style here: this is the log's half of "one definition". Vivid: a log body
	   names a player as themselves, in the full colour. Colour is the whole treatment
	   of a player's name: no weight, no italics. */

	/* A player's own words in a log body (logMarkup.ts wraps each fenced span in
	   .log-quote). They keep the line breaks the player typed, as chat does
	   (.msg-body). Only the quoted words: the app's own log text still wraps as it
	   always has. Set on the span, not the row, so nothing else changes. */
	/* A long unbroken run (a URL) breaks at the edge rather than overflowing a phone
	   column: the same as inlineText.css's names. */
	.log-body :global(.log-quote),
	.note-words :global(.log-quote) {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	/* Tighter ledger spacing (Phase 3 item 4): a system post immediately
	   following another system post (no divider/player message between them)
	   pulls up toward it, so a run of bookkeeping reads as a compact ledger
	   while player prose keeps the normal, more generous gap. */
	.log.continues-run,
	.ranking-group.continues-run {
		margin-top: calc(-1 * var(--space-2));
	}

	/* ── A Prologue claim ─────────────────────────────────────────────────────
	   One row (chat/ClaimRow), its lines behind the same thin rule a span's lines hang from, with no
	   box. Two claims in a row touch: only the hairline is between them. */
	.claim {
		display: flex;
		flex-direction: column;
	}
	.claim.after-claim {
		margin-top: calc(-1 * var(--space-3));
	}
	/* Open, the line under the row moves to the foot of the claim (tapRow.css). */
	.claim.has-body {
		border-bottom: 1px solid var(--color-border);
	}
	.claim-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		margin-left: var(--space-2);
		padding: var(--space-2) 0 var(--space-3) var(--space-3);
		border-left: 1px solid var(--color-border);
		font-size: var(--text-small);
	}

	/* A claim's entry is a log line whose words are a name or a player's own, with its notes under
	   them. The notes sit in the words' column. */
	.claim-line {
		row-gap: 0;
	}
	.claim-line .log-body {
		color: var(--color-text);
	}
	.claim-line .log-mark {
		color: var(--color-text-secondary);
	}
	/* Gold: what came from the tile (its own asset, the law's or rumor's icon, a title's note sheet).
	   Blue: a take, beside the word "Took". Both in the tile picker's own colours. */
	.claim-line.from-tile .log-body,
	.claim-line.from-tile .log-mark,
	.claim-line.words .log-mark,
	.claim-line.from-title .note-mark {
		color: var(--color-text-gold);
	}
	.claim-line.from-taken .log-body,
	.claim-line.from-taken .log-mark {
		color: var(--color-highlight);
	}
	.claim-line.no-asset .log-body,
	.claim-line.no-asset .log-mark {
		color: var(--color-text-faint);
	}
	.claim-note {
		grid-column: 2;
		display: flex;
		gap: var(--space-2);
		color: var(--color-text-secondary);
	}
	.note-mark {
		display: flex;
		flex: none;
		width: 14px;
		height: 14px;
		margin-top: var(--space-1);
		color: var(--color-text-faint);
	}
	.note-words {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	/* ── Rankings ─────────────────────────────────────────────────────────── */

	/* A whole EmitRankingUpdated burst (headline + per-category sections +
	   standings) is one group. It is read, not touched, so it gets no box: the
	   headline, then its lines indented under it. */
	.ranking-group {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
	.ranking-headline {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-accent);
	}
	/* Gold like the headline it leads — `.log-mark`'s faint default targets the
	   mark element directly, so the parent's `color` alone can't reach it. */
	.ranking-headline .log-mark {
		color: var(--color-accent);
	}
	.ranking-category {
		margin: var(--space-2) 0 0;
		font-size: var(--text-label);
		color: var(--color-accent);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.ranking-line {
		padding-left: var(--space-4);
	}
	.ranking-standing {
		padding-left: var(--space-4);
		color: var(--color-text);
	}

	/* The words a mark or a colour says, for a screen reader alone. ChatMessage's, PublicRecord's
	   and FormField's are the same. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}
</style>
