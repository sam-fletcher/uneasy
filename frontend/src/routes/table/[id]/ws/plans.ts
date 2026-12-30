// The plans: preparing, resolving and every step between. War events that name no plan are in
// ./war.ts.

import { EventTypes } from '#lib/sync/ws.js';
import type { Plan, PreparePlanDraft } from '#lib/api/index.js';
import { fileDraft } from '#lib/plans/turnDraft.js';
import type { WSContext, Handler, Handlers } from './context.js';
import { refreshPlanTokens, refreshProjectedRankings } from './reads.js';
import { nextPlanSeq, refreshPlan, withPlan } from './stepReads.js';
import { dropRollFetchOfPlan, fetchRoll, refreshBankedDice, supersedeRollFetch } from './rollReads.js';
import { refetchSecrets } from './assets.js';

const rereadPlanAndAnnounce: Handler = (ctx, msg) => {
	const { plan_id } = msg.payload as { plan_id: number };
	refreshPlan(ctx, plan_id);
	window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
};

const announceReveal: Handler = (_ctx, msg) => {
	// Reveal widgets subscribe to these directly; no plan ID in payload.
	window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
};

export const planHandlers = {
	[EventTypes.PreparePlanDraft](ctx, msg) {
		ctx.preparePlanDraft = fileDraft(msg.payload as PreparePlanDraft, ctx.recordRows);
	},
	[EventTypes.PlanPrepared](ctx, msg) {
		const prepared = msg.payload.plan as Plan;
		nextPlanSeq(prepared.id);
		const idx = ctx.plans.findIndex((p) => p.id === prepared.id);
		ctx.plans = idx >= 0 ? ctx.plans.map((p) => (p.id === prepared.id ? prepared : p)) : [...ctx.plans, prepared];
		// Mirror the plan onto the public record so its chip appears
		// without a full reload. row_number is null while a variable-delay
		// plan awaits its reveal; this event re-broadcasts once the real
		// row is assigned (see upsertPlanIntoRecord).
		upsertPlanIntoRecord(ctx, prepared);
		// Preparing places a token; refresh the pips for every viewer.
		refreshPlanTokens(ctx);
		// The token moves the board the next update leaves.
		refreshProjectedRankings(ctx);
		// A secret Spread Rumors prep stashes the rumor text as a hidden
		// Secret on the preparer's asset (not broadcast, to avoid leaking the
		// text). Refetch visible secrets so the preparer sees their new note;
		// the per-viewer endpoint keeps it hidden from everyone else.
		if (prepared.plan_type === 'spread_rumors') refetchSecrets(ctx);
		// Plan was committed; clear the highlight broadcast.
		ctx.preparePlanDraft = null;
	},
	// demand.prepared is the one event in the plan_id group below whose payload
	// is a whole plan ({ plan }), not { plan_id }: reading plan_id fetched
	// /api/plans/undefined. Both senders (an ordinary demand's OnPrepare and the
	// counter-demand synthesis) also send plan.prepared with the same plan, which
	// puts it on screen, so this only announces itself on window.
	[EventTypes.DemandPrepared](_ctx, msg) {
		window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
	},
	[EventTypes.PlanResolving](ctx, msg) {
		const resolving = msg.payload.plan as Plan;
		nextPlanSeq(resolving.id);
		// A plan born resolving (a festivity's duel, a counter-propaganda) has no
		// plan.prepared on this page, so the list does not hold it yet: add it, as
		// PlanPrepared does, so the festivity panel can read the duel's status once
		// it resolves. This fixes only the list. The counter's missing record line
		// was the fault that lasted: the record is fed by the plan.resolving event.
		ctx.plans = withPlan(ctx.plans, resolving);
		upsertPlanIntoRecord(ctx, resolving);
	},
	[EventTypes.PlanResolved](ctx, msg) {
		const { plan_id, result } = msg.payload as { plan_id: number; result: string };
		// Drop any refetch still in flight — it predates this event — and
		// take a fresh snapshot, since the patch below only knows the status.
		refreshPlan(ctx, plan_id);
		// A plan that fell through (a war's delay reveal landing past the record)
		// gives its token back, so the next update's board moves again. Any
		// other result leaves the tokens as they were.
		if (result === 'cancelled') refreshProjectedRankings(ctx);
		// The backend stores status 'resolved' (MarkPlanResolved); mirror
		// that exactly so live state matches a reload and every 'resolved'
		// check across the UI (chip styling, scene prompts, demand/war
		// filters) fires.
		const patch = (p: Plan): Plan =>
			p.id === plan_id ? { ...p, status: 'resolved', result: result as Plan['result'] } : p;
		ctx.plans = ctx.plans.map(patch);
		ctx.recordRows = ctx.recordRows.map((row) => {
			if (!row.plans.some((p) => p.id === plan_id)) return row;
			return { ...row, plans: row.plans.map(patch) };
		});
		// The plan's dice roll is kept visible through the resolving sub-flow
		// so the make/mar option picker can read its outcome. Once the plan
		// leaves 'resolving', that roll is done — clear it so the resolved
		// roll panel doesn't linger. This mirrors GetActiveRollForGame, which
		// stops returning the roll the moment its plan is no longer resolving
		// (so a reload already drops it); without this, the live view kept the
		// panel up until the next reload (most visible on Chronicle Histories,
		// whose long multi-step resolution invites frequent reloads).
		dropRollFetchOfPlan(ctx, plan_id);
		if (ctx.activeRoll && ctx.activeRoll.plan_id === plan_id) {
			ctx.activeRoll = null;
			ctx.activeRollDice = [];
			ctx.activeRollVotes = [];
			ctx.activeRollParticipants = [];
		}
	},
	[EventTypes.PlanUpdated](ctx, msg) {
		// The server's catch-all: this plan's stored state changed in a
		// request, whichever route made it. It carries the plan's row (every
		// player at the table may read one whole), so the new step is drawn in
		// the frame that brings its row state. Without a row, a newer read of
		// this plan was started on the server, so this page reads it itself.
		const { plan_id, plan } = msg.payload as { plan_id: number; plan?: Plan };
		if (!plan) {
			refreshPlan(ctx, plan_id);
			return;
		}
		// Written here and not through `landRead`: this runs inside the frame's apply, where a write
		// held for the row state is not let go by the one later in the same frame (lib/sync/handOff). It would
		// wait out the cap, with every later frame behind it. The new sequence number drops the reads
		// still out for this plan, which the messages before this one in the frame started.
		nextPlanSeq(plan_id);
		ctx.plans = withPlan(ctx.plans, plan);
	},
	[EventTypes.LiaisePhaseChanged]: rereadPlanAndAnnounce,
	[EventTypes.LiaiseChoicesRevealed]: rereadPlanAndAnnounce,
	[EventTypes.LiaiseKeepSecretSubmitted]: rereadPlanAndAnnounce,
	[EventTypes.DuelChampionElected]: rereadPlanAndAnnounce,
	[EventTypes.PlanChoiceApplied]: rereadPlanAndAnnounce,
	[EventTypes.DuelStakesSelected]: rereadPlanAndAnnounce,
	[EventTypes.DuelBoutDeclared]: rereadPlanAndAnnounce,
	[EventTypes.DuelBoutResolved]: rereadPlanAndAnnounce,
	[EventTypes.DuelBoutsComplete]: rereadPlanAndAnnounce,
	[EventTypes.FestivityGuestRolled]: rereadPlanAndAnnounce,
	[EventTypes.FestivityGuestChose]: rereadPlanAndAnnounce,
	[EventTypes.FestivityHostChose]: rereadPlanAndAnnounce,
	[EventTypes.FestivityInsistHostMar]: rereadPlanAndAnnounce,
	[EventTypes.FestivityUpdated]: rereadPlanAndAnnounce,
	[EventTypes.FestivityChallengeIssued]: rereadPlanAndAnnounce,
	[EventTypes.FestivityChallengeDeclined]: rereadPlanAndAnnounce,
	[EventTypes.FestivityDuelTriggered]: rereadPlanAndAnnounce,
	[EventTypes.WarDeclared]: rereadPlanAndAnnounce,
	[EventTypes.DemandResolved]: rereadPlanAndAnnounce,
	[EventTypes.DemandDraftPick]: rereadPlanAndAnnounce,
	[EventTypes.DemandCounterPending]: rereadPlanAndAnnounce,
	[EventTypes.DemandCounterPlaced]: rereadPlanAndAnnounce,
	[EventTypes.DemandRetargeted]: rereadPlanAndAnnounce,
	[EventTypes.RumorTakeConsentRequested]: rereadPlanAndAnnounce,
	[EventTypes.RumorTakeConsentResolved]: rereadPlanAndAnnounce,
	[EventTypes.DecreeCouncilDeclined]: rereadPlanAndAnnounce,
	[EventTypes.DecreeDebateStarted]: rereadPlanAndAnnounce,
	[EventTypes.DecreeCouncilJoined](ctx, msg) {
		const { plan_id } = msg.payload as { plan_id: number };
		refreshPlan(ctx, plan_id);
		// Joining the council mints an ephemeral 'decree' banked die for the
		// roll. Refresh the unspent-banked list so the +1 die shows up the
		// moment the roll opens, rather than only after a manual page refresh.
		refreshBankedDice(ctx);
		window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
	},
	[EventTypes.DemandLeverageSet](ctx, msg) {
		// Adds dice to the target plan's open roll without going through
		// RollLeverageAdded; refresh dice if it's the active roll.
		const { plan_id, roll_id } = msg.payload as { plan_id: number; roll_id: number };
		// Through the roll fetch guard: a bare getRoll here let a late answer
		// overwrite the dice roll.resolved had just installed.
		if (ctx.activeRoll && ctx.activeRoll.id === roll_id) {
			fetchRoll(ctx, ctx.activeRoll);
		} else {
			supersedeRollFetch(ctx, roll_id);
		}
		refreshPlan(ctx, plan_id);
		window.dispatchEvent(new CustomEvent(`uneasy:${msg.type}`, { detail: msg.payload }));
	},
	[EventTypes.RevealSubmitted]: announceReveal,
	[EventTypes.RevealComplete]: announceReveal,
} satisfies Handlers;

/**
 * Mirror a plan onto the public record's per-row plan list so its chip
 * appears/updates without a full reload. `row_number` is null while a
 * variable-delay plan (Make War / Clandestinely Liaise) awaits its delay
 * reveal; the reveal closing assigns the real row and re-broadcasts the plan,
 * so we upsert into the assigned row and drop any stale copy from another row.
 */
function upsertPlanIntoRecord(ctx: WSContext, plan: Plan) {
	if (plan.row_number == null) return;
	const targetRow = plan.row_number;
	ctx.recordRows = ctx.recordRows.map((row) => {
		const without = row.plans.filter((p) => p.id !== plan.id);
		if (row.row_number === targetRow) {
			// Insert by row_order so the live record matches resolution order
			// (and a reload, which sorts by row_order). Appending instead would
			// show plans in arrival order — e.g. a Make Demands plan slotted in
			// before its target, or a delay-reveal war landing on a busy row,
			// would display out of sequence until the next full reload.
			return { ...row, plans: [...without, plan].sort((a, b) => a.row_order - b.row_order) };
		}
		// Leave untouched rows referentially stable to avoid needless rerenders.
		return without.length === row.plans.length ? row : { ...row, plans: without };
	});
}
