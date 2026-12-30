// recordJumps.svelte.ts — the table page's ways from the Public Record and the play area into the
// chat: what ChatPanel is asked to scroll to or compose.

import type { LateArrival, Plan } from '#lib/api/index.js';
import type { ChatFeedContext } from '#lib/chat/chatFeed.js';
import { RecordJump } from './recordJump.svelte.js';

export interface RecordJumpsDeps {
	feed: ChatFeedContext;
	/** On a phone the chat is a tab of its own. */
	phone: () => boolean;
	showChat: () => void;
}

export function createRecordJumps(deps: RecordJumpsDeps) {
	// Tapping a plan or scene line in the Public Record, or a round or act pip,
	// resolves the anchoring system post (Chat Overhaul Phase 2e: for a line the
	// loaded window first, cheap; then the Phase 1d anchor endpoint) and pushes a request to ChatPanel,
	// which scrolls there (on a phone, jumpTo switches to the Chat tab first). If the
	// anchor wasn't already loaded, this also switches the feed into history
	// mode via an around-fetch — ChatPanel's "Return to now" button gets the
	// player back to the live tail afterward. #lib/record/recordJump makes the jump,
	// and holds what to say in the record when it fails.
	let chatJumpRequest = $state<{ postID: number; key: number } | null>(null);
	let jumpKey = 0;
	function jumpTo(postID: number) {
		// On a phone the chat is another tab, so go there; in columns it is
		// already beside the record and just scrolls.
		if (deps.phone()) deps.showChat();
		chatJumpRequest = { postID, key: ++jumpKey };
	}
	// The play area's way into the chat, during a scene.
	let chatComposeRequest = $state<{ claim: boolean; key: number } | null>(null);
	function openChat(claim: boolean) {
		if (deps.phone()) deps.showChat();
		chatComposeRequest = { claim, key: ++jumpKey };
	}
	const recordJump = new RecordJump(deps.feed, jumpTo);
	function jumpToPlan(planID: number, status: Plan['status']) {
		// A plan chip lives at the plan's *resolution* row (plan.RowNumber), not
		// the row it was prepared on (prepared_at_row, which the record never
		// surfaces), so anything past 'pending' should land on the resolution —
		// which is also the plan-resolution container's opening post, so the
		// jump lands on a card header rather than mid-card
		// (adr/CHAT_VISUAL_HIERARCHY_PLAN.md S3). A pending plan has no
		// plan.resolving post yet; plan.prepared is all there is to jump to.
		const code = status === 'pending' ? 'plan.prepared' : 'plan.resolving';
		void recordJump.to({ code, planID }, `plan:${planID}`); // reports its own failure
	}
	function jumpToScene(rowNumber: number, entryID: number) {
		// SceneEntry doesn't carry scene_id — anchor by row's first scene.started.
		void recordJump.to({ code: 'scene.started', row: rowNumber }, `entry:${entryID}`); // reports its own failure
	}

	function jumpToRound(round: number) {
		void recordJump.to({ prologueRound: round }, `round:${round}`); // reports its own failure
	}
	function jumpToAct(category: string) {
		void recordJump.to({ shakeUpAct: category }, `act:${category}`); // reports its own failure
	}

	function jumpToArrival(arrival: LateArrival) {
		// Both lines carry the introduction's plan id, and it delays one newcomer at most.
		const code = arrival.asset_id == null ? 'arrival.scheduled' : 'arrival.arrived';
		void recordJump.to({ code, planID: arrival.origin_plan_id }, `arrival:${arrival.id}`); // reports its own failure
	}

	return {
		/** The jump's own state: what is waiting, and what went wrong. */
		record: recordJump,
		get request() {
			return chatJumpRequest;
		},
		get composeRequest() {
			return chatComposeRequest;
		},
		openChat,
		toPlan: jumpToPlan,
		toScene: jumpToScene,
		toRound: jumpToRound,
		toAct: jumpToAct,
		toArrival: jumpToArrival,
	};
}
