import { describe, expect, it } from 'vitest';
import { ApiError } from '#lib/api/client.js';
import type { Asset, Player, PlayerCardRow, PrologueSheet } from '#lib/api/index.js';
import type { PrologueClaimOutcome } from './claimApply.js';
import { ClaimSheet, type ClaimBody, type ClaimSheetInputs } from './claimSheet.svelte';

// A peer is a heart that a claim makes or takes: its gainer picks the track it serves on, and a
// made one also writes a marginalia (owner, 2026-12-10, "Points replace ANY: the screens"). Tiles:
// "seaside" has two hearts, "capital" one heart and one club, "plains" none. Viewer is player 1.
const SHEET: PrologueSheet = {
	type: 'hailing_from',
	display_name: 'Hailing From',
	choice_asset_type: 'Holding',
	choices: [
		{
			id: 'seaside',
			name: 'By the Seaside',
			description: '',
			cards: [
				{ suit: 'H', value: 'J' },
				{ suit: 'H', value: 'A' },
			],
		},
		{
			id: 'capital',
			name: 'In the Capital',
			description: '',
			cards: [
				{ suit: 'H', value: 'K' },
				{ suit: 'C', value: 'K' },
			],
		},
		{
			id: 'plains',
			name: 'The Plains',
			description: '',
			cards: [
				{ suit: 'C', value: 'Q' },
				{ suit: 'D', value: 'J' },
			],
		},
	],
};

const player = (id: number, display_name: string) => ({ id, display_name }) as Player;
const held = (player_id: number, suit: 'C' | 'D' | 'H', value: string, moved_round: number | null = null) =>
	({ id: player_id * 100, game_id: 1, player_id, card_suit: suit, card_value: value, moved_round }) as PlayerCardRow;
const asset = (id: number, suit: string, value: string, name: string, marginalia = 1) =>
	({
		id,
		name,
		linked_card_suit: suit,
		linked_card_value: value,
		marginalia: Array.from({ length: marginalia }, (_, i) => ({ id: i })),
		is_destroyed: false,
	}) as unknown as Asset;

function rig(
	tile: string,
	table: { cards?: PlayerCardRow[]; assets?: Asset[]; round?: number } = {},
	refuseFirstClaim = false,
) {
	let refused = !refuseFirstClaim;
	const choice = SHEET.choices.find((c) => c.id === tile)!;
	const inputs: ClaimSheetInputs = {
		gameID: 'g1',
		sheet: SHEET,
		choice,
		cards: table.cards ?? [],
		assets: table.assets ?? [],
		players: [player(1, 'alice'), player(2, 'bob')],
		currentPlayerID: 1,
		round: table.round ?? 2,
		tileClaimedBy: null,
	};
	const bodies: ClaimBody[] = [];
	const sheet = new ClaimSheet(inputs, {
		suggestions: async () => ({ suggestions: [] }),
		choose: async (_g, body) => {
			bodies.push(body);
			if (!refused) {
				refused = true;
				throw new ApiError('This tile changed while you were choosing.', 409);
			}
			return {} as PrologueClaimOutcome;
		},
		refresh: async () => {},
		submitted: () => {},
	});
	sheet.seedFor(choice.id);
	return { sheet, bodies };
}

/** Fill every step but the peers', as the player would. */
function fillOthers(sheet: ClaimSheet) {
	sheet.assetText = 'The Gilded Gate';
	sheet.assetMarginalia = 'Always open';
	for (const slot of sheet.cardSlots) {
		if (sheet.outcomeOf(slot) === 'make') slot.text = `name ${slot.suit}${slot.value}`;
		if (sheet.takeNeedsNote(slot)) slot.note = `why ${slot.suit}${slot.value}`;
	}
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('a made peer', () => {
	it('is not complete until its track is picked, and then not until its marginalia is written', () => {
		const { sheet } = rig('capital');
		fillOthers(sheet);
		const peer = sheet.cardSlots[0];
		const step = () => sheet.steps.find((s) => s.key === 'card:H::K')!;
		expect(sheet.gainsPeerFrom(peer)).toBe(true);
		expect(sheet.writesPeerNoteFor(peer)).toBe(true);
		expect(step().complete, 'named, but no track').toBe(false);
		expect(sheet.ready).toBe(false);
		sheet.pickTrack(peer, 'esteem');
		expect(step().complete, 'a track, but no marginalia').toBe(false);
		peer.peerNote = '   ';
		expect(step().complete, 'a blank marginalia is none').toBe(false);
		peer.peerNote = 'Sings your praises';
		expect(step().complete).toBe(true);
		expect(sheet.ready).toBe(true);
	});

	it('a card that is not a heart asks for nothing of the kind', () => {
		const { sheet } = rig('capital');
		const club = sheet.cardSlots[1];
		expect(sheet.gainsPeerFrom(club)).toBe(false);
		expect(sheet.writesPeerNoteFor(club)).toBe(false);
	});

	it('sends its track and marginalia, trimmed, with the claim', async () => {
		const { sheet, bodies } = rig('capital');
		fillOthers(sheet);
		sheet.pickTrack(sheet.cardSlots[0], 'knowledge');
		sheet.cardSlots[0].peerNote = '  Reads every letter  ';
		sheet.claim();
		await flush();
		expect(bodies).toHaveLength(1);
		expect(bodies[0].peer_tracks).toEqual([{ suit: 'H', value: 'K', track: 'knowledge' }]);
		expect(bodies[0].peer_notes).toEqual([{ suit: 'H', value: 'K', text: 'Reads every letter' }]);
	});

	it('picking another track keeps the marginalia that was written, and sends the new track', async () => {
		const { sheet, bodies } = rig('capital');
		fillOthers(sheet);
		const peer = sheet.cardSlots[0];
		sheet.pickTrack(peer, 'power');
		peer.peerNote = 'Keeps the garrison loyal';
		sheet.pickTrack(peer, 'esteem');
		expect(peer.peerNote).toBe('Keeps the garrison loyal');
		sheet.claim();
		await flush();
		expect(bodies[0].peer_tracks[0].track).toBe('esteem');
	});
});

describe('a tile with two hearts', () => {
	it('has two peer steps, and Claim waits for both', async () => {
		const { sheet, bodies } = rig('seaside');
		fillOthers(sheet);
		const [a, b] = sheet.cardSlots;
		expect(sheet.steps.filter((s) => s.kind === 'card' && !s.complete)).toHaveLength(2);
		sheet.pickTrack(a, 'power');
		a.peerNote = 'one';
		expect(sheet.ready, 'the second peer still has nothing').toBe(false);
		sheet.pickTrack(b, 'esteem');
		b.peerNote = 'two';
		expect(sheet.ready).toBe(true);
		sheet.claim();
		await flush();
		expect(bodies[0].peer_tracks).toEqual([
			{ suit: 'H', value: 'J', track: 'power' },
			{ suit: 'H', value: 'A', track: 'esteem' },
		]);
		expect(bodies[0].peer_notes.map((n) => n.text)).toEqual(['one', 'two']);
	});
});

describe('a take of a peer', () => {
	const table = { cards: [held(2, 'H', 'K', 1)], assets: [asset(7, 'H', 'K', 'Lady Joan')] };

	it('asks for a track and no marginalia of its own: the take note is its one', async () => {
		const { sheet, bodies } = rig('capital', table);
		fillOthers(sheet);
		const peer = sheet.cardSlots[0];
		expect(sheet.outcomeOf(peer)).toBe('take');
		expect(sheet.gainsPeerFrom(peer)).toBe(true);
		expect(sheet.writesPeerNoteFor(peer)).toBe(false);
		expect(sheet.ready, 'noted, but no track').toBe(false);
		sheet.pickTrack(peer, 'power');
		expect(sheet.ready).toBe(true);
		sheet.claim();
		await flush();
		expect(bodies[0].peer_tracks).toEqual([{ suit: 'H', value: 'K', track: 'power' }]);
		expect(bodies[0].peer_notes, 'no second marginalia').toEqual([]);
		expect(bodies[0].take_notes).toEqual([{ suit: 'H', value: 'K', text: 'why HK' }]);
	});

	it('is a step to open even when the asset has no room for a note: the track is still asked', () => {
		const full = { cards: [held(2, 'H', 'K', 1)], assets: [asset(7, 'H', 'K', 'Lady Joan', 4)] };
		const { sheet } = rig('capital', full);
		const step = sheet.steps.find((s) => s.key === 'card:H::K')!;
		expect(sheet.isPlainRow(step)).toBe(false);
		expect(step.complete).toBe(false);
	});
});

describe('a slot with no asset', () => {
	it('asks for no track, and a heart that is a no-asset slot is a plain finished row', () => {
		// Alice already holds the K of hearts: nothing to make or take.
		const { sheet, bodies } = rig('capital', { cards: [held(1, 'H', 'K', 1)] });
		const slot = sheet.cardSlots[0];
		expect(sheet.outcomeOf(slot)).toBe('any');
		expect(sheet.gainsPeerFrom(slot)).toBe(false);
		const step = sheet.steps.find((s) => s.key === 'card:H::K')!;
		expect(step.complete).toBe(true);
		expect(sheet.isPlainRow(step)).toBe(true);
		fillOthers(sheet);
		expect(sheet.ready).toBe(true);
		sheet.claim();
		return flush().then(() => {
			expect(bodies[0].peer_tracks).toEqual([]);
		});
	});
});

describe('a tile with no heart', () => {
	it('still sends both lists, empty: a body with no field at all is an old tab’s', async () => {
		const { sheet, bodies } = rig('plains');
		fillOthers(sheet);
		expect(sheet.ready).toBe(true);
		sheet.claim();
		await flush();
		expect(bodies[0].peer_tracks).toEqual([]);
		expect(bodies[0].peer_notes).toEqual([]);
	});
});

describe('a stale refusal and re-snapshot', () => {
	it('keeps the picked track and the typed marginalia of a made peer', async () => {
		const { sheet, bodies } = rig('capital', {}, true);
		fillOthers(sheet);
		const peer = sheet.cardSlots[0];
		sheet.pickTrack(peer, 'esteem');
		peer.peerNote = 'Sings your praises';
		sheet.claim();
		await flush();
		expect(sheet.error).toContain('changed while you were choosing');
		expect(peer.track).toBe('esteem');
		expect(peer.peerNote).toBe('Sings your praises');
		expect(sheet.ready, 'still ready: nothing typed was lost').toBe(true);
		// And the retry sends them.
		sheet.claim();
		await flush();
		expect(bodies).toHaveLength(2);
		expect(bodies[1].peer_tracks).toEqual([{ suit: 'H', value: 'K', track: 'esteem' }]);
		expect(bodies[1].peer_notes).toEqual([{ suit: 'H', value: 'K', text: 'Sings your praises' }]);
	});
});
