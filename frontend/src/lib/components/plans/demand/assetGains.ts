// assetGains.ts
// Which options and steps of each plan give the PREPARER an asset, so that a "keep assets"
// winner receives it instead: the places the red demand hand is drawn (DemandHand.svelte).
//
// The rule (owner, docs/decisions/screen-anatomy/a-demand-on-someone-elses-plan.md, "A red hand
// button sits beside…"): a pick or step gets a hand if, with no demand, it would give the
// preparer an asset, the keeper is not the preparer, and the server sends it to the keeper. Nothing else does: not a secret, a look
// underneath or an answer (design principle 9, "What the demander knows"), not an asset the plan's
// target or a third player gains, not an asset merely broken or lost. The server is the authority:
// each `gives: true` entry names the server function that sends the asset to the keeper (through
// `AssetRecipientForPlan` or `assetRecipient`, handler/demands.go); each `gives: false` entry is a pick a reader might
// expect to give one, with the reason it doesn't. RULINGS, Make Demands: "Keep-assets is
// mechanical": for an exchange only the incoming side redirects, for Host Festivity only the host's
// gains.
//
// Checked by KEY: `assetGains.test.ts` fails when a plan that has a list of picks gains one this
// table doesn't classify (or the table keeps one the plan no longer offers). The `step/` entries, and
// Decree's and the Duel's, have no pick list to be compared with: a new way for those to give an asset
// has to be added here by hand (the test only notices a change to the lists Help shows for them). And
// `DemandHand`'s `gain` prop only accepts a key whose entry is `gives: true`, so a hand cannot be
// drawn for a pick the table says gives nothing. The Go side of the same facts is
// `handler/demand_asset_gains_integration_test.go` and the existing keep-assets tests it sits beside: every
// `gives: true` entry has an integration test that shows where the asset lands, as do several of the
// `gives: false` picks that still move one (the PR lists which).
//
// Keys: `make/<option>` and `mar/<option>` for a pick the plan lists; `step/<name>` for a step
// whose gain comes from the step and not from one option (one hand for the step, never one per
// option).

import type { PlanType } from '#lib/api/index.js';

type Gain = { gives: boolean; by: string; why?: string };

const yes = (by: string, why?: string) => ({ gives: true, by, ...(why ? { why } : {}) }) as const;
const no = (why: string) => ({ gives: false, by: '', why }) as const;

const NOT_ASSETS = 'a secret or a look underneath stays the preparer’s (design principle 9)';

export const ASSET_GAINS = {
	exchange_courtiers: {
		'step/make': yes('applyExchangeCourtiersMake', 'the targeted peer moves to the keeper on any make option'),
		'step/fair_trade_accept': yes(
			'acceptFairTrade',
			'the targeted peer goes to the keeper; the preparer’s own peer still leaves',
		),
		'make/messy': no('the target breaks one of the preparer’s assets: a loss'),
		'make/legal': no('narrative only'),
		'make/conspiracy': no('narrative only'),
		'mar/fair_trade': yes('applyExchangeCourtiersMar', 'the incoming peer goes to the keeper'),
		'mar/riposte': no('the target takes the requested peer: the target gains'),
		'mar/forfeit': no('the target takes the requested peer: the target gains'),
	},
	make_introductions: {
		'make/peers_arrive': yes('introductionsArrivalHandler', 'each newcomer joins the keeper’s retinue'),
		'mar/other_retinue': no('the peer joins another player’s retinue'),
		'mar/broken_arrival': yes('applyMIPeerOutcome', 'the peer arrives in the keeper’s retinue'),
		// Ruled a keep-assets gain (owner, 2026-12-22); no hand until the server redirects it
		// (docs/work/next/keep-assets-follows-what-the-plan-sets-in-motion.md).
		'mar/delayed': no(
			'the later arrival is its own plan (scheduleDelayedArrival), with no demand on it: the peer joins the preparer',
		),
		'mar/broken_journey': yes('applyMIBrokenJourney', 'the peer arrives torn in the keeper’s retinue'),
	},
	spread_propaganda: {
		'make/create_artifact': yes('spCreateArtifactLocked', 'the artifact is created for the keeper'),
		'mar/give_peer': no('a peer leaves the preparer’s retinue'),
		'mar/lay_low': no('a restriction on the next plan'),
		'mar/break_self': no('the preparer breaks one of their own assets'),
		'mar/counter_prop': no('the interferer’s own propaganda: the artifact is theirs'),
	},
	spread_rumors: {
		'make/break_target': no('breaks an asset'),
		'make/leverage_target': no('leverages an asset'),
		'make/take_asset': yes('srApplyTake', 'the taken asset goes to the keeper'),
		'make/hide_source': no(NOT_ASSETS),
		'make/reveal_source': no('narrative only'),
		'step/take_consent': yes('srApplyTake', 'the owner’s yes sends the asset to the keeper'),
		'mar/break_target': no('breaks an asset'),
		'mar/leverage_target': no('leverages an asset'),
		'mar/take_asset': no('on a mar the aggressor takes the asset: it is not the preparer’s gain'),
		'mar/hide_source': no(NOT_ASSETS),
		'mar/reveal_source': no('narrative only'),
	},
	propose_decree: {
		'step/enact': yes('pdEnactLaw', 'a make creates the resource for the keeper (a mar creates none)'),
	},
	propose_duel: {
		'step/claim': yes(
			'(pduelHandler).ApplyChoice',
			'on a make the preparer’s side takes staked assets: the keeper takes them',
		),
		'mar/take': no('on a mar the opponent takes staked assets: the opponent gains'),
	},
	host_festivity: {
		'make/spread_rumor': no('a rumor is not an asset'),
		'make/introduce_peer': yes('hfSettleUnclaimedCenteredDrafts', 'an unclaimed peer leaves with the keeper'),
		'make/take_center_peer': yes('hfAssetOwnerFor', 'the peer the host takes joins the keeper’s retinue'),
		// Stakes the host wins are ruled a keep-assets gain (owner, 2026-12-22); no hand until the server
		// redirects them (docs/work/next/keep-assets-follows-what-the-plan-sets-in-motion.md).
		'make/challenge_duel': no('the duel is its own plan: stakes won there are not redirected'),
		'mar/rumor_about_you': no('a rumor about the host'),
		'mar/disagreement': no('a peer may leave the host'),
		'mar/accept_duels': no('a restriction'),
		'mar/break_self': no('the host breaks one of their own assets'),
	},
	clandestinely_liaise: {
		'share/look_at_secret': no(NOT_ASSETS),
		'share/update_peer': no('changes a peer, takes nothing'),
		'share/break_peer': no('breaks a peer'),
		'share/take_gift': yes('applyTakeGift', 'the gift the preparer takes goes to the keeper'),
		'share/leverage_partner': no('leverages an asset'),
	},
	seek_answers: {
		'make/break_resource': no('breaks a resource'),
		'make/declare_truth': no('narrative only'),
		'make/ask_question': no('an answer is not an asset'),
		'make/reveal_secret': no(NOT_ASSETS),
	},
	chronicle_histories: {
		'make/break_artifact': no('breaks an invoked artifact'),
		'make/invoke_another': no('invokes an existing artifact; creates none'),
		'make/echo_present': no('narrative only'),
		'make/total_control': no('narrative only'),
	},
	// Neither can be demanded against (docs/rulings/plans/make-demands.md).
	make_war: {},
	make_demands: {},
} as const satisfies Record<PlanType, Record<string, Gain>>;

type Table = typeof ASSET_GAINS;

/** Every `plan/key` whose entry says the pick or step gives the preparer an asset: the only keys
 *  a `<DemandHand>` may be given. */
export type AssetGainKey = {
	[P in keyof Table]: {
		[K in keyof Table[P]]: Table[P][K] extends { gives: true } ? `${P}/${K & string}` : never;
	}[keyof Table[P]];
}[keyof Table];

/** Whether the table says this pick or step gives the preparer an asset. */
export function givesPreparerAsset(planType: PlanType, key: string): boolean {
	const entries: Record<string, Gain> = ASSET_GAINS[planType];
	return entries[key]?.gives === true;
}
