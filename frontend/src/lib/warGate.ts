// warGate.ts
// Pure derivation of "which Make War panels does the play area owe the player
// right now?", plus the active-war list behind the header chip and drawer.
//
// Extracted from MainEventView.svelte for the same reason waitingOn.ts was:
// this is the routing layer where a server-side gate becomes something a
// player can actually see, and it is exactly where Make War's worst bug lived.
// An outstanding cost of battle has always been a hard row-state gate
// (await_battle_cost, rulebook step 1), but the only UI that could discharge
// it reached the play area through the plan registry — which renders a plan
// only while its status is 'resolving'. The cost of battle falls on every
// LATER row, long after Make War itself resolved, so the player who had to act
// was shown an empty play area and a 32px header chip. The gate was right; the
// surfacing was missing.
//
// Keeping the derivation here, free of runes and fetches, means the mapping
// from row-state kind → visible panel is unit-tested rather than inferred from
// a component's `{#if}` chain.

import type { Plan, RowState, WarStateResponse } from '#lib/api/index.js';
import { parseMakeWarData } from '#lib/plans/resolutionData/make_war.js';

/** Row-state kinds whose gate is a Make War obligation the war panel can
 *  discharge: an unpaid cost of battle, or an unredeemed surrender claim.
 *  Both sit ABOVE plan resolution in ComputeRowState's precedence chain
 *  (priorities 3 and 4), so when either is open the row is blocked on it and
 *  nothing else in the play area can proceed — which is why the panel takes
 *  the play area over rather than sitting below the scene. */
const WAR_GATE_KINDS: ReadonlySet<string> = new Set(['await_battle_cost', 'await_surrender_claim']);

/** What the row is waiting for when the war costs are being settled by a vote, in
 *  the same lower-case grammar as lib/waitingOn.ts's step labels. */
export const PEACE_VOTE_LABEL = 'vote on the peace proposal';

/**
 * Is a war the one the table is waiting on? Only one war owes its cost of battle at a
 * time: the older war pays first, and a younger war that also owes this row waits
 * behind it (`waits_on_older_war`, the server's mwEarlierWarOwesCosts; RULINGS, Make
 * War). So of the wars that owe a cost, at most one is the open step.
 */
function owesNow(w: WarStateResponse): boolean {
	return w.status === 'active' && w.outstanding_costs.length > 0 && !w.waits_on_older_war;
}

/**
 * Whether the viewer's own spoils to take are all in wars other than the ones leaving the page, so that
 * their leaving takes no picker from them and they keep their place (lib/handOff, `keepsPlace`).
 */
export function choosesElsewhere(
	leaving: readonly WarStateResponse[],
	wars: readonly WarStateResponse[],
	viewerID: number | null,
): boolean {
	const mine = (w: WarStateResponse) => w.open_claims.some((c) => c.claimant_id === viewerID);
	const left = new Set(leaving.map((w) => w.war_id));
	return !leaving.some(mine) && wars.some((w) => !left.has(w.war_id) && mine(w));
}

/**
 * The step label to use in place of "pay the cost of battle" when that is not what
 * the table is doing.
 *
 * A war under an open peace proposal waits on its voters, not its payers, but the
 * row state is still `await_battle_cost`, and the label is read off the kind alone,
 * so without this a voter's heading says "Your move", "Pay the cost of battle".
 *
 * Read off the one war that owes now, never the war the row state names: the two are
 * the same war, but this needs no id the row state may not carry.
 */
export function peaceVoteLabel(rowState: RowState | null | undefined, wars: WarStateResponse[]): string | null {
	if (rowState?.kind !== 'await_battle_cost') return null;
	const owing = wars.find(owesNow);
	return owing?.open_proposal != null ? PEACE_VOTE_LABEL : null;
}

/**
 * Which war's sheet stays open when the live wars change. The one that was open,
 * if its war is still live; otherwise none. The caller stores the result, so a war
 * that drops out of the list (it ended) closes its sheet for good: a later good
 * list that holds the same war must not open it again unasked. A read of the list
 * that fails never reaches here: the page keeps the last list that loaded.
 */
export function keepOpenWar(openID: number | null, livePlanIDs: readonly number[]): number | null {
	return openID != null && livePlanIDs.includes(openID) ? openID : null;
}

/**
 * Does a war panel in the play-area takeover need the war's name above it? Not when
 * one band sits over one panel and already names it. Yes when two wars have a claim open
 * at once (each panel must say which) or when the war has no band (it has just ended and
 * left a surrender claim).
 */
export function nameWarInTakeover(
	planID: number,
	takeoverPlanIDs: readonly number[],
	bandPlanIDs: ReadonlySet<number>,
): boolean {
	return takeoverPlanIDs.length > 1 || !bandPlanIDs.has(planID);
}

/**
 * One entry per war. The list a client holds should never repeat a war, but a
 * response read mid-surrender once did (the war was in both the "active" and
 * the "ended, claims open" group), and a repeat is not harmless: the play area
 * renders each war's plan in a keyed {#each}, and a duplicate key throws,
 * which trips the page's error boundary and freezes the whole table region —
 * the open step's heading included — until a reload. Where a war repeats, the later
 * entry wins: it was read later, so it is the fresher of the two.
 */
export function dedupeWars(wars: WarStateResponse[]): WarStateResponse[] {
	const byPlan = new Map<number, WarStateResponse>();
	for (const w of wars) byPlan.set(w.origin_plan_id, w);
	return [...byPlan.values()];
}

/**
 * Do these wars hold what this row state names, so that the war's panel can be drawn from them? The cost
 * of battle names the war that owes it now; a claim is named by its id. Any other row state asks nothing
 * of the wars. The hand-off gate asks this of a row state about to be applied (lib/handOff.ts, `readAhead`),
 * and reads the wars first when the answer is no: the row state falls on a row after the war's own, where
 * the list on the page, read before, knows nothing of the cost or the claim.
 */
export function warsDraw(rowState: RowState, wars: readonly WarStateResponse[]): boolean {
	if (rowState.kind === 'await_surrender_claim') {
		return wars.some((w) => w.open_claims.some((c) => c.id === rowState.claim_id));
	}
	if (rowState.kind === 'await_battle_cost') {
		return wars.some((w) => w.war_id === rowState.war_id && owesNow(w));
	}
	return true;
}

/**
 * Is `a` a later read of the same war than `b`? Compared by what only moves one way, in the order it can
 * change: the game's row, then the war having ended, then the costs paid this row (only added to within a
 * row). One that is higher in the first of these that differs is the later of the two. Where they agree
 * (a peace vote, a join) nothing here can tell, and the answer is no.
 *
 * The claims still open come last, as a tiebreak, and are NOT sure: they are taken from as they are
 * taken, but they can also open while the war is still active (a surrender with other sides left, which
 * is a paid cost too, so the costs decide that case first), and they can rise at the same cost count:
 * the server hides a claim on a player with no assets left (`mwFulfillableSurrenderClaims`), and it
 * returns if they gain one (a conscripted main character). An older read can then look the later of the
 * two. The answer is still right in that case: the panel's own read, sent after the swap, corrects it.
 *
 * Two copies of a war come from separate reads, and either can be the older: the page's list of wars, read
 * with the row state, and the panel's own read, which may still be on its way when the step moves.
 */
export function warIsLater(a: WarStateResponse, b: WarStateResponse): boolean {
	const progress = (w: WarStateResponse) => [
		w.current_row,
		w.status === 'ended' ? 1 : 0,
		w.battle_costs.length,
		-w.open_claims.length,
	];
	const [pa, pb] = [progress(a), progress(b)];
	for (let i = 0; i < pa.length; i++) {
		if (pa[i] !== pb[i]) return pa[i] > pb[i];
	}
	return false;
}

/**
 * A war as the screen has it, for the hand-off gate to judge a read that ends it: the claims its own panel
 * holds, and those the page's list of wars holds for it. They can differ. The panel reads its war on
 * mounting, the page reads the list on loading, and a take that lands between the two leaves the panel
 * without the claim while the row state read before it still names it. A read that then ends the war
 * would not be held for that row state (lib/handOff, `holds`), and the war's area would be drawn bare
 * until the row state came. Neither list is fresher in the claims it has lost, so the claims are joined.
 */
export function warOnScreen(
	war: WarStateResponse,
	pageWars: readonly WarStateResponse[] | undefined,
): Pick<WarStateResponse, 'war_id' | 'open_claims'> {
	const own = war.open_claims;
	const page = pageWars?.find((w) => w.war_id === war.war_id)?.open_claims ?? [];
	return { war_id: war.war_id, open_claims: [...own, ...page.filter((c) => !own.some((o) => o.id === c.id))] };
}

/** Is the row currently blocked on a Make War obligation? */
export function warGateActive(rowState: RowState | null | undefined): boolean {
	return rowState != null && WAR_GATE_KINDS.has(rowState.kind);
}

/**
 * The Make War plans whose panels the play area must show while a war gate is
 * open — one per war that owes something now: the older war's cost, and each open claim.
 *
 * Driven off the war state rather than `rowState.war_id` alone: the row state
 * carries no war id at all for await_surrender_claim, and several wars can have a
 * surrender claim open. A cost of battle is owed by one war at a time, the older
 * (a younger war that owes waits behind it and is not surfaced), but every open
 * claim is.
 *
 * Returns [] when no gate is open, and also while `wars` is still in flight —
 * the caller then renders its normal play area, which is already gated and
 * carries the open step's heading and who-line, rather than a placeholder.
 */
export function warGatePlans(rowState: RowState | null | undefined, wars: WarStateResponse[], plans: Plan[]): Plan[] {
	if (!warGateActive(rowState)) return [];
	const out: Plan[] = [];
	for (const w of wars) {
		// An ended war owes no cost of battle, but a surrender that emptied a
		// side ends the war in the same call that opens its claims, and those
		// claims still gate the row. The server lists such a war (and only
		// while a claim is open) precisely so this can surface it.
		// A war waiting behind an older one owes nothing yet (owesNow).
		if (!owesNow(w) && w.open_claims.length === 0) continue;
		const plan = plans.find((p) => p.id === w.origin_plan_id);
		// Never the same plan twice, whatever `wars` holds: the caller keys its
		// {#each} on the plan id (see dedupeWars for what a repeat costs).
		if (plan && !out.includes(plan)) out.push(plan);
	}
	return out;
}

/**
 * The Make War plans the header chip counts and the war drawer lists.
 *
 * `wars` is the game's active wars plus any ended war still owing a surrender
 * claim (listWars), so a plan with no active entry there has no live war and
 * drops out. The old filter asked whether the war had ended AND the plan had
 * resolved, which an ended war could never satisfy — it wasn't in the list to
 * be inspected — so a finished war counted forever, and the drawer it opened
 * was empty, because the panel inside hides itself once the war ends. An ended
 * war that is listed only for its claim is not a war under way: the play-area
 * takeover owns it.
 *
 * A plan with no row is still mid delay-reveal; that panel takes over the play
 * area on its own, so it is not drawer business.
 */
export function activeWarPlans(plans: Plan[], wars: WarStateResponse[]): Plan[] {
	const liveWarPlanIDs = new Set(wars.filter((w) => w.status === 'active').map((w) => w.origin_plan_id));
	return plans.filter(
		(p) => p.plan_type === 'make_war' && p.status !== 'cancelled' && p.row_number != null && liveWarPlanIDs.has(p.id),
	);
}

/**
 * Should the Make War panel render nothing? Yes once the plan has resolved and
 * the war has ended — unless a surrender claim is still open. A surrender that
 * empties a side ends the war in the same call that opens its claims, and the
 * claims keep the row gated, so the panel is the only place they can be taken.
 *
 * Lives here, not inline in the component: the war arrives through an
 * onMount fetch the server renderer never runs, so a component test can't put
 * the panel in this state, and the one-line condition was the whole bug.
 */
export function warPanelHidden(plan: Plan | null | undefined, war: WarStateResponse | null): boolean {
	return (
		plan != null && plan.status === 'resolved' && war != null && war.status === 'ended' && war.open_claims.length === 0
	);
}

/**
 * Can this Make War plan have a war row yet? Only once its `resolution_data`
 * carries the war's id: preparing the plan creates the war and writes the id in
 * one step (OnPrepare). Asking before that gets a 404 from `war-state`, which the
 * panel treats as "no war yet" but the browser prints as a console error.
 *
 * Kept off the response's shape on purpose: answering 200 with an empty body
 * instead would be read by a tab left open across a deploy as a war.
 */
export function warCanExist(plan: Plan | null | undefined): boolean {
	return parseMakeWarData(plan).war_id != null;
}
