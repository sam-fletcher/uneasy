// planSummaries.ts: the short summary of each of the twelve plans. EDIT THE WORDS HERE.
//
// Where each string shows (DECISIONS, Screen anatomy, "Plan summaries", 2026-12-15):
//   fiction            the preparation page, first line of a plan's open row (always visible);
//                      and the top of the card a plan's name opens in Help's Plans tab.
//   involves, outcomes the preparation page's "About this plan" row, and the same card.
//   PLAN_SUMMARY_LABELS the small headings, and the words of the Delay line, which sits between
//                      Involves and the outcomes.
//
// "You" means the player who is preparing the plan. A watcher reads the same words.
//
// Change any sentence freely: no test reads the wording. The one exception is a check that neither
// the plans' lines nor the labels say "status", "token", "track" or "sheet", words the app never
// says to players.
//
// Each string is wrapped in backticks, so an apostrophe or a quotation mark needs no escaping.
// A backtick, a backslash or ${ inside a string can break this file.
//
// Above each plan: its page in the rulebook and its rulings file. Read both before changing what
// a line says happens, not just how it says it.
//
// These are NOT the long "What can happen?" shown while a plan resolves (lib/plans/buffets.ts and
// the plan folders' shared.ts). Changing how a plan works means checking both.
//
// The number in a Delay line ("4 rows") is not written here: it comes from PLAN_DELAY in
// components/plans/shared.ts. The word after it is delayRows below.

import type { PlanType } from '#lib/api/index.js';

export const PLAN_SUMMARY_LABELS = {
	/** The row on the preparation page that opens to Involves, the delay and the outcomes. */
	about: `About this plan`,
	involves: `Involves`,
	delay: `Delay`,
	/** Follows the plan's number of rows: "4 rows". */
	delayRows: `rows`,
	/** The Delay lines of the three plans with no fixed number of rows. */
	delayBeforeTarget: `Until just before the plan it targets`,
	/** Make War and Clandestinely Liaise: the rounded-up average of the die faces chosen. */
	delayByVote: `1 to 6 rows, set by vote`,
	make: `Make`,
	mar: `Mar`,
	/** Make War and Clandestinely Liaise roll no dice, so they have no make or mar. */
	noRoll: `No roll`,
	endsBy: `Ends by`,
	/** At a festivity the guests roll; the host doesn't. */
	guestMakes: `Guest makes`,
	guestMars: `Guest mars`,
	host: `Host`,
};

export interface PlanSummary {
	/** What the plan is, in the story. */
	fiction: string;
	/** Who and what it touches. */
	involves: string;
	/** What can come of it: one, two or three lines. */
	outcomes: { label: string; text: string }[];
}

const L = PLAN_SUMMARY_LABELS;

// Power, then Knowledge, then Esteem, in the order the preparation page lists them.
export const PLAN_SUMMARIES: Record<PlanType, PlanSummary> = {
	// p.46; docs/rulings/plans/make-demands.md
	make_demands: {
		fiction: `Lean on another player to let you take charge of what they have planned.`,
		involves: `Another player’s upcoming plan`,
		outcomes: [
			{ label: L.make, text: `Split control of it with them: assets leveraged, target, gains, steps` },
			{ label: L.mar, text: `They make a demand on one of your plans` },
		],
	},
	// p.47; docs/rulings/plans/propose-decree.md
	propose_decree: {
		fiction: `Convene the royal council and put a new law before it, one that favors you.`,
		involves: `The council: the monarch and players above you in Power; others can join`,
		outcomes: [
			{ label: L.make, text: `Your law passes with an addendum; gain a resource` },
			{ label: L.mar, text: `The council can amend your law, and it still passes; no resource` },
		],
	},
	// p.48; docs/rulings/plans/exchange-courtiers.md
	exchange_courtiers: {
		fiction: `Set your sights on someone in another player’s retinue, and arrange to bring them into your own.`,
		involves: `One peer of another player’s`,
		outcomes: [
			{ label: L.make, text: `Take the peer, perhaps at the cost of a break` },
			{ label: L.mar, text: `Swap peers, or lose one of yours` },
		],
	},
	// p.49; docs/rulings/plans/make-war.md
	make_war: {
		fiction: `Declare war on your rivals, call in allies, and see who yields first.`,
		involves: `Any number of opponents and allies; others can join later`,
		outcomes: [
			{ label: L.noRoll, text: `Every row, break or leverage assets for each opponent` },
			{ label: L.endsBy, text: `Surrender (each opponent takes an asset) or agreed peace` },
		],
	},
	// p.52; docs/rulings/plans/make-introductions.md
	make_introductions: {
		fiction: `Use your influence to bring new faces to court.`,
		involves: `One to four new peers`,
		outcomes: [
			{ label: L.make, text: `They all join you` },
			{
				label: L.mar,
				text: `Each has a mishap: joins someone else, isn’t who you thought, is delayed, or arrives broken`,
			},
		],
	},
	// p.53; docs/rulings/plans/seek-answers.md
	seek_answers: {
		fiction: `Work your contacts, search old books or question an expert to find out what’s true.`,
		involves: `One to six secrets and/or resource assets`,
		outcomes: [
			{ label: L.make, text: `Break resources; declare truths; ask questions; learn secrets` },
			{ label: L.mar, text: `The same, but break your own resources too` },
		],
	},
	// p.54; docs/rulings/plans/chronicle-histories.md
	chronicle_histories: {
		fiction: `Study the past for light on a problem you face now, and play out a scene from it.`,
		involves: `One to six artifacts; the whole table`,
		outcomes: [
			{ label: L.make, text: `Break artifacts; bring in more; cut to the present; control a moment` },
			{ label: L.mar, text: `Every player picks one of these` },
		],
	},
	// p.55; docs/rulings/plans/clandestinely-liaise.md
	clandestinely_liaise: {
		fiction: `Arrange a secret meeting: a shared meal, a word under a bridge, or something more intimate.`,
		involves: `A peer from you and one other player`,
		outcomes: [
			{ label: L.noRoll, text: `You each pick one: learn secrets, update or break a peer, take a gift, bank a die` },
		],
	},
	// p.58; docs/rulings/plans/spread-propaganda.md
	// The book's "Break yourself" is any one of the preparer's assets here (design principle 9, and
	// the server), where at a festivity it is the main character. So this line says "assets".
	spread_propaganda: {
		fiction: `Spread a message you want the public to believe, by pamphlet, sermon or town crier.`,
		involves: `Nobody else`,
		outcomes: [
			{ label: L.make, text: `Society shifts, and create an artifact` },
			{
				label: L.mar,
				text: `A rival spreads propaganda instead; lose a peer; break one of your assets; no Esteem plan next`,
			},
		],
	},
	// p.59; docs/rulings/plans/spread-rumors.md
	spread_rumors: {
		fiction: `Whisper in ears around court, or let a story slip in the taverns, until people see someone or something differently.`,
		involves: `Any asset`,
		outcomes: [
			{
				label: L.make,
				text: `Break or leverage it; take an asset if its owner agrees; hide or reveal yourself as the source`,
			},
			{ label: L.mar, text: `The same, chosen by its owner and aimed at your main character` },
		],
	},
	// p.60; docs/rulings/plans/propose-duel.md
	propose_duel: {
		fiction: `Challenge someone to settle things one-on-one, in a trial of arms or wits.`,
		involves: `One other player; you each stake assets`,
		outcomes: [
			{ label: L.make, text: `Take some of their staked assets` },
			{ label: L.mar, text: `They may take some of yours` },
		],
	},
	// p.61; docs/rulings/plans/host-festivity.md
	// The host doesn't roll, and earns one Make for hosting: the app's departure from the book
	// (game/festivity.go, EarnedHostMakes).
	host_festivity: {
		fiction: `Host a feast, throw a ball, lead a hunt; see what your guests get up to.`,
		involves: `The whole table; each guest may roll`,
		outcomes: [
			{ label: L.guestMakes, text: `Spread a rumor; introduce or take a peer; challenge to a duel` },
			{ label: L.guestMars, text: `A rumor about them; a peer may leave; must accept duels; break themselves` },
			{
				label: L.host,
				text: `A free Make for hosting, and one for each guest who Mars or opts out; a Mar for each guest who Makes`,
			},
		],
	},
};
