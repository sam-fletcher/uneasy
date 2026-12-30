// rollLine.ts — a roll's line in the chat, the `roll.resolved` post, before and after the player has seen
// the dice (DECISIONS "The roll's sheet", "Who sees it, and when"; owner, 2026-12-27 and 2026-12-28).
// Until they have, the line says how many dice were thrown and against what, and not how they came out.
// It is for suspense, not secrecy: the post goes on carrying the result.
//
// Pure: no Svelte, no fetches. Whether this player has seen the roll is lib/roll/rollsSeen's to say.

import type { ChatPost, Plan } from '#lib/api/index.js';
import { countWord } from '#lib/components/plans/duel/shared.js';
import { capitalise } from '#lib/table/stepHeading.js';

export interface RollLine {
	rollID: number;
	/** The words that keep the result back, in the body's own markup (#lib/chat/logMarkup). Null for a line that
	 *  always says its result: a roll from before posts counted their dice, all marked seen when the sheet
	 *  shipped, and another player's Shake-Up roll. */
	keptBack: string | null;
	/** Of a Shake-Up roll's line, which has no plan: who rolled it. */
	rollerID?: number;
}

// What handler/system_posts.go `EmitRollResolved` writes after the roller's name.
const RESULT = / rolled \d+ vs difficulty \d+ → (?:Make|Mar)$/;
// And `EmitShakeUpRolled`, for a Shake-Up roll: everything from its dice on tells the result.
const SHAKE_UP_RESULT = / rolled \d+ dice → .*$/;

/** A press on the line's "See the dice": the roll's sheet, and not a tap on the line too, which would show
 *  its time. */
export function pressSeeTheDice(
	press: Pick<Event, 'stopPropagation'>,
	rollID: number,
	openRoll: ((rollID: number) => void) | undefined,
): void {
	press.stopPropagation();
	openRoll?.(rollID);
}

/**
 * A Shake-Up roll's line. Only its roller's keeps the result back (the roll is theirs, and the sheet
 * rises for nobody else); everyone's has "See the dice". Posts from before they carried the roll's id
 * stay plain log lines.
 */
function shakeUpLine(post: Pick<ChatPost, 'system_data' | 'body'>, viewerID: number | null): RollLine | null {
	const data = (post.system_data ?? {}) as Record<string, unknown>;
	const { roll_id: rollID, player_id: rollerID, dice_count: dice, category } = data;
	if (typeof rollID !== 'number' || typeof rollerID !== 'number') return null;
	const result = SHAKE_UP_RESULT.exec(post.body);
	if (rollerID !== viewerID || typeof dice !== 'number' || typeof category !== 'string' || !result) {
		return { rollID, keptBack: null, rollerID };
	}
	const who = post.body.slice(0, result.index);
	return {
		rollID,
		keptBack: `${who} rolled ${countWord(dice)} ${dice === 1 ? 'die' : 'dice'} for ${capitalise(category)} tokens.`,
		rollerID,
	};
}

/**
 * The post as a roll's line, which has "See the dice" under it; null for any other post, and for the lines
 * that stay plain log lines: the roll that ends a duel, whose dice were seen in the bouts, and a roll with no
 * plan that isn't the Shake-Up's. A duel's plan that isn't loaded yet can't be told apart here: until the
 * plans land, its line is a roll's line too.
 */
export function rollLine(
	post: Pick<ChatPost, 'system_code' | 'system_data' | 'body' | 'plan_id'>,
	plans: readonly Pick<Plan, 'id' | 'plan_type'>[],
	viewerID: number | null = null,
): RollLine | null {
	if (post.system_code === 'shake_up.rolled') return shakeUpLine(post, viewerID);
	if (post.system_code !== 'roll.resolved' || post.plan_id == null) return null;
	const data = (post.system_data ?? {}) as Record<string, unknown>;
	const rollID = data.roll_id;
	if (typeof rollID !== 'number') return null;
	if (plans.some((p) => p.id === post.plan_id && p.plan_type === 'propose_duel')) return null;

	const dice = data.dice_for;
	const difficulty = data.effective_difficulty;
	const result = RESULT.exec(post.body);
	if (typeof dice !== 'number' || typeof difficulty !== 'number' || !result) return { rollID, keptBack: null };
	const who = post.body.slice(0, result.index);
	return {
		rollID,
		keptBack: `${who} rolled ${countWord(dice)} ${dice === 1 ? 'die' : 'dice'} against difficulty ${difficulty}.`,
	};
}
