import { screenContext } from '#lib/plans/screenPlayerContext.js';

// The fixture for any panel test of a line that names who acts or who receives.
//
// A made Make Demands can hand a plan's two redirects to different players: a
// perform_steps winner (the stand-in, who makes the preparer's post-roll choices) and a
// keep_assets winner (the keeper, who receives what the plan would give the preparer).
// A line written for "the preparer" or for "you" reads right with no demand and wrong
// with one, and every one that slipped through (#107, #111, #114, #115, #118) was caught
// only by rendering a seat nobody had rendered. So render the line from every seat
// below, with and without the demand:
//
//     import { SEAT, SEATS, PLAYERS, withDemand, textOf, screenOf } from './standInFixture';
//     for (const seat of SEATS) textOf(renderFor(seat, { plans: withDemand(9) }))
//
// The default demand seats the stand-in and the keeper as two players who are neither
// the preparer nor each other, so every line names exactly one of them and a test can
// tell which. A real table drafts between only two players (the demander and the target
// plan's preparer), so it reaches the narrower splits: pass `{ keepAssets: SEAT.preparer }`
// for a stand-in who is not the keeper, `{ performSteps: SEAT.preparer }` for a keeper
// who is not the stand-in, and `{ keepAssets: SEAT.standIn }` for one player holding both.
//
// The helper the panels use to name these two is `planActors` (shared.ts); the server's
// are `AssetRecipientForPlan` and `actsForPreparer`. This file only builds the data.

/** The context a plan root publishes: whose screen is drawn, and whether it is a watcher's copy.
 *  A test that renders a panel or a step directly passes it, as `screenOf(ctx.currentPlayerID,
 *  ctx.copy)`, or no name reads "you" (PlayerName's `reader`). */
export const screenOf = (playerID: number | null, copy?: boolean) => screenContext(playerID, copy);

export const SEAT = { preparer: 1, standIn: 2, keeper: 3, other: 4 } as const;
export type Seat = (typeof SEAT)[keyof typeof SEAT];
export const SEATS: Seat[] = [SEAT.preparer, SEAT.standIn, SEAT.keeper, SEAT.other];

/** Names are lower-case and distinct, so a test can search the text for who a line names. */
export const NAME = { 1: 'ravi', 2: 'sol', 3: 'mel', 4: 'kit' } as const;

export const PLAYERS = SEATS.map((id) => ({
	id,
	display_name: NAME[id],
	token_color: 'red',
	seat_order: id,
}));

/**
 * A resolved, made Make Demands against `targetPlanID`, drafted by the keeper. The
 * stand-in holds perform_steps and the keeper holds keep_assets. The other two options go
 * to the fourth seat so the draft is complete, as the demand overlay needs.
 * Pass `winners` to hand the two redirects to other seats (say, the preparer keeps one).
 */
export function withDemand(targetPlanID: number, winners: { performSteps?: Seat; keepAssets?: Seat } = {}) {
	const performSteps = winners.performSteps ?? SEAT.standIn;
	const keepAssets = winners.keepAssets ?? SEAT.keeper;
	return [
		{
			id: 900 + targetPlanID,
			plan_type: 'make_demands',
			status: 'resolved',
			result: 'make',
			preparer_id: SEAT.keeper,
			targeted_plan_id: targetPlanID,
			resolution_data: JSON.stringify({
				make_demands: {
					draft_choices: [
						{ option: 'perform_steps', player_id: performSteps },
						{ option: 'keep_assets', player_id: keepAssets },
						{ option: 'control_leverage', player_id: SEAT.other },
						{ option: 'keep_or_change_target', player_id: SEAT.other },
					],
				},
			}),
		},
	];
}

/** Rendered markup as the words a player reads. */
export const textOf = (html: string) =>
	html
		.replace(/<!--.*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ');
