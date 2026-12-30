// rollNext.ts — the foot of the roll's sheet once the dice are down: "Next, …" and the button
// (DECISIONS "The roll's sheet"; the owner approved the sentences, 2026-12-27, all but the one noted
// in spreadRumors).
//
// "you" and "your" are whoever is looking; everyone else reads the name, as a player slot
// (lib/slotText.ts). Who chooses is planActors' decider, so a Make Demands stand-in is named, never
// the preparer they stand in for, except at a festivity, where it is the guest who rolled.
//
// A sentence is left out once the plan has moved past that step: the button alone then says where
// the player is going. Pure, so every plan is rendered from every seat in a unit test.

import type { Asset, DiceRoll, DiceRollDie, Plan, Ranking } from '#lib/api/index.js';
import {
	breakableAssets,
	choicesCommitted,
	parseResolutionData,
	planActors,
	seekAnswersMarPenalty,
} from '#lib/components/plans/shared.js';
import { spHoldings, spMarCaps } from '#lib/components/plans/propaganda/shared.js';
import { parseChronicleHistoriesData } from '#lib/plans/resolutionData/chronicle_histories.js';
import { parseExchangeCourtiersData } from '#lib/plans/resolutionData/exchange_courtiers.js';
import { miPendingArrivals, parseMakeIntroductionsData } from '#lib/plans/resolutionData/make_introductions.js';
import { parseMakeDemandsData } from '#lib/plans/resolutionData/make_demands.js';
import { parseProposeDecreeData } from '#lib/plans/resolutionData/propose_decree.js';
import { parseSpreadPropagandaData } from '#lib/plans/resolutionData/spread_propaganda.js';
import { parseSpreadRumorsData } from '#lib/plans/resolutionData/spread_rumors.js';
import { FESTIVITY_LABEL } from '#lib/plans/stepLabels/host_festivity.js';
import { playerSlot, possessiveSlot } from '#lib/slotText.js';
import { countWord, rollDifficulty } from './rollDice.js';

export interface NextInput {
	roll: DiceRoll;
	dice: DiceRollDie[];
	plan: Plan;
	plans: Plan[];
	assets: Asset[];
	rankings: Ranking[];
	viewerID: number | null;
}

/** How a sentence names players from one seat. */
function voice(viewerID: number | null) {
	const isYou = (id: number) => id === viewerID;
	return {
		isYou,
		name: (id: number) => (isYou(id) ? 'you' : playerSlot(id)),
		whose: (id: number) => (isYou(id) ? 'your' : possessiveSlot(playerSlot(id))),
		/** The verb for `id` as the subject: "you choose", "alice chooses". */
		verb: (id: number, you: string, they: string) => (isYou(id) ? you : they),
	};
}

/** "one option", "four options": words up to six. */
const options = (n: number) => `${countWord(n, 6)} option${n === 1 ? '' : 's'}`;

function seekAnswers(x: NextInput, result: number): string | null {
	const { plan, plans, assets, roll, viewerID } = x;
	const rd = parseResolutionData(plan);
	const sa = rd.seek_answers ?? {};
	const mar = roll.outcome === 'mar';
	// A result of 0 owes no options, and the server records that as the dice land: the step still
	// open is then the breaks, until one is made.
	if (result > 0 ? choicesCommitted(rd) : (sa.mar_self_flaws_applied ?? 0) > 0) return null;

	const v = voice(viewerID);
	const d = planActors(plan, plans).deciderID;
	const parts: string[] = [];
	if (result > 0) parts.push(`${v.verb(d, 'choose', 'chooses')} ${options(result)}`);
	if (mar) {
		const flawed = new Set(sa.flawed_resource_ids ?? []);
		const flawable = breakableAssets(
			assets.filter((a) => a.asset_type === 'resource' && a.owner_id === plan.preparer_id),
		).filter((a) => !flawed.has(a.id));
		// The server's number once the choices are applied; before that, the same rule worked out here.
		const owed = sa.mar_self_flaws_required ?? seekAnswersMarPenalty(rollDifficulty(roll), result, flawable.length);
		if (owed > 0) {
			const verb = v.verb(d, 'break', 'breaks');
			const several = `${countWord(owed, 6)} `;
			if (d === plan.preparer_id) parts.push(`${verb} ${owed === 1 ? 'a resource' : `${several}resources`}`);
			else parts.push(`${verb} ${owed === 1 ? 'one' : several.trim()} of ${v.whose(plan.preparer_id)} resources`);
		}
	}
	if (parts.length === 0) return null;
	return `Next, ${v.name(d)} ${parts.join(', and ')}.`;
}

function chronicleHistories(x: NextInput, result: number): string | null {
	const { plan, plans, roll, viewerID } = x;
	const ch = parseChronicleHistoriesData(plan);
	if (roll.outcome === 'mar') {
		const chosen = (parseResolutionData(plan).make_mar_choices ?? []).length;
		if ((ch.mar_required_choices ?? 0) > 0 && chosen >= (ch.mar_required_choices ?? 0)) return null;
		return 'Next, every player chooses one option.';
	}
	if ((ch.make_choices_done ?? 0) > 0) return null;
	const v = voice(viewerID);
	const d = planActors(plan, plans).deciderID;
	return `Next, ${v.name(d)} ${v.verb(d, 'choose', 'chooses')} ${options(result)} as the scene plays out.`;
}

function spreadPropaganda(x: NextInput, result: number): string | null {
	const { plan, plans, assets, dice, roll, viewerID } = x;
	const sp = parseSpreadPropagandaData(plan);
	const v = voice(viewerID);
	const { deciderID: d, recipientID: r } = planActors(plan, plans);
	if (roll.outcome === 'make') {
		if (sp.artifact_id != null) return null;
		let who = '';
		if (r !== d) who = ` for ${v.name(r)}`;
		else if (r !== plan.preparer_id) who = ` and ${v.verb(d, 'keep', 'keeps')} it`;
		return `Next, ${v.name(d)} ${v.verb(d, 'create', 'creates')} an artifact${who}.`;
	}
	if (choicesCommitted(parseResolutionData(plan))) return null;
	const holdings = spHoldings(assets, plan.preparer_id);
	const caps = spMarCaps({
		peers: holdings.preparerPeers.length,
		breaks: holdings.breakSelfCap,
		coOpt: sp.original_plan_id == null && dice.some((die) => die.is_interference),
	});
	const capacity = Object.values(caps).reduce((a, b) => a + b, 0);
	const picks = Math.min(rollDifficulty(roll) - result, capacity);
	if (picks <= 0) return null;
	return `Next, ${v.name(d)} ${v.verb(d, 'choose', 'chooses')} ${options(picks)} from the mar list.`;
}

function spreadRumors(x: NextInput, result: number): string | null {
	const { plan, plans, assets, roll, viewerID } = x;
	const rd = parseResolutionData(plan);
	const sr = parseSpreadRumorsData(plan);
	if (choicesCommitted(rd) || sr.pending_take_consent) return null;
	const v = voice(viewerID);
	if (roll.outcome === 'make') {
		const d = planActors(plan, plans).deciderID;
		return `Next, ${v.name(d)} ${v.verb(d, 'choose', 'chooses')} ${options(result)}.`;
	}
	if (sr.counter_rumor_text) return null;
	// The owner of the asset the rumor was about, never a stand-in.
	const owner = assets.find((a) => a.id === plan.target_asset_id)?.owner_id;
	if (owner == null) return null;
	const preparer = plan.preparer_id;
	// A rumor may be about the preparer's own asset. Naming them twice reads wrongly to everyone
	// else, so their second mention is "them" (DECISIONS "The roll's sheet").
	const about = v.isYou(preparer) ? 'you' : owner === preparer ? 'them' : playerSlot(preparer);
	return `Next, ${v.name(owner)} ${v.verb(owner, 'write', 'writes')} the rumor that spreads about ${about} instead.`;
}

function exchangeCourtiers(x: NextInput): string | null {
	const { plan, plans, roll, viewerID } = x;
	const ec = parseExchangeCourtiersData(plan);
	if (choicesCommitted(parseResolutionData(plan)) || (ec.phase != null && ec.phase !== 'roll')) return null;
	const v = voice(viewerID);
	if (roll.outcome === 'make') {
		const d = planActors(plan, plans).deciderID;
		return `Next, ${v.name(d)} ${v.verb(d, 'say', 'says')} how the trade went.`;
	}
	const target = plan.target_player_id;
	if (target == null) return null;
	return `Next, ${v.name(target)} ${v.verb(target, 'choose', 'chooses')} how to respond.`;
}

function makeIntroductions(x: NextInput): string | null {
	const { plan, plans, roll, viewerID } = x;
	const mi = parseMakeIntroductionsData(plan);
	const v = voice(viewerID);
	const d = planActors(plan, plans).deciderID;
	if (roll.outcome === 'make') {
		if (mi.make_pending && miPendingArrivals(mi).length === 0) return null;
		return `Next, ${v.name(d)} ${v.verb(d, 'describe', 'describes')} each newcomer.`;
	}
	if (mi.mar_pending && (mi.mar_outcomes ?? []).length >= (mi.peer_count ?? 0)) return null;
	return `Next, ${v.name(d)} ${v.verb(d, 'settle', 'settles')} what became of each newcomer.`;
}

function proposeDecree(x: NextInput): string | null {
	const { plan, plans, roll, viewerID } = x;
	const pd = parseProposeDecreeData(plan);
	const v = voice(viewerID);
	if (roll.outcome === 'mar') {
		// Who amends is written as the result is applied: until this page has read it, say nothing.
		if (!pd.outcome) return null;
		const order = pd.amendment_order ?? [];
		if (order.length > 0) {
			if ((pd.amended_by ?? []).length > 0) return null;
			return `Next, the council may amend the law, starting with ${v.name(order[0])}.`;
		}
	}
	const signatory = pd.signatory_id;
	if (signatory == null || pd.addendum_placed || pd.law_id != null) return null;
	// When the signatory is the preparer, their stand-in places it (decree/shared.ts, addendumActorID).
	const who = signatory === plan.preparer_id ? planActors(plan, plans).deciderID : signatory;
	return `Next, ${v.name(who)} ${v.verb(who, 'add', 'adds')} an addendum to the law.`;
}

function makeDemands(x: NextInput): string | null {
	const { plan, plans, rankings, roll, viewerID } = x;
	const md = parseMakeDemandsData(plan);
	const demander = plan.preparer_id;
	const target = plans.find((p) => p.id === plan.targeted_plan_id)?.preparer_id;
	if (target == null) return null;
	const v = voice(viewerID);
	if (roll.outcome === 'mar') {
		if (md.counter_demand_placed) return null;
		return `Next, ${v.name(target)} may make a demand of ${v.name(demander)} in return.`;
	}
	if ((md.draft_choices ?? []).length > 0) return null;
	// The higher on the power track (the lower rank) picks first.
	const rank = (id: number) => rankings.find((r) => r.category === 'power' && r.player_id === id)?.rank;
	const [a, b] = [rank(demander), rank(target)];
	const first = a == null || b == null ? null : a < b ? demander : target;
	const pair = v.isYou(target) ? [target, demander] : [demander, target];
	const starting = first == null ? '' : `, starting with ${v.name(first)}`;
	return `Next, ${v.name(pair[0])} and ${v.name(pair[1])} take turns choosing${starting}.`;
}

/** At a festivity each guest rolls their own dice and chooses for themself. */
function festivityGuest(x: NextInput): string | null {
	const { plan, roll, viewerID } = x;
	if ((parseResolutionData(plan).festivity?.outcomes ?? {})[String(roll.actor_id)] != null) return null;
	const v = voice(viewerID);
	const guest = roll.actor_id;
	return `Next, ${v.name(guest)} ${v.verb(guest, 'choose', 'chooses')} one option from the ${roll.outcome} list.`;
}

/** The "Next, …" sentence as slot text, or null to leave it out. */
export function nextSentence(x: NextInput): string | null {
	const { plan, roll } = x;
	const result = roll.result;
	if (plan.status !== 'resolving' || result == null || roll.outcome == null) return null;
	switch (plan.plan_type) {
		case 'seek_answers':
			return seekAnswers(x, result);
		case 'chronicle_histories':
			return chronicleHistories(x, result);
		case 'spread_propaganda':
			return spreadPropaganda(x, result);
		case 'spread_rumors':
			return spreadRumors(x, result);
		case 'exchange_courtiers':
			return exchangeCourtiers(x);
		case 'make_introductions':
			return makeIntroductions(x);
		case 'propose_decree':
			return proposeDecree(x);
		case 'make_demands':
			return makeDemands(x);
		case 'host_festivity':
			return festivityGuest(x);
		default:
			return null;
	}
}

/** The heading the page is showing the viewer now, and the plan it is about. */
export interface CurrentStep {
	label: string;
	yours: boolean;
	planID: number | null;
	/** The Shake-Up act whose spending is open, if one is (lib/roll/rollShakeUp). */
	spendingIn?: string | null;
}

export const BACK_TO_TABLE = 'Back to the table';

/** The button at the sheet's foot: what it says, and whether it takes the player to the next step. */
export interface NextButton {
	label: string;
	toStep: boolean;
}

const BACK: NextButton = { label: BACK_TO_TABLE, toStep: false };

/**
 * The button that leaves the sheet, named for where it goes: the next step's own heading when that
 * step is the viewer's, else "Back to the table". A festivity's heading names nowhere to go, so a
 * guest who still owes their choice reads what they will do.
 */
export function nextButton({
	plan,
	roll,
	viewerID,
	step,
}: {
	plan: Plan;
	roll: DiceRoll;
	viewerID: number | null;
	step: CurrentStep | null;
}): NextButton {
	if (plan.plan_type === 'host_festivity') {
		const outcomes = parseResolutionData(plan).festivity?.outcomes ?? {};
		if (plan.status === 'resolving' && viewerID === roll.actor_id && outcomes[String(viewerID)] == null) {
			return { label: 'Choose one option', toStep: true };
		}
	}
	if (!step?.yours || step.planID !== plan.id || !step.label) return BACK;
	return step.label.toLowerCase() === FESTIVITY_LABEL ? BACK : { label: step.label, toStep: true };
}
