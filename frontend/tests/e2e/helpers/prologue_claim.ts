// What a claimant's picker would show for each card of a tile, for a spec that claims through
// the API rather than the sheet. The server refuses a claim that carries no `expected_outcomes`
// (and one whose outcomes differ from its own), so a spec that claims has to say what the picker
// showed. The rule is game/prologue_slots.go; src/lib/prologue/choosing.ts (slotOutcome) mirrors it,
// and so does this, in the three lines a helper needs.

import type { APIRequestContext } from '@playwright/test';

type Card = { suit: string; value: string };

export async function expectedOutcomes(
	req: APIRequestContext,
	gameID: number,
	playerID: number,
	choice: { cards: Card[] },
): Promise<{ suit: string; value: string; outcome: 'make' | 'take' | 'any' }[]> {
	const { cards } = await (await req.get(`/api/tables/${gameID}/prologue/cards`)).json();
	const { round } = await (await req.get(`/api/tables/${gameID}/prologue/sheets`)).json();
	return choice.cards.map((c) => {
		const held = cards.find(
			(h: { card_suit: string; card_value: string }) => h.card_suit === c.suit && h.card_value === c.value,
		);
		const outcome = !held ? 'make' : held.player_id === playerID || held.moved_round === round ? 'any' : 'take';
		return { suit: c.suit, value: c.value, outcome };
	});
}

/** A note for every card of a tile, for a claim made over the API. The server reads one only for a
 *  card that is a take (it refuses a take with none), and ignores the rest, so a spec that does not
 *  know which of its cards will be takes can send one for each. */
export function takeNotes(choice: { cards: Card[] }): { suit: string; value: string; text: string }[] {
	return choice.cards.map((c) => ({ suit: c.suit, value: c.value, text: 'Because the tile says so' }));
}
