<!--
	FeedSpan.svelte — the container a scene, or a plan's resolution, folds into: its header, the lines
	it draws around its entries, and the plan's outcome line. The entries themselves are the panel's
	(`feedEntry`), which calls itself through here for the ones inside. It holds no state: what is
	folded is lib/chat/chatFoldState's. The panel's scrolling finds entries here by `data-post-id`.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ChatPost, Player, PlanType } from '#lib/api/index.js';
	import {
		parseSceneStartedData,
		sceneRecordLine,
		type FeedItem,
		type PlanGroupItem,
		type SceneGroupItem,
	} from '#lib/chat/chatFeed.js';
	import { fmtFullTime } from '#lib/chat/chatText.js';
	import { planHeaderName, planMarkFamily, resolutionStatus } from '#lib/chat/chatView.js';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import LogMark from '#lib/components/LogMark.svelte';
	import SpanHeader from '#lib/components/chat/SpanHeader.svelte';
	import AssetName from '#lib/components/shared/AssetName.svelte';

	interface Props {
		item: SceneGroupItem | PlanGroupItem;
		/** Whether the entries around a plan's span are inside a scene. */
		inScene: boolean;
		/** The scene running now: always open, with nothing to press. */
		live: boolean;
		isExpanded: boolean;
		/** Who prepared the span's plan and which it is, where the plan list has it. */
		planInfo: { planType: PlanType | null; preparer: Player | null };
		onToggle: () => void;
		players: Player[];
		/** A log body as HTML (lib/chat/logMarkup). */
		renderBody: (post: ChatPost) => string;
		feedEntry: Snippet<[FeedItem, boolean]>;
	}

	const { item, inScene, live, isExpanded, planInfo, onToggle, players, renderBody, feedEntry }: Props = $props();
</script>

<!--
	A plan resolution's terminal post, shared by both renderings of the span (the
	plain one and the plan-scene it folds into). It is an ordinary line under the
	span's rule, and it stays visible when the span is folded, so a shut span
	still says how the plan landed and what comes next. How it landed is the
	header's status word (Make, Mar, Fell through); this line is the sentence
	behind it, so it does not say the word a second time.
-->
{#snippet planOutcome(post: ChatPost)}
	<div class="plan-outcome" data-post-id={post.id} data-code={post.system_code} title={fmtFullTime(post.created_at)}>
		<!-- eslint-disable-next-line svelte/no-at-html-tags -->
		{@html renderBody(post)}
	</div>
{/snippet}

{#if item.kind === 'scene-group'}
	{const data = $derived(item.startPost ? parseSceneStartedData(item.startPost.system_data) : null)}
	{const focusColor = $derived(data ? playerColorByID(data.focus_player_id, players) : undefined)}
	{const plan = $derived(item.resolvingPost ? planInfo : null)}
	{const banner = $derived(item.startPost ? item.startPost.body : 'Scene in progress (earlier posts not loaded)')}
	<!-- A finished scene folds to the line it was ended with (the Public Record's), under its
	     title card; one with no line (ended before the line existed) folds as it always has. -->
	{const recordLine = $derived(plan ? '' : sceneRecordLine(item.endPost))}
	{const foldedToLine = $derived(!live && !isExpanded && recordLine !== '')}
	<div
		class={[
			'scene-group span',
			{
				'plan-scene': item.resolvingPost != null,
				disclosure: !live,
				'has-body': (isExpanded && !live) || foldedToLine,
			},
		]}
	>
		<!-- A plan-scene folds its resolution span in rather than nesting two
		     containers (hierarchy-plan S3): the header is the plan's (its mark,
		     name, preparer, status) and the scene's own banner becomes the first
		     line under the rule. The four plan types that stage a scene arrive
		     here; every other plan's resolution is the plain span below. -->
		<SpanHeader
			class="scene-header"
			data-post-id={item.startPost?.id}
			data-scene-id={item.sceneID}
			family={plan ? planMarkFamily(plan.planType) : 'scene'}
			markColor={plan ? undefined : focusColor}
			title={plan && item.resolvingPost
				? planHeaderName(plan.planType, item.resolvingPost.body)
				: data?.location
					? data.location
					: banner}
			eyebrow={!plan && data?.location ? data.time_label : ''}
			placeIsAsset={data?.location_is_asset ?? false}
			preparer={plan?.preparer}
			status={plan ? resolutionStatus(item.outcome, plan.planType) : live ? { word: 'Live', tone: 'neutral' } : null}
			expanded={isExpanded}
			locked={live}
			unread={item.unreadCount > 0}
			aria-controls={isExpanded && !live ? `span-body-scene-${item.sceneID}` : undefined}
			onclick={onToggle}
		/>
		{#if foldedToLine}
			<p class="scene-summary">
				{recordLine}{#if item.messageCount > 0}{' '}<span class="scene-count">
						{`· ${item.messageCount} ${item.messageCount === 1 ? 'message' : 'messages'}`}
					</span>{/if}
			</p>
		{/if}
		{#if !foldedToLine && (plan || data?.situation || data?.prompt || (data && data.participants.length > 0) || isExpanded || item.outcomePost)}
			<div class="span-body" id={`span-body-scene-${item.sceneID}`}>
				{#if plan && item.resolvingPost}
					<div class="scene-banner" data-post-id={item.resolvingPost.id} data-code={item.resolvingPost.system_code}>
						<span class="scene-banner-mark" style:color={focusColor} aria-hidden="true">
							<LogMark family="scene" />
						</span>
						<span>{banner}</span>
					</div>
				{/if}
				<!-- The situation is the scene's first words: no speaker, no mark. It is drawn
				     here and nowhere else, from the one scene.started post. A scene from before
				     it was asked for has none, and keeps the prompt it was stored with, which is
				     where it was always drawn. -->
				{#if data?.situation}
					<p class="scene-opening">{data.situation}</p>
				{:else if data?.prompt}
					<p class="scene-prompt">{data.prompt}</p>
				{/if}
				{#if data && data.participants.length > 0}
					<p class="scene-participants">
						With {#each data.participants as name, i (i)}{#if i > 0}{i === data.participants.length - 1
									? ' and '
									: ', '}{/if}<AssetName {name} id={data.participantIDs[i]} />{/each}
					</p>
				{/if}
				{#if isExpanded}
					{#each item.items as inner (inner.key)}
						{@render feedEntry(inner, true)}
					{/each}
				{/if}
				{#if item.outcomePost}
					<!-- Always shown, folded or not: chronologically it precedes the
					     "the scene ends" line (EmitPlanResolved writes it before
					     closePlanSceneIfAny), but it reads as the span's result. -->
					{@render planOutcome(item.outcomePost)}
				{/if}
			</div>
		{/if}
	</div>
{:else}
	{const plan = $derived(planInfo)}
	<div class={['plan-group span disclosure', { 'has-body': isExpanded && item.items.length > 0 }]}>
		<!-- Unlike a live scene (which the server confirms is still running, and
		     so locks open), an open span may equally mean the window was truncated
		     before the terminal post — so it stays foldable. It carries a caret
		     only when there is something inside to fold; the outcome line sits
		     outside the fold. -->
		<SpanHeader
			class="scene-header plan-header"
			data-post-id={item.resolvingPost.id}
			data-code={item.resolvingPost.system_code}
			data-plan-id={item.planID}
			family={planMarkFamily(plan.planType)}
			title={planHeaderName(plan.planType, item.resolvingPost.body)}
			preparer={plan.preparer}
			status={resolutionStatus(item.outcome, plan.planType)}
			expanded={isExpanded}
			caret={item.items.length > 0}
			unread={item.unreadCount > 0}
			aria-controls={isExpanded && item.items.length > 0 ? `span-body-plan-${item.planID}` : undefined}
			onclick={onToggle}
		/>
		{#if (isExpanded && item.items.length > 0) || item.outcomePost}
			<div class="span-body" id={`span-body-plan-${item.planID}`}>
				{#if isExpanded}
					{#each item.items as inner (inner.key)}
						{@render feedEntry(inner, inScene)}
					{/each}
				{/if}
				{#if item.outcomePost}
					{@render planOutcome(item.outcomePost)}
				{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	/* ── Folding spans: a plan's resolution, or a scene ───────────────────────
	   A span's header (SpanHeader) is the only thing in it that is pressed. Its
	   lines sit indented behind a thin rule: no card, no fill, no second border.
	   The rule is the --color-border hairline and starts under the header's mark,
	   so it reads as hanging from it. A plan that stages a scene folds into the
	   scene's container, so the two share this. */
	.span {
		display: flex;
		flex-direction: column;
	}

	/* An open span is a disclosure (tapRow.css): the line under the header moves
	   to the foot of the span, so the line marks where the open lines end. The
	   body's hanging rule runs down to it and meets it, so the body takes the
	   foot's breathing room as its own padding rather than leaving a gap. */
	.span.has-body {
		border-bottom: 1px solid var(--color-border);
	}
	.span.has-body > .span-body {
		padding-bottom: var(--space-3);
	}

	.span-body {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-left: var(--space-2);
		padding: var(--space-3) 0 var(--space-1) var(--space-3);
		border-left: 1px solid var(--color-border);
	}

	.scene-banner {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-small);
		color: var(--color-text);
	}
	.scene-banner-mark {
		display: flex;
		flex: none;
		width: 16px;
		height: 16px;
		color: var(--color-text-faint);
	}

	.scene-prompt {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
	}

	/* The situation: the scene's first words, in the story's own size and nothing
	   else (no byline, no mark). */
	.scene-opening {
		margin: 0;
		font-size: var(--text-body);
		line-height: 1.6;
		color: var(--color-text);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	/* A finished scene's record line, folded under its header and lined up with the
	   header's title (past its 16px mark and the gap after it). */
	.scene-summary {
		margin: 0 0 0 calc(var(--space-4) + var(--space-2));
		padding-bottom: var(--space-3);
		font-size: var(--text-small);
		line-height: 1.45;
		color: var(--color-text-secondary);
		overflow-wrap: anywhere;
	}

	.scene-count {
		color: var(--color-text-faint);
		white-space: nowrap;
	}

	.scene-participants {
		margin: 0;
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}

	/* The sentence behind the header's status word: what the plan did, and what
	   comes next and who acts. An ordinary line under the rule, in the log's
	   register. */
	.plan-outcome {
		font-size: var(--text-small);
		color: var(--color-text-secondary);
	}
</style>
