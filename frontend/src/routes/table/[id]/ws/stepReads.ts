// The reads of the plans and the scene. Their answers can take the step on screen away, so they go
// through `ctx.landRead` (#lib/sync/handOff), and an older answer is never put over a newer one.

import { listPlans, getPlan, getActiveScene } from '#lib/api/index.js';
import type { Plan, Scene, ScenePeerView } from '#lib/api/index.js';
import { backoffRetry, type BackoffRetry } from '#lib/sync/backoffRetry.js';
import type { WSContext } from './context.js';

/** The list with `plan` in its place, or added: a plan born resolving has no plan.prepared on this page. */
export function withPlan(plans: Plan[], plan: Plan): Plan[] {
	return plans.some((p) => p.id === plan.id) ? plans.map((p) => (p.id === plan.id ? plan : p)) : [...plans, plan];
}

// Latest-wins guard for single-plan refetches. A fetch answers with the plan as
// it stood when the server read it, but the response can land after a later WS
// event already patched the plan (or after a newer fetch) — and writing it back
// would roll the plan backwards. A duel that settles itself fires a burst of
// plan events within milliseconds, so a `resolving` snapshot used to overwrite
// the `plan.resolved` patch and leave the finished panel on screen until a
// reload. Every fetch, and every WS patch that carries plan state, takes a new
// sequence number; a response only applies if it still holds the latest one.
const planSeq = new Map<number, number>();
export function nextPlanSeq(planID: number): number {
	const seq = (planSeq.get(planID) ?? 0) + 1;
	planSeq.set(planID, seq);
	return seq;
}

export function refreshPlan(ctx: WSContext, planID: number) {
	const seq = nextPlanSeq(planID);
	getPlan(planID)
		.then((detail) => {
			if (planSeq.get(planID) !== seq) return;
			const patched = () => withPlan(ctx.plans, detail.plan);
			ctx.landRead({
				plans: patched(),
				// Asked again: it may have waited, and something newer spoken for the plan since.
				apply: () => {
					if (planSeq.get(planID) === seq) ctx.plans = patched();
				},
			});
		})
		.catch(() => {
			// Nothing waits on a read that something newer has spoken for.
			if (planSeq.get(planID) !== seq) return;
			// A dropped single-plan refetch would otherwise leave this client stuck
			// on stale plan state — e.g. a resolved take-consent that never advances
			// to "hide source" until a manual page refresh. Fall back to a full
			// plans reload (the same path a manual refresh takes) so we self-heal.
			refreshAllPlans(ctx);
		});
}

// The same guard for the whole list: an older list must not land over a newer one.
let planListSent = 0;
let planListApplied = 0;

/** The list as read, except for the plans something newer has spoken for since it was asked for. */
function mergePlans(current: Plan[], read: Plan[], since: ReadonlyMap<number, number>): Plan[] {
	const newer = (p: Plan) => planSeq.get(p.id) !== since.get(p.id);
	const merged = read.map((p) => (newer(p) ? (current.find((c) => c.id === p.id) ?? p) : p));
	// A plan the socket added after the read was sent is not in it.
	return [...merged, ...current.filter((c) => newer(c) && !read.some((p) => p.id === c.id))];
}

/**
 * Reads the plan list and resolves to the step that puts it on the page, so a caller with other
 * reads of its own can write them all in one go. Rejects if the read fails.
 */
export async function readPlans(ctx: WSContext): Promise<() => void> {
	const sent = ++planListSent;
	const since = new Map(planSeq);
	const { plans } = await listPlans(ctx.gameID);
	return () => {
		const merged = () => mergePlans(ctx.plans, plans, since);
		if (sent < planListApplied) return;
		ctx.landRead({
			plans: merged(),
			apply: () => {
				if (sent < planListApplied) return;
				planListApplied = sent;
				ctx.plans = merged();
			},
		});
	};
}

// Latest-wins for the scene: a read sent before the scene ended or started must not undo it.
let sceneSeq = 0;

/** The socket has spoken for the scene: a read still out is dropped. */
export function nextSceneSeq() {
	sceneSeq++;
}

// The newest read sent has dropped every answer asked before it, so when it fails nothing else is coming:
// it is asked again by itself, more slowly each time, until one lands. Not the whole table's job: the rest
// of a load stands without the scene, and failing the load on it would reload the table for as long as this
// one read failed.
const sceneRetries = new WeakMap<WSContext, BackoffRetry>();
function sceneRetry(ctx: WSContext): BackoffRetry {
	let retry = sceneRetries.get(ctx);
	if (!retry) {
		retry = backoffRetry(() => void readActiveScene(ctx));
		sceneRetries.set(ctx, retry);
	}
	return retry;
}

/** The page is going: ask for nothing more. */
export function stopReadRetries(ctx: WSContext): void {
	sceneRetry(ctx).destroy();
}

/** Reads the scene in play and puts it on the page. A read that fails leaves the screen alone, and
 *  is asked again. */
export async function readActiveScene(ctx: WSContext): Promise<void> {
	const seq = ++sceneSeq;
	const data = await getActiveScene(ctx.gameID).catch(() => null);
	if (seq !== sceneSeq) return;
	if (!data) {
		sceneRetry(ctx).failed();
		return;
	}
	sceneRetry(ctx).succeeded();
	ctx.landRead({
		turnSceneID: data.scene?.kind === 'turn' ? data.scene.id : null,
		apply: () => {
			if (seq !== sceneSeq) return;
			ctx.activeScene = data.scene;
			ctx.activeScenePeers = data.peers;
		},
	});
}

/**
 * The page's resync reads the plans and the scene itself: call this as its reads go out. Every read
 * sent before is older than what they will say, and is dropped. The returned step writes their answer
 * and then applies whatever is still waiting, in one frame. A read sent since is newer than the
 * resync's: whether it has landed, is waiting or is still out, it stands. A `scene` of null is a read
 * that failed: it leaves the screen's, and is asked again.
 */
export function startResync(ctx: WSContext, flush: () => void) {
	const sent = ++planListSent;
	planListApplied = sent;
	for (const planID of planSeq.keys()) nextPlanSeq(planID);
	const since = new Map(planSeq);
	const sceneAsked = ++sceneSeq;
	return (plans: Plan[], scene: { scene: Scene | null; peers: ScenePeerView[] } | null) => {
		if (planListApplied === sent) ctx.plans = mergePlans(ctx.plans, plans, since);
		if (sceneAsked === sceneSeq) {
			if (scene) {
				ctx.activeScene = scene.scene;
				ctx.activeScenePeers = scene.peers;
				sceneRetry(ctx).succeeded();
			} else {
				sceneRetry(ctx).failed();
			}
		}
		flush();
	};
}

export function refreshAllPlans(ctx: WSContext) {
	readPlans(ctx)
		.then((land) => land())
		// The last thing that would have brought the plan up to date: load the table.
		.catch(() => void ctx.loadGameState());
}
