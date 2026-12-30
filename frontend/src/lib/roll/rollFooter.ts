// rollFooter.ts
// What the dice roll's footer says about who can still add dice, from what the client holds. Pure
// (no Svelte), so DiceRollPanel and MainEventView read one rule and the tests can pin it.
//
// The server's rule is `playerCanCommit` (handler/rolls_stage.go): a player can commit while they hold
// an unleveraged, undestroyed asset or an unspent banked die. A player who is readied and cannot is
// readied automatically, cannot un-ready, and the roll never waits on them again: Round 16's "done with
// no way back", so they watch the first waitee's copy (DECISIONS, Screen anatomy, "Done, but you
// can still change it"; RULINGS, Dice rolls).

import type { Asset, BankedDie, DiceRoll, RollParticipant } from '#lib/api/index.js';
import type { StepHeading } from '#lib/table/stepHeading.js';
import { everyoneReady } from './rollRetry.js';

/** Whether `playerID` could still add a die to the roll. Assets are public to every viewer, so those
 *  are known for anyone. Banked dice are private (`GET /tables/:id/banked-dice` lists only the
 *  caller's own, and only Clandestinely Liaise's leverage_partner option makes one), so pass them
 *  for the viewer's own row and `null` for anyone else's: another player's banked die is then
 *  unknown, and counts as none. */
export function canAddDice(playerID: number | null, assets: Asset[], bankedDice: BankedDie[] | null): boolean {
	if (playerID == null) return false;
	if (assets.some((a) => a.owner_id === playerID && !a.is_destroyed && !a.is_leveraged)) return true;
	return (bankedDice ?? []).some((b) => b.used_at == null);
}

/** A readied participant who can add nothing: the one who watches a copy, and the one the roll's list
 *  says "no dice left" of. A player not readied is never this, however empty their hand. */
export function isDoneWithNoWayBack(
	participant: RollParticipant | null | undefined,
	assets: Asset[],
	bankedDice: BankedDie[] | null,
): boolean {
	return !!participant && participant.is_ready && !canAddDice(participant.player_id, assets, bankedDice);
}

/** One line of the roll's list of players: the side (the actor, aid, interfere, or "choosing…" before
 *  one is picked), and "no dice left" once readied with nothing to add. The same words on every screen,
 *  the actor's own included, so no text is written for one viewer. "Left" is always true: every player
 *  holds a main character, so having no dice means everything is leveraged (DECISIONS, Screen anatomy).
 *  A readied player with no side and nothing to add reads "no dice left" alone. One with dice left who
 *  passed reads "passed": the built list said "no dice" of them too, which was untrue (the owner's
 *  ruling words only the case where nothing is left; see the PR's open question).
 *  `bankedFor` is the player whose banked dice the caller holds (the viewer), or null. */
export function rollRosterStatus(
	p: RollParticipant,
	actorID: number,
	assets: Asset[],
	bankedDice: BankedDie[] | null,
	bankedFor: number | null,
): string {
	const NO_DICE = 'no dice left';
	const done = isDoneWithNoWayBack(p, assets, p.player_id === bankedFor ? bankedDice : null);
	if (p.player_id === actorID) return done ? `actor · ${NO_DICE}` : 'actor';
	if (p.intent == null) return !p.is_ready ? 'choosing…' : done ? NO_DICE : 'passed';
	return done ? `${p.intent} · ${NO_DICE}` : p.intent;
}

/** Whose screen a plan roll draws as a grey, inert copy for this viewer, or null for their own.
 *
 *  A participant who is readied and has no dice left can't change anything, and the roll no longer
 *  waits on them, so (round 16: done, with no way back) they watch a copy of the FIRST player it does
 *  wait on: `heading.copyOf`, the same first waitee the Shake-Up copies and the who-line names first,
 *  so when that player readies it moves to the next with no reload. Everyone else keeps their own
 *  screen: a participant readied WITH dice left (their Ready can still be reopened, so the green
 *  button is theirs), one still to ready, and a bystander who is no participant. The actor is no
 *  exception (RULINGS, Dice rolls). Only the open leverage stage of a plan roll on an
 *  `await_dice_roll` row: the vote's screen is already the roller's for everyone, and the Shake-Up's
 *  roll is ShakeUpView's own copy.
 *
 *  A roll with every participant ready is nobody's to watch: nothing waits on anyone, so there is no
 *  first waitee to copy, and a roll left that way (its settling failed) gives each participant their
 *  own screen, whose button tries the roll again (lib/roll/rollRetry.ts).
 *
 *  `heading` is the open step's heading the roll draws (null while a takeover holds the heading, which
 *  means the roll isn't the open step). */
export function rollCopyOf(args: {
	roll: DiceRoll | null;
	rowKind: string | undefined;
	heading: StepHeading | null;
	participants: RollParticipant[];
	viewerID: number | null;
	assets: Asset[];
	bankedDice: BankedDie[];
}): number | null {
	const { roll, rowKind, heading, participants, viewerID, assets, bankedDice } = args;
	if (!roll || roll.is_shake_up || roll.stage !== 'leverage' || rowKind !== 'await_dice_roll') return null;
	if (everyoneReady(roll, participants)) return null;
	const copyOf = heading?.watching ? heading.copyOf : null;
	if (copyOf == null || !participants.some((p) => p.player_id === copyOf)) return null;
	const me = participants.find((p) => p.player_id === viewerID);
	return isDoneWithNoWayBack(me, assets, bankedDice) ? copyOf : null;
}

/** Whether an aid commit would flip a readied player back to unready: someone readied on the other side
 *  (an interferer) who could still commit. The server does exactly this after every commit
 *  (`runAutoUnreadySweep` in handler/rolls_stage.go: readied, opposing side, `playerCanCommit`), so the
 *  roller's commit then does not roll even when everyone else was readied. Banked dice are private, so an
 *  interferer whose only die is banked is missed (accepted: owner, 2026-12-04). The roller always aids. */
export function aidCommitWouldUnready(participants: RollParticipant[], actorID: number, assets: Asset[]): boolean {
	return participants.some(
		(p) => p.player_id !== actorID && p.is_ready && p.intent === 'interfere' && canAddDice(p.player_id, assets, null),
	);
}
