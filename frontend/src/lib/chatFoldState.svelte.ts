// chatFoldState.svelte.ts — what is folded and what is open in the chat feed: a scene's or a plan's
// span, and a Prologue claim's row. Kept in memory, for this visit to the table.

import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { ChatPost, Scene } from '#lib/api/index.js';
import type { FeedItem, PlanGroupItem, SceneGroupItem } from '#lib/chatFeed.js';
import { standInID } from '#lib/chatUnsent.js';

interface Sources {
	/** The scene running now, whose span can't be folded. */
	activeScene: () => Scene | null;
	/** What the feed draws. */
	items: () => FeedItem[];
	/** The list and your own posts it doesn't have yet. */
	allPosts: () => ChatPost[];
}

/** Call during component setup: it declares an effect. */
export function useChatFolds({ activeScene, items, allPosts }: Sources) {
	// ── Scene containers (Phase 4c) ────────────────────────────────────────────
	// Expansion is in-memory only (per session, per the plan) — a plain map of
	// explicit user overrides, keyed by scene id. Absent an override, a group
	// defaults to expanded while open (still active, or the window truncated
	// before its close) or while the unread divider falls inside it, and
	// collapsed once ended and fully read. The game's actual live scene (from
	// `activeScene`, not just "this group has no endPost yet") is always
	// expanded and cannot be collapsed — a truncated-but-really-already-ended
	// group the user hasn't loaded the close for is not locked, just defaulted.
	let sceneExpandOverrides = $state<Record<number, boolean>>({});

	function isSceneLive(group: SceneGroupItem): boolean {
		const scene = activeScene();
		return scene != null && group.sceneID === scene.id;
	}

	// An unsent message is never folded away. None is ever in a Prologue claim, whose lines are all
	// the app's own, so a claim is never held open for one.
	function holdsUnsent(items: FeedItem[]): boolean {
		return items.some((i) =>
			i.kind === 'post' ? i.post.id < 0 : (i.kind === 'scene-group' || i.kind === 'plan-group') && holdsUnsent(i.items),
		);
	}

	function isSceneExpanded(group: SceneGroupItem): boolean {
		if (isSceneLive(group) || holdsUnsent(group.items)) return true;
		const override = sceneExpandOverrides[group.sceneID];
		if (override != null) return override;
		return group.open || group.unreadDividerInside;
	}

	function toggleSceneExpanded(group: SceneGroupItem) {
		// Held open: a tap would show nothing, and store a fold to snap shut later.
		if (isSceneLive(group) || holdsUnsent(group.items)) return;
		sceneExpandOverrides = { ...sceneExpandOverrides, [group.sceneID]: !isSceneExpanded(group) };
	}

	// ── Plan-resolution containers (hierarchy-plan S3) ────────────────────────
	// The plain (no-scene) rendering of a plan-resolution span collapses on
	// exactly the scene rule above, minus the isSceneLive lock: expanded while
	// the span is still open (no terminal post loaded — still resolving, or the
	// window truncated) or while the unread divider sits inside it, collapsed
	// once resolved and read, and an explicit tap always wins. The header and
	// the outcome footer stay visible either way, so a collapsed card still
	// says which plan resolved and how.
	let planExpandOverrides = $state<Record<number, boolean>>({});

	function isPlanExpanded(group: PlanGroupItem): boolean {
		if (holdsUnsent(group.items)) return true;
		const override = planExpandOverrides[group.planID];
		if (override != null) return override;
		return group.open || group.unreadDividerInside;
	}

	function togglePlanExpanded(group: PlanGroupItem) {
		if (holdsUnsent(group.items)) return;
		planExpandOverrides = { ...planExpandOverrides, [group.planID]: !isPlanExpanded(group) };
	}

	// ── Prologue claims ────────────────────────────────────────────────────────
	// A claim is one row, shut until it is tapped, even when it is new, and nothing but a tap opens
	// it (decisions/the-prologues-chat.md): not the unread divider, which goes above it, not a jump,
	// which lands on its row, and not your own send. By the claim's first post id.
	const openClaims = new SvelteSet<number>();

	function toggleClaim(postID: number) {
		if (!openClaims.delete(postID)) openClaims.add(postID);
	}

	// Recursively finds the containers whose *collapsed* contents would hide the
	// given post id — the whole outermost→innermost path, since expanding only
	// one of a nested pair still leaves the target hidden. A post that IS a
	// container's own header/footer (a scene's start post, a plan span's
	// resolving or outcome post) renders whatever the expansion state, so it
	// contributes no entry.
	type ContainerItem = SceneGroupItem | PlanGroupItem;
	function findCollapsingContainers(items: FeedItem[], postID: number): ContainerItem[] {
		for (const item of items) {
			if (item.kind !== 'scene-group' && item.kind !== 'plan-group') continue;
			if (item.kind === 'scene-group' && item.startPost?.id === postID) return [];
			if (item.resolvingPost?.id === postID || item.outcomePost?.id === postID) return [];
			if (containsPostID(item.items, postID)) {
				return [item, ...findCollapsingContainers(item.items, postID)];
			}
		}
		return [];
	}
	function containsPostID(items: FeedItem[], postID: number): boolean {
		return items.some((item) => {
			if (item.kind === 'post') return item.post.id === postID;
			if (item.kind === 'ranking-group' || item.kind === 'claim-group') {
				return item.posts.some((p) => p.id === postID);
			}
			if (item.kind === 'scene-group' || item.kind === 'plan-group') {
				return containsPostID(item.items, postID);
			}
			return false;
		});
	}
	function isContainerExpanded(item: ContainerItem): boolean {
		return item.kind === 'scene-group' ? isSceneExpanded(item) : isPlanExpanded(item);
	}
	function isFolded(item: ContainerItem): boolean {
		return (
			(item.kind === 'scene-group' ? sceneExpandOverrides[item.sceneID] : planExpandOverrides[item.planID]) === false
		);
	}
	function forceExpandContainer(item: ContainerItem) {
		if (item.kind === 'scene-group') {
			sceneExpandOverrides = { ...sceneExpandOverrides, [item.sceneID]: true };
		} else {
			planExpandOverrides = { ...planExpandOverrides, [item.planID]: true };
		}
	}

	// A span you folded opens for your own send, and stays open: folding again as the server takes
	// the message would move it out of sight. By request id, until the feed has drawn it (from a
	// history window it can't yet).
	const toShow = new SvelteSet<string>();
	$effect(() => {
		const drawn = items();
		untrack(() => {
			for (const requestID of toShow) {
				const post = allPosts().find((p) => p.request_id === requestID);
				const postID = post?.id ?? standInID(requestID);
				if (!containsPostID(drawn, postID)) continue;
				findCollapsingContainers(drawn, postID).filter(isFolded).forEach(forceExpandContainer);
				toShow.delete(requestID);
			}
		});
	});

	/** Opens whatever folded span hides a post, so a jump has something to land on. */
	function reveal(postID: number) {
		for (const collapsing of findCollapsingContainers(items(), postID)) {
			if (!isContainerExpanded(collapsing)) forceExpandContainer(collapsing);
		}
	}

	return {
		isSceneLive,
		isSceneExpanded,
		toggleSceneExpanded,
		isPlanExpanded,
		togglePlanExpanded,
		openClaims,
		toggleClaim,
		reveal,
		/** Your own send, by request id: a span you folded opens for it, once the feed has drawn it. */
		showSent: (requestID: string) => toShow.add(requestID),
	};
}
