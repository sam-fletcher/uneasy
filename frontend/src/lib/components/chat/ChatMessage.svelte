<!--
	ChatMessage.svelte — one player's message, as the feed draws it: the line a deleted one leaves, or
	the byline and words (Says, Does, a later message of a run), the field while you edit it, the
	time's chip with its "⋯", and for one of yours that did not get through, the row under it. It holds
	no state. The time's chip is chat/timeChip.css, which log lines wear too. The panel finds a
	message by `data-post-id`, its `.time-chip`, and the one being edited by `.message.editing`.
-->
<script lang="ts">
	import '#lib/components/chat/timeChip.css';
	import { fromAction } from 'svelte/attachments';
	import type { Asset, ChatPost, Player, Scene, ScenePeerView } from '#lib/api/index.js';
	import type { ChatEdit } from '#lib/chat/chatEditState.svelte.js';
	import { asVoice, mentionsPlayer, saysFrame } from '#lib/chat/chatMentions.js';
	import type { OutboxMessage } from '#lib/chat/chatOutbox.js';
	import { fmtFullTime, fmtTime, playerByID as playerIn, playerName as nameOf } from '#lib/chat/chatText.js';
	import type { UnsentRow as Row } from '#lib/chat/chatUnsent.js';
	import { longPress } from '#lib/sheets/longPress.js';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import MentionedText from '#lib/components/chat/MentionedText.svelte';
	import MessageEdit from '#lib/components/chat/MessageEdit.svelte';
	import UnsentRow from '#lib/components/chat/UnsentRow.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';

	interface Props {
		post: ChatPost;
		/** It follows the same speaker's message, so it needs no byline. */
		continuesSpeaker: boolean;
		inScene: boolean;
		/** Set for one of your messages the list does not have: it is on its way, or did not get through. */
		mine?: OutboxMessage;
		/** The row under that message, where its run of unsent ones ends. */
		row?: Row;
		/** The message above it is followed by such a row, so this one says who again. */
		followsRow: boolean;
		/** The list holds it, so it has a sheet. */
		listed: boolean;
		/** Its time is the one a tap has shown. */
		revealed: boolean;
		edit: ChatEdit;
		players: Player[];
		assets: Asset[];
		currentPlayerID: number | null;
		activeScene: Scene | null;
		activeScenePeers: ScenePeerView[];
		/** Assets named with "#" lately, for the edit field's list. */
		recentIDs: number[];
		toggleTimeReveal: (id: number, row: HTMLElement) => void;
		openSheet: (postID: number) => void;
		openUnsentSheet: (id: string) => void;
		sendAgain: (id: string) => void;
		editUnsent: (id: string) => void;
	}

	const {
		post,
		continuesSpeaker,
		inScene,
		mine,
		row,
		followsRow,
		listed,
		revealed,
		edit,
		players,
		assets,
		currentPlayerID,
		activeScene,
		activeScenePeers,
		recentIDs,
		toggleTimeReveal,
		openSheet,
		openUnsentSheet,
		sendAgain,
		editUnsent,
	}: Props = $props();

	const playerName = (id: number | null) => nameOf(players, id);
	// Whose shape stands beside a message's byline: the speaker's, or, for a
	// character, its owning retinue's (a character always wears its owner's colour).
	const playerByID = (id: number | null) => playerIn(players, id);
</script>

{#if post.deleted_at}
	<!-- A deleted message (owner, 2026-12-23) leaves this line, the same for
	     everyone: no persona, no actions of its own, and "Hide edits" never
	     hides it. -->
	<div class="message msg-deleted" data-post-id={post.id} title={fmtFullTime(post.created_at)}>
		<!-- One span: .message stacks its children. -->
		<span><PlayerName {players} id={post.author_id} /> deleted a message</span>
	</div>
{:else}
	{const inCharacter = $derived(post.speaking_as_asset_id != null)}
	{const speakingAsset = $derived(inCharacter ? assets.find((a) => a.id === post.speaking_as_asset_id) : undefined)}
	{const color = $derived(
		speakingAsset ? playerColorByID(speakingAsset.owner_id, players) : playerColorByID(post.author_id, players),
	)}
	{const personaName = $derived(
		inCharacter ? speakingAsset?.name || playerName(post.author_id) : playerName(post.author_id),
	)}
	{const borrowed = $derived(speakingAsset != null && speakingAsset.owner_id !== post.author_id)}
	{const shapeOf = $derived(playerByID(speakingAsset ? speakingAsset.owner_id : post.author_id))}
	<!-- A peer's post either Says (its words quoted, the name above) or Does
	     (one paragraph that begins with its name). A post with no voice, old
	     or sent without one, reads as it always did (owner, 2026-12-05). -->
	{const voice = $derived(inCharacter ? asVoice(post.voice) : null)}
	{const frame = $derived(saysFrame(post.body))}
	{const mentionsMe = $derived(mentionsPlayer(post, currentPlayerID))}
	{const editingThis = $derived(edit.editing != null && edit.editing.postID === post.id)}
	{const failed = $derived(mine != null && mine.state !== 'waiting' ? mine : null)}
	{const continues = $derived(continuesSpeaker && !editingThis && !(mine && followsRow))}
	{const grouped = $derived(continues && voice !== 'does')}
	<!-- The edit field's list is the scene the post was written in, if that
	     scene is the one running; the live scene's peers are not its candidates. -->
	{const sceneOfPost = $derived(activeScene != null && activeScene.id === post.scene_id ? activeScene : null)}
	<!-- A character always wears its OWNING retinue's colour, no
	     matter who is roleplaying it right now (owner ruling,
	     2026-07-19); only the byline tag names the puppeteer, and
	     only when they're borrowing a peer they don't own. Posts as
	     oneself keep the author's own colour. The shape beside the
	     name is that same player's, so the byline reads without
	     colour. -->
	<!-- A tap shows the time; a long-press (touch) opens the message's sheet,
	     and the "⋯" (hover or focus) does the same for a mouse and a keyboard.
	     While the message is being edited neither applies: the press is the
	     field's. An unsent message has no time: once it has failed, a tap opens
	     its sheet, and while it is on its way a tap does nothing. -->
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div
		class={[
			'message',
			{
				unsent: mine != null,
				own: post.author_id === currentPlayerID,
				'in-character': inScene && inCharacter,
				'table-talk': inScene && !inCharacter,
				'mentions-me': mentionsMe,
				'continues-speaker': continues,
				'show-time': revealed,
				editing: editingThis,
			},
		]}
		data-post-id={mine ? undefined : post.id}
		data-unsent={mine?.id}
		style:--player-color={color}
		title={editingThis || mine ? undefined : fmtFullTime(post.created_at)}
		onclick={editingThis || (mine && !failed)
			? undefined
			: (e) => {
					if (!failed) toggleTimeReveal(post.id, e.currentTarget);
					// A name in the words opens its own card.
					else if (!(e.target as Element).closest('button, a')) openUnsentSheet(failed.id);
				}}
		{@attach fromAction(longPress, () => ({
			onLongPress: () => (failed ? openUnsentSheet(failed.id) : openSheet(post.id)),
			enabled: failed != null || (!editingThis && listed),
		}))}
	>
		{#if editingThis && edit.editing}
			{const ed = $derived(edit.editing)}
			<!-- Editing in place (ruled 2026-12-05): the words become a field on the
			     message itself. The persona is not a choice: who spoke is part of
			     what happened. A Does has no byline in the feed, and its grey frame
			     already begins with the peer's name. The name takes no id here: a
			     name in a message being edited doesn't press. -->
			{const shownVoice = $derived(ed.hasVoice ? ed.voice : voice)}
			{#if shownVoice !== 'does'}
				<span class="msg-byline">
					<span class="msg-who">
						{#if shapeOf}<PlayerShape player={shapeOf} />{/if}
						<span class="msg-author">
							{#if shownVoice === 'says' || (inScene && inCharacter)}<AssetName
									name={personaName}
								/>{:else}{personaName}{/if}
						</span>
					</span>
					{#if borrowed}
						<span class="msg-player-tag">({playerName(post.author_id)})</span>
					{/if}
				</span>
			{/if}
			<MessageEdit
				{edit}
				speakingAsAssetID={post.speaking_as_asset_id}
				{currentPlayerID}
				{players}
				{assets}
				scene={sceneOfPost}
				scenePeers={sceneOfPost ? activeScenePeers : []}
				{recentIDs}
			/>
		{:else if voice === 'does'}
			<!-- Does: the shape and the peer's name in italics run into the words as
			     one paragraph. The "mentions you" mark has no byline to sit in, so it
			     takes its own line above. -->
			{#if mentionsMe}
				<span class="msg-byline mention-line">
					<span class="msg-mention"><span class="mention-dot" aria-hidden="true"></span>mentions you</span>
				</span>
			{/if}
			<span class="msg-body msg-does">
				{#if shapeOf}<PlayerShape player={shapeOf} />{' '}{/if}<span class="msg-author">
					<AssetName name={personaName} id={post.speaking_as_asset_id} />
				</span>{#if borrowed}{' '}<span class="msg-player-tag">
						({playerName(post.author_id)})
					</span>{/if}{' '}<MentionedText body={post.body} {players} {assets} />{#if post.edited_at}{' '}<span
						class="msg-edited"
					>
						(edited)
					</span>{/if}
			</span>
		{:else if grouped}
			<!-- A later message in a run (DECISIONS, 2026-12-07): no byline. What the byline
			     carried moves onto the message: the time (tap, or hover), "mentions you" on its
			     own line above, and the speaker's name, hidden, for a screen reader. -->
			{#if mentionsMe}
				<span class="msg-byline mention-line">
					<span class="msg-mention"><span class="mention-dot" aria-hidden="true"></span>mentions you</span>
				</span>
			{/if}
			<span class="msg-body">
				<span class="sr-only">
					{personaName}{#if borrowed}{' '}({playerName(post.author_id)}){/if}:
				</span>{#if voice === 'says'}{frame.open}{/if}<MentionedText
					body={post.body}
					{players}
					{assets}
				/>{#if voice === 'says'}{frame.close}{/if}{#if post.edited_at}{' '}<span class="msg-edited">
						(edited)
					</span>{/if}
			</span>
		{:else}
			<span class="msg-byline">
				<span class="msg-who">
					{#if shapeOf}<PlayerShape player={shapeOf} />{/if}
					<span class="msg-author">
						{#if voice === 'says' || (inScene && inCharacter)}<AssetName
								name={personaName}
								id={post.speaking_as_asset_id}
							/>{:else}{personaName}{/if}
					</span>
				</span>
				{#if borrowed}
					<span class="msg-player-tag">({playerName(post.author_id)})</span>
				{/if}
				{#if mentionsMe}
					<span class="msg-mention"><span class="mention-dot" aria-hidden="true"></span>mentions you</span>
				{/if}
			</span>
			<span class="msg-body">
				{#if voice === 'says'}{frame.open}{/if}<MentionedText
					body={post.body}
					{players}
					{assets}
				/>{#if voice === 'says'}{frame.close}{/if}{#if post.edited_at}{' '}<span class="msg-edited">
						(edited)
					</span>{/if}
			</span>
		{/if}
		{#if !editingThis && (!mine || failed)}
			<div class={['time-chip msg-chip', { 'only-more': failed != null }]}>
				{#if !failed}<span class="msg-time">{fmtTime(post.created_at)}</span>{/if}
				<!-- The way in for a mouse and a keyboard, where there is no long-press: shown
				     on hover or focus (never on a touch screen), a 44px tap area. Three
				     dots drawn, not typed. -->
				{#if failed || listed}
					<button
						type="button"
						class="msg-more"
						aria-label="Message actions"
						aria-haspopup="dialog"
						onclick={(e) => {
							e.stopPropagation();
							if (failed) openUnsentSheet(failed.id);
							else openSheet(post.id);
						}}
					>
						<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
							<circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
						</svg>
					</button>
				{/if}
			</div>
		{/if}
	</div>
	{#if row}<UnsentRow {row} onSendAgain={sendAgain} onEdit={editUnsent} />{/if}
{/if}

<style>
	/* ── Messages ─────────────────────────────────────────────────────────── */

	/* Byline above body (adr/CHAT_VISUAL_HIERARCHY_PLAN.md S1): a
	   side-by-side author/body/time grid crushed prose into a sliver next to
	   long persona bylines at phone width. Prose gets the full column. The byline
	   is the one place a message spends player colour (colour the byline OR a
	   rule, never both), and the shape beside it says the same thing without
	   colour. */
	.message {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		/* A long-press opens the message's sheet, so the browser's own callout menu
		   must not open over it. Text selection is off only while a touch is held
		   (longPress sets data-pressing), so reading, copying by selection with a
		   mouse, and a drag to scroll all behave as before. */
		-webkit-touch-callout: none;
	}
	/* data-pressing is set by the action, which the compiler can't see. */
	.message:global([data-pressing]) {
		-webkit-user-select: none;
		user-select: none;
	}

	/* The "⋯": the way into a message's sheet for a mouse and a keyboard, in the
	   time's chip. None on a touch screen (the long-press does it there). The chip is
	   hidden by opacity, not display, so Tab still reaches the button and focus shows
	   it. The chip is short, so the button's 44px tap area reaches up from it, away
	   from the message's own words. */
	.msg-more {
		position: relative;
		align-self: stretch;
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--size-tap);
		margin-right: calc(-1 * var(--space-2));
		padding: 0;
		border: none;
		border-radius: var(--radius-chip);
		background: none;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.msg-more::before {
		content: '';
		position: absolute;
		inset: auto 0 0;
		height: var(--size-tap);
	}
	.msg-more:hover {
		color: var(--color-text);
	}
	.msg-more:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
	@media (hover: none) {
		.msg-more {
			display: none;
		}
	}

	/* The quiet shade means "only you can see this so far", so a failed message wears it too
	   (board OM1-11): the words one step down, never by opacity; names keep their colours. */
	.message.unsent .msg-body {
		color: var(--color-text-secondary);
	}
	.message.unsent.table-talk .msg-body {
		color: var(--color-text-faint);
	}
	/* An unsent message's chip holds only the "⋯", which a touch screen has no use for. */
	@media (hover: none) {
		.msg-chip.only-more {
			display: none;
		}
	}

	/* "(edited)": faint, 12px, after the words, for everyone (owner, 2026-12-05). */
	.msg-edited {
		font-size: var(--text-label);
		color: var(--color-text-faint);
		white-space: nowrap;
	}
	/* Where a deleted message was: one quiet line, so the replies around it still make sense. */
	.message.msg-deleted {
		font-size: var(--text-label);
		color: var(--color-text-faint);
		overflow-wrap: anywhere;
		-webkit-touch-callout: default;
	}

	.msg-byline {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
	/* The speaker's shape and the name it leads: 4px apart (--space-1). The byline's
	   own gap spaces the rest of the line (the borrowed-player tag, a mention). */
	.msg-who {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;
	}

	.msg-author {
		color: var(--player-color, var(--color-accent));
		font-size: var(--text-small);
	}

	.msg-body {
		font-family: var(--font-serif);
		font-size: var(--text-body);
		line-height: 1.5;
		color: var(--color-text);
		white-space: pre-wrap;
		word-break: break-word;
	}

	/* A later message in a run (DECISIONS "Chat and the action log", 2026-12-07): no
	   byline, so it sits 4px under the message before it, as a log's run does. */
	.message.continues-speaker {
		margin-top: calc(-1 * var(--space-2));
	}
	/* The speaker's name, for a screen reader alone: the byline that carried it is
	   gone from a run's later messages. Same as PublicRecord's and FormField's. */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
	}

	/* Inside a scene (Phase 4d) — only meaningful inside a scene container; outside
	   a scene every player post is the plain `.message`, in full colour and size.
	   The story is the point in a scene, so a peer is loud: its name is <AssetName>,
	   italic the way a peer's name reads everywhere else (cards, log lines), in its
	   owner's full colour, which is the byline's own colour. A peer's words are
	   the story, so they are not muted. */
	.message.in-character .msg-author {
		color: var(--player-color, var(--color-accent));
	}

	/* Inside a scene, table-talk is the aside, so it is quieter: a smaller name in
	   a 35% tint of the player's colour into faint (5.4–6.8:1 on the page for every
	   seat colour), and words in secondary text at the small size. The tint is a
	   recipe, not a hex (docs/style/components/chat-feed.md). */
	.message.table-talk .msg-author {
		font-size: var(--text-label);
		color: color-mix(in srgb, var(--player-color, var(--color-accent)) 35%, var(--color-text-faint));
	}
	.message.table-talk .msg-body {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* ── Player tag in messages ──────────────────────────────────────────── */
	.msg-player-tag {
		color: var(--color-text-faint);
		font-size: var(--text-label);
	}

	/* ── Says | Does, and what a ping looks like ───────────────────────────── */

	/* A peer's post as a Does: one paragraph. Its name is the peer's, in italics in
	   the owner's colour, running into the words. */
	.msg-does .msg-author {
		font-size: inherit;
	}
	/* The shape is a block everywhere else (it must not add height to a row); inside
	   the paragraph it is a word-sized mark that runs on with the name. */
	.msg-does :global(.player-shape) {
		display: inline-block;
		vertical-align: -1px;
	}

	/* A post that pings you, marked for you alone and always (owner, 2026-12-05):
	   on a raised ground, with a small red dot and "mentions you" at the byline's
	   right. Red as a badge says "something needs you". The ground bleeds a little
	   past the column so the words keep their left edge. */
	.message.mentions-me {
		margin-inline: calc(-1 * var(--space-2));
		padding: var(--space-2);
		background: var(--color-surface);
		border-radius: var(--radius-control);
	}
	.msg-mention {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		margin-left: auto;
		font-size: var(--text-label);
		color: var(--color-text-secondary);
		white-space: nowrap;
	}
	.mention-dot {
		width: 8px;
		height: 8px;
		border-radius: var(--radius-dot);
		background: var(--color-danger);
	}
</style>
