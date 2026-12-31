// What a plan's roll will be set at, and what it is made of, for the rank and difficulty
// piece every plan shows before its dice land (shared/DifficultyPiece.svelte).
//
// Before a roll exists the client has to work the number out itself, from what every
// player already holds: the rankings, the assets, the plan. That is the same
// arithmetic as the server's, one function per plan in game/difficulty.go (and
// MakeDemandsDifficulty in game/demands.go), so a change to either is a change to
// both. Once a roll has been made for the plan its own value is the one shown, so
// this can only ever be wrong before the roll, never in it: the roll panel and the
// piece agree from the cast on, and a drift shows as a number that jumps at the cast.
//
// Everything here is public: ranks, who holds an asset and whether it is a main
// character, and how many artifacts have been invoked are on every client. No
// secret reaches this, so a watcher's piece is the actor's.

import type { Asset, DiceRoll, Plan, Ranking, RankingCategory } from '#lib/api/index.js';
import { choicesCommitted, parseResolutionData } from '#lib/components/plans/shared.js';
import { playerSlot } from '#lib/slotText.js';
import { parseMakeIntroductionsData } from '#lib/plans/resolutionData/make_introductions.js';

/** A difficulty is between 1 and 6, whatever the arithmetic says
 *  (game.ClampDifficulty; owner ruling 2026-11-01). */
export const MAX_DIFFICULTY = 6;

const clamp = (n: number): number => Math.min(Math.max(n, 1), MAX_DIFFICULTY);

/** Which end of the 1–6 scale a rank fills from. Rank 1 is the top of a track, so a plan
 *  whose difficulty IS the rank is easiest there and fills from the easy end; a plan that
 *  reads the OTHER player's standing (6 minus the rank, never stored) gets harder the higher
 *  they stand and fills from the hard end. Round 20 ruling, 2026-12-02: the piece shows the
 *  stop and the end, never the arithmetic or the word for 6 minus a rank. */
export type RankEnd = 'easy' | 'hard';

/** The rank a plan's difficulty starts from: whose, on which track, and which end it fills
 *  from. The chip sits at `rankStop`. */
export interface RankSource {
	playerID: number | null;
	category: RankingCategory;
	rank: number;
	from: RankEnd;
}

/** Where a rank stops on the 1–6 scale: its own number from the easy end, 6 minus it from the
 *  hard end. */
export const rankStop = (s: Pick<RankSource, 'rank' | 'from'>): number =>
	clamp(s.from === 'easy' ? s.rank : MAX_DIFFICULTY - s.rank);

/** What moves a difficulty off the rank's stop. Ruled words, round 20: the signed change comes
 *  first and the final number is never repeated (it is right above). */
export type PushCause =
	| { kind: 'artifacts' }
	| { kind: 'peers' }
	| { kind: 'gap'; outranker: number | null; outranked: number | null }
	| { kind: 'vote' };

export interface DifficultyPush {
	/** Signed, and what the difficulty actually moved by once clamped to 1–6. */
	change: number;
	cause: PushCause;
}

/** What the piece draws: how hard, the number the plan's own base stops at, the rank behind
 *  it (when one sets it), and what moved it from there. */
export interface DifficultyView {
	/** 1 to 6. */
	value: number;
	/** Where the plan's own base stops: the chip's number, and the ringed one when something
	 *  moves it. Equal to `value` when nothing does. 0 only for a demand on a plan with no roll,
	 *  where nothing is the base and the gap is all there is. */
	base: number;
	/** The rank that sets the base. Null where no rank does (Make Introductions) and where the
	 *  client can't say (a roll that disagrees with the formula). */
	rank: RankSource | null;
	/** What was added to or taken from the base, in the order it happened. */
	pushes: DifficultyPush[];
}

/** The words under the bracket, as slot text for <SlotText>. They start with the signed change
 *  and never repeat the final number, which is right above, or the track, which the chip already
 *  names (round 20, 2026-12-02).
 *
 *  The gap line is written from the screen's player, as the owner wrote it ("+1: bob outranks
 *  you"): "you" only when `readerID` is the player outranked (the demander). It is a fact about
 *  whose rank is lower, so in a watcher's copy it names both players (design principle 10, owner,
 *  2026-12-24), as does a screen whose player is neither (an aider's own aid-or-interfere screen, a
 *  stand-in's). `readerID` is `readerOf(ctx)` (copyContext.ts), never `viewerID`. */
export function pushWords(
	push: DifficultyPush,
	readerID: number | null = null,
	nameOf: (id: number) => string = playerSlot,
): string {
	const signed = `${push.change < 0 ? '\u2212' : '+'}${Math.abs(push.change)}`;
	const who = (id: number | null) => (id == null ? 'a player' : nameOf(id));
	switch (push.cause.kind) {
		case 'artifacts':
			return `${signed} from artifacts invoked`;
		case 'peers':
			return `${signed} from peers introduced`;
		case 'vote':
			return `${signed} from the vote`;
		case 'gap': {
			const outranked =
				push.cause.outranked != null && push.cause.outranked === readerID ? 'you' : who(push.cause.outranked);
			return `${signed}: ${who(push.cause.outranker)} outranks ${outranked}`;
		}
	}
}

/** The state this reads, all of it on every client. */
export interface DifficultyEnv {
	plans: Plan[];
	assets: Asset[];
	rankings: Ranking[];
	/** The table's open roll, if any. Used only when it belongs to the plan asked about. */
	activeRoll: DiceRoll | null;
}

export interface DifficultyOpts {
	/** Chronicle Histories: the artifacts the preparer has ticked so far, not yet
	 *  committed. Without it the plan's own invoked artifacts are counted. */
	invokedCount?: number;
}

function rankOf(rankings: Ranking[], category: RankingCategory, playerID: number | null): number | null {
	if (playerID == null) return null;
	return rankings.find((r) => r.category === category && r.player_id === playerID)?.rank ?? null;
}

/** A view of a difficulty that is just a rank's stop. */
export function viewAtStop(source: RankSource): DifficultyView {
	const value = rankStop(source);
	return { value, base: value, rank: source, pushes: [] };
}

/** The plans whose difficulty starts from the preparer's OWN rank: the track, and the end it
 *  fills from. Nothing picked on their forms changes it. */
const OWN_RANK = {
	propose_decree: { category: 'power', from: 'easy' },
	seek_answers: { category: 'knowledge', from: 'easy' },
	chronicle_histories: { category: 'knowledge', from: 'easy' },
	spread_propaganda: { category: 'esteem', from: 'easy' },
	host_festivity: { category: 'esteem', from: 'hard' },
} as const satisfies Partial<Record<Plan['plan_type'], { category: RankingCategory; from: RankEnd }>>;

/** The view those five start from. Null when the rank isn't on this client yet. Public so their
 *  prep forms can show it before there is a plan. */
export function ownRankView(
	planType: keyof typeof OWN_RANK,
	preparerID: number | null,
	rankings: Ranking[],
): DifficultyView | null {
	const { category, from } = OWN_RANK[planType];
	const rank = rankOf(rankings, category, preparerID);
	return rank == null ? null : viewAtStop({ playerID: preparerID, category, rank, from });
}

/** Add what moves a view, one push at a time: each reads what it actually moved the (clamped)
 *  difficulty by, and one that moved nothing is dropped. */
function pushed(view: DifficultyView, add: { delta: number; cause: PushCause }[]): DifficultyView {
	let value = view.value;
	const pushes = [...view.pushes];
	for (const { delta, cause } of add) {
		const next = clamp(value + delta);
		if (next !== value) pushes.push({ change: next - value, cause });
		value = next;
	}
	return { ...view, value, pushes };
}

/** Make Introductions is set by no rank: 2, plus one for each new peer (game/difficulty.go).
 *  Public so the prep form can show it for the number picked, before there is a plan. */
export function introductionsView(peers: number): DifficultyView {
	return pushed({ value: 2, base: 2, rank: null, pushes: [] }, [{ delta: peers, cause: { kind: 'peers' } }]);
}

/** What a demand on `target` would be set at, for the prep form's list. The demand is a
 *  stand-in that exists only here: it is never sent to the server or added to any list of
 *  plans. Its id is 0, which no roll belongs to. */
export function demandPreview(target: Plan, preparerID: number | null, env: DifficultyEnv): DifficultyView | null {
	const standIn: Plan = {
		...target,
		id: 0,
		plan_type: 'make_demands',
		preparer_id: preparerID as number,
		targeted_plan_id: target.id,
	};
	return planDifficulty(standIn, env);
}

/** Exchange Courtiers reads the target's power, Propose Duel the challenged player's esteem:
 *  both from the hard end. Null when the rank isn't on this client yet. Public so a prep form
 *  can show a target's piece before there is a plan. */
export function targetPlayerRank(
	planType: 'exchange_courtiers' | 'propose_duel',
	targetPlayerID: number | null,
	rankings: Ranking[],
): RankSource | null {
	const category: RankingCategory = planType === 'exchange_courtiers' ? 'power' : 'esteem';
	const rank = rankOf(rankings, category, targetPlayerID);
	return rank == null ? null : { playerID: targetPlayerID, category, rank, from: 'hard' };
}

/** Spread Rumors: a main character's difficulty is its owner's esteem from the hard end; any
 *  other asset's is the PREPARER's own esteem rank from the easy end, whoever owns it (book:
 *  rumors on an asset that is not a main character use the preparer's esteem rank). Public for
 *  the prep form's asset list. */
export function rumorRank(
	asset: Pick<Asset, 'is_main_character' | 'owner_id'>,
	preparerID: number | null,
	rankings: Ranking[],
): RankSource | null {
	if (asset.is_main_character) {
		const rank = rankOf(rankings, 'esteem', asset.owner_id);
		return rank == null ? null : { playerID: asset.owner_id, category: 'esteem', rank, from: 'hard' };
	}
	const rank = rankOf(rankings, 'esteem', preparerID);
	return rank == null ? null : { playerID: preparerID, category: 'esteem', rank, from: 'easy' };
}

/** What the plan's own formula gives, with no roll consulted. Null when it can't be
 *  worked out (a rank not loaded, an asset not on the board), and for the two plans
 *  that never roll. */
function formula(plan: Plan, env: DifficultyEnv, opts: DifficultyOpts): DifficultyView | null {
	const { rankings } = env;

	switch (plan.plan_type) {
		case 'seek_answers':
		case 'spread_propaganda':
		case 'propose_decree':
		case 'host_festivity':
			return ownRankView(plan.plan_type, plan.preparer_id, rankings);

		case 'exchange_courtiers':
		case 'propose_duel': {
			const source = targetPlayerRank(plan.plan_type, plan.target_player_id, rankings);
			return source && viewAtStop(source);
		}

		case 'spread_rumors': {
			const target = env.assets.find((a) => a.id === plan.target_asset_id);
			if (target == null) return null;
			const source = rumorRank(target, plan.preparer_id, rankings);
			return source && viewAtStop(source);
		}

		case 'chronicle_histories': {
			// The HIGHER of the knowledge rank and the artifacts invoked, not their sum: the
			// invocations only count once they pass the rank, so the push is the excess.
			const base = ownRankView(plan.plan_type, plan.preparer_id, rankings);
			if (base == null) return null;
			const invoked =
				opts.invokedCount ?? (parseResolutionData(plan).chronicle_histories?.invoked_artifact_ids ?? []).length;
			return pushed(base, [{ delta: Math.max(invoked - base.value, 0), cause: { kind: 'artifacts' } }]);
		}

		case 'make_introductions':
			// A plan with no peers recorded counts as one, as the server does.
			return introductionsView(Math.max(parseMakeIntroductionsData(plan).peer_count ?? 0, 1));

		case 'make_demands':
			return demandFormula(plan, env);

		// No dice, so no difficulty: Make War resolves the moment it begins, and
		// Clandestinely Liaise is four choices with no roll at all.
		case 'make_war':
		case 'clandestinely_liaise':
			return null;
	}
}

/** The target plan's own difficulty, plus the gap in power when its preparer outranks
 *  the demander (game.MakeDemandsDifficulty), kept to 1–6. The target plan's own piece is the
 *  base (its rank, and whatever moves it); what the demand adds is the gap. */
function demandFormula(plan: Plan, env: DifficultyEnv): DifficultyView | null {
	const target = env.plans.find((p) => p.id === plan.targeted_plan_id);
	// A demand can't target a demand (the server refuses it), so there is nothing to read.
	if (target == null || target.plan_type === 'make_demands') return null;

	// A target with no roll of its own (a liaison) is 0: only the gap is left to count.
	const own = formula(target, env, {});
	if (own == null && target.plan_type !== 'clandestinely_liaise' && target.plan_type !== 'make_war') return null;

	const demanderRank = rankOf(env.rankings, 'power', plan.preparer_id);
	const targetRank = rankOf(env.rankings, 'power', target.preparer_id);
	if (demanderRank == null || targetRank == null) return null;

	const gap = targetRank < demanderRank ? demanderRank - targetRank : 0;
	const cause: PushCause = { kind: 'gap', outranker: target.preparer_id, outranked: plan.preparer_id };

	if (own == null) {
		// Nothing to start from: the gap is all there is, and a difficulty is never below 1.
		const value = clamp(gap);
		return { value, base: gap > 0 ? 0 : value, rank: null, pushes: gap > 0 ? [{ change: value, cause }] : [] };
	}
	return pushed(own, [{ delta: gap, cause }]);
}

/**
 * The difficulty a plan's roll is set at, or will be, and what it is made of. Null when there
 * is nothing to show: the plan never rolls, or what it is worked out from isn't on this
 * client yet and no roll exists to read it from.
 *
 * Once a roll has been made for this plan, its value is the one returned, so the client
 * can only be wrong before it:
 *  - the VOTE's outcome once it has revealed (`adjusted_difficulty`), as a push, so the piece
 *    and the dice panel's "5, up from 3 by the vote" never disagree. The ballot is hidden and
 *    the adjusted value is only written when the last vote lands, so a roll carries none before
 *    the reveal and the base shows until then;
 *  - the roll's value even when the formula could not be worked out, with no rank behind it;
 *  - no rank and no pushes when the formula disagrees with the roll (the plan not yet
 *    refetched after a cast): a rank that explains a number that is not on screen is worse
 *    than none.
 */
export function planDifficulty(plan: Plan, env: DifficultyEnv, opts: DifficultyOpts = {}): DifficultyView | null {
	const view = formula(plan, env, opts);
	const roll = env.activeRoll;
	if (roll == null || roll.plan_id !== plan.id) return view;

	const rolled = clamp(roll.difficulty);
	const agreed: DifficultyView =
		view != null && view.value === rolled ? view : { value: rolled, base: rolled, rank: null, pushes: [] };
	const adjusted = roll.adjusted_difficulty;
	if (adjusted == null || clamp(adjusted) === rolled) return agreed;
	return pushed(agreed, [{ delta: clamp(adjusted) - rolled, cause: { kind: 'vote' } }]);
}

/**
 * Whether THIS plan's dice are still to land: the window in which a plan shows its meter
 * and its "What can happen". `rollOutcome` on the page follows whichever plan-linked roll
 * is on the table, so on its own it brings them back when another plan's roll opens (a
 * counter-propaganda rolls while the plan it answers still owes steps). So a roll that
 * belongs to another plan is not read, and a plan whose choices are committed has landed.
 */
export function diceNotYetLanded(
	plan: Plan,
	ctx: { rollOutcome: 'make' | 'mar' | null; activeRoll: DiceRoll | null },
): boolean {
	const roll = ctx.activeRoll;
	const mine = roll != null && roll.plan_id === plan.id;
	if (mine && roll.outcome != null) return false;
	if (ctx.rollOutcome != null && (roll == null || mine)) return false;
	return !choicesCommitted(parseResolutionData(plan));
}
