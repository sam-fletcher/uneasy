// The "What can happen" reference for the five plans that lacked one: Propose Decree,
// Propose Duel, Make War, Clandestinely Liaise and Make Demands. Each says, from the
// book's plan page, what the plan can do, in the third person (everyone reads it, and a
// second-person line would read as the viewer's own).
//
// Make War and Clandestinely Liaise have no make or mar: a war rolls nothing and a
// liaison is four choices with no dice, so theirs describe what each can bring instead.
//
// Where the book leaves the wording open, this is the closest reading; the owner's to
// settle is listed in docs/work/questions (one file per plan). Nothing here is hidden
// information: it is the printed rules, and the plan's own public facts.
//
// Every plan also has a short summary, shown before it is prepared and in Help
// (lib/plans/planSummaries.ts): a ruling that changes a plan must be checked against both.

import type { PlanType } from '#lib/api/index.js';
import { DEMANDER_SLOT, TARGET_SLOT } from '#lib/slotText.js';
import type { BuffetTab } from '#lib/components/plans/shared/Buffet.svelte';
import {
	DEMAND_OPTIONS,
	DEMAND_OPTION_LABELS,
	PLAN_SHORT,
	demandOptionInertReason,
	type DemandOption,
} from '#lib/components/plans/shared.js';

// ── Propose Decree (book p.47) ──────────────────────────────────────────────

export const DECREE_BUFFET: BuffetTab[] = [
	{
		key: 'make',
		label: 'Make',
		intro: 'The law goes into force once the signatory adds an addendum:',
		opts: [
			{
				key: 'addendum',
				label: 'The addendum',
				desc: '— a simple phrase with “but” or “and”, added by the signatory.',
			},
			{ key: 'law', label: 'The law', desc: '— its text is written under Laws in the public record.' },
			{
				key: 'resource',
				label: 'A resource',
				desc: '— the preparer creates a resource asset for what they gain from it.',
			},
		],
	},
	{
		key: 'mar',
		label: 'Mar',
		intro: 'The law still goes into force, and the council may change it:',
		opts: [
			{
				key: 'amend',
				label: 'Amendments',
				desc: '— each other council member may amend the law at will, lowest power first.',
			},
			{ key: 'addendum', label: 'The addendum', desc: '— the signatory then adds one, as on a make.' },
			{ key: 'resource', label: 'No resource', desc: '— the preparer gains no new resource asset.' },
		],
	},
];

// ── Propose Duel (book p.60) ────────────────────────────────────────────────

export const DUEL_BUFFET: BuffetTab[] = [
	{
		key: 'make',
		label: 'Make',
		always: 'The preparer takes staked assets from the challenged player: as many as the roll’s result.',
		opts: [{ key: 'leverage', label: 'Either way', desc: '— both players then leverage every asset they staked.' }],
	},
	{
		key: 'mar',
		label: 'Mar',
		always:
			'The challenged player may take staked assets from the preparer: as many as the difficulty, or spare them. It is all or nothing.',
		opts: [{ key: 'leverage', label: 'Either way', desc: '— both players then leverage every asset they staked.' }],
	},
];

// ── Make War (book p.49) ────────────────────────────────────────────────────

export const WAR_BUFFET: BuffetTab[] = [
	{
		key: 'cost',
		label: 'Each row',
		intro:
			'Every time the public record advances, each player at war pays the cost of battle, one at a time in reverse power order. For each opponent on the other side, a player chooses one:',
		opts: [
			{ key: 'break', label: 'Break an asset', desc: '— tear one of their own marginalia.' },
			{ key: 'leverage', label: 'Leverage two', desc: '— leverage two of their own assets.' },
			{ key: 'surrender', label: 'Surrender', desc: '— do one of those, then surrender unconditionally.' },
			{ key: 'peace', label: 'Propose peace', desc: '— get everyone at war to agree to peace terms.' },
		],
	},
	{
		key: 'surrender',
		label: 'Surrender',
		always:
			'A player who surrenders unconditionally loses the war, and each opponent takes one asset of their choice from them.',
	},
	{
		key: 'peace',
		label: 'Peace',
		always:
			// RULINGS, Make War: the words hold story and promises (2027-01-01), and one refusal or a
			// withdrawal costs the proposer the row.
			'Peace terms are words, for story and promises, and everyone at war has to accept them. If anyone refuses them, or their proposer takes them back, the proposer pays that row and can’t propose again until the next. A player not at war who disagrees may pay the cost of battle to join the talks.',
	},
];

// ── Clandestinely Liaise (book p.55) ────────────────────────────────────────

export const LIAISE_BUFFET: BuffetTab[] = [
	{
		key: 'share',
		label: 'Things we share',
		intro: 'Each of the two picks one, and the picks are revealed together:',
		opts: [
			{
				key: 'look_at_secret',
				label: 'Look at secrets',
				desc: '— at one of the partner’s assets, for the secrets it keeps.',
			},
			{
				key: 'update_peer',
				label: 'Update a peer',
				desc: '— rewrite one marginalia on any one of the partner’s peers.',
			},
			{ key: 'break_peer', label: 'Break a peer', desc: '— tear one marginalia on any one of the partner’s peers.' },
			{ key: 'take_gift', label: 'Take a gift', desc: '— take one of the partner’s non-peer assets.' },
			{
				key: 'leverage_partner',
				label: 'Leverage, and bank a die',
				desc: '— leverage one of the partner’s assets and bank a die for any one future roll.',
			},
		],
	},
	{
		key: 'again',
		label: 'Meeting again',
		always:
			'Both players reveal a face from 1 to 6 again, and the average, rounded up, is the delay until they meet next. If either reveals no die (0), the meeting is called off.',
	},
];

// ── Make Demands (book p.46 and its clarifications) ─────────────────────────

/** What a demand's `keep_assets` winner takes in place of the target plan's
 *  preparer, per plan: the preparer's own gains, as the server redirects them
 *  (AssetRecipientForPlan). Seek Answers and Chronicle Histories award none, so
 *  they have no entry (`demandOptionInertReason` says so). */
const KEPT_ASSETS: Partial<Record<PlanType, string>> = {
	exchange_courtiers: 'the peer the exchange brings in',
	make_introductions: 'each newcomer who would join the preparer’s retinue',
	spread_propaganda: 'the artifact the make creates',
	spread_rumors: 'any asset the rumor takes',
	propose_decree: 'the resource the law creates',
	propose_duel: 'the staked assets the preparer takes',
	host_festivity: 'what the host gains at the event',
	clandestinely_liaise: 'the gift the preparer takes from their partner',
};

/** What `keep_or_change_target` re-aims, per plan that has an aim. It changes who,
 *  never what (the demand can't rewrite a plan's declared content). */
const RE_AIMED: Partial<Record<PlanType, string>> = {
	exchange_courtiers: 'Keep or change which peer the exchange asks for.',
	spread_rumors: 'Keep or change which asset the rumor is about.',
	propose_duel: 'Keep or change who is challenged. It is settled before the duel’s first step.',
	clandestinely_liaise: 'Keep or change who the meeting is with. It is settled before the liaison’s first step.',
};

/** Target plans whose mar is chosen by their own target, not their preparer (the
 *  server fences a perform-steps winner out of it): `planMarIsTargetDriven`. */
const MAR_STAYS_WITH_TARGET: ReadonlySet<PlanType> = new Set<PlanType>([
	'exchange_courtiers',
	'spread_rumors',
	'propose_duel',
]);

// The slots live in lib/slotText.ts; `TARGET_SLOT` is where a target plan's preparer's name goes in
// `performStepsWording`'s text. Re-exported so the callers that already import it from here keep working.
export { TARGET_SLOT, DEMANDER_SLOT };

/**
 * What a Make Demands winner who takes "perform the steps" does in the target plan's
 * preparer's place. This is the one source for both the option picker's line (imperative,
 * the Make Demands winner unnamed) and the stand-in step sentences (the Make Demands winner in front: "You will …" or
 * "Cyril will …"). `lead` has no subject and no full stop; `notes` are whole sentences that
 * follow it. Both use `TARGET_SLOT` for the preparer, so the sentence can keep their name as a
 * `PlayerName`. "will" takes the base form for either person, so nothing is conjugated.
 *
 * Duel: the stakes and the bouts come before the duel's roll, so the preparer still makes them, and the
 * stand-in starts once the roll has landed, choosing which staked assets a make takes. A mar's
 * choice stays with the plan's own target. [RULINGS, Make Demands: perform-steps is post-roll
 * only; a duel's bouts are the duellists' own.] Liaison and festivity have no roll of their
 * preparer's own, so there is no "once they have rolled" for them.
 */
export function performStepsWording(planType: PlanType): { lead: string; notes: string } {
	if (planType === 'clandestinely_liaise') {
		return { lead: `make the liaison’s choices in ${TARGET_SLOT}’s place, and move it on`, notes: '' };
	}
	if (planType === 'host_festivity') {
		return { lead: `make the host’s choices in ${TARGET_SLOT}’s place, including when the event ends`, notes: '' };
	}
	if (planType === 'propose_duel') {
		return {
			lead: `choose which staked assets a make takes, in ${TARGET_SLOT}’s place, once the duel’s roll has landed`,
			notes: `${TARGET_SLOT} still stakes and plays the bouts. A mar’s choice stays with the plan’s own target.`,
		};
	}
	// Propose Decree has no options to pick: the stand-in enacts the law, and places the
	// addendum when the preparer is the signatory (a signatory who is someone else keeps it).
	if (planType === 'propose_decree') {
		return {
			lead: `enact the law in ${TARGET_SLOT}’s place once the dice have landed, and place the addendum too when ${TARGET_SLOT} is the signatory`,
			notes: '',
		};
	}
	return {
		lead: `pick the make or mar options for ${TARGET_SLOT} once ${TARGET_SLOT} has rolled`,
		notes: MAR_STAYS_WITH_TARGET.has(planType) ? 'A mar’s choice stays with the plan’s own target.' : '',
	};
}

/** Fills a `TARGET_SLOT`-bearing text with the preparer's name (the plain-text form). */
function fillTarget(text: string, target: string): string {
	return text.split(TARGET_SLOT).join(target);
}

/**
 * What one of a demand's four options does against a target plan of this type, in a
 * sentence, or why it does nothing. `target` is the player who prepared the target plan:
 * their name for plain text, or `TARGET_SLOT` for a line a panel draws with <SlotText>, so
 * the name takes the player's colour.
 * The "What can happen" before the dice and the draft's cards (after them) both say it
 * with this, so the two can't disagree.
 */
export function demandOptionLine(opt: DemandOption, planType: PlanType, target: string): string {
	const inert = demandOptionInertReason(opt, planType);
	if (inert) return `No effect here: ${inert}`;
	switch (opt) {
		case 'control_leverage':
			return `Choose how many of ${target}’s assets go onto their roll.`;
		case 'keep_or_change_target':
			return RE_AIMED[planType] ?? 'Keep or change who the plan is aimed at.';
		case 'keep_assets':
			return `Take ${KEPT_ASSETS[planType] ?? 'what the plan gives its preparer'}, in place of ${target}.`;
		case 'perform_steps': {
			const { lead, notes } = performStepsWording(planType);
			const sentence = `${lead.charAt(0).toUpperCase()}${lead.slice(1)}.`;
			return fillTarget([sentence, notes].filter(Boolean).join(' '), target);
		}
	}
}

/**
 * "What can happen" for a Make Demands, against the plan it targets. The four options
 * are the book's, each said for this target: what it does, or that it does nothing, with
 * the same reason the draft's cards give (`demandOptionInertReason`). `demander` is who
 * prepared the demand; `target` is who prepared the plan it is aimed at. Each is a name for
 * plain text, or `DEMANDER_SLOT` / `TARGET_SLOT` for <Buffet>'s `slots` to draw in colour.
 */
export function demandBuffet(targetPlanType: PlanType, who: { demander: string; target: string }): BuffetTab[] {
	return [
		{
			key: 'make',
			label: 'Make',
			intro: `${who.demander} and ${who.target} take turns choosing one option at a time, whoever is higher on the power track first, until all four are taken. Against ${PLAN_SHORT[targetPlanType]}:`,
			opts: DEMAND_OPTIONS.map((opt) => ({
				key: opt,
				label: DEMAND_OPTION_LABELS[opt].split(' — ')[0],
				desc: `— ${demandOptionLine(opt, targetPlanType, who.target)}`,
			})),
		},
		{
			key: 'mar',
			label: 'Mar',
			always: `${who.target} rebuffs the demand and places one on ${who.demander} in return: a demand against one of ${who.demander}’s plans straight away, or against the next plan ${who.demander} prepares.`,
		},
	];
}
