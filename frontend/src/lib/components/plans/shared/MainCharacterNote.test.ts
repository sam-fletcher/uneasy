import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import MainCharacterNote from './MainCharacterNote.svelte';

// The line under a picker's button when the peer chosen is a main character (ruled
// 2026-12-02). "your" is the screen's player (currentPlayerID), so a copy reads as the copied
// player's screen does; another player's main character names its owner.

const PREPARER = 1;
const TARGET = 2;
const PLAYERS = [
	{ id: PREPARER, display_name: 'ravi' },
	{ id: TARGET, display_name: 'sol' },
];
const peer = (over: Record<string, unknown> = {}) => ({
	id: 6,
	name: 'Dame Orr',
	owner_id: PREPARER,
	asset_type: 'peer',
	is_destroyed: false,
	is_main_character: true,
	...over,
});
const renderNote = (asset: unknown, currentPlayerID: number | null) =>
	render(MainCharacterNote, { props: { asset: asset as never, currentPlayerID, players: PLAYERS as never } }).body;
const said = (html: string) =>
	html
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<[^>]+>/g, '')
		.replace(/\s+/g, ' ')
		.trim();

describe('the main-character line', () => {
	it("says the screen's own main character is yours, and that you choose its replacement", () => {
		expect(said(renderNote(peer({ owner_id: PREPARER }), PREPARER))).toBe(
			"Dame Orr is your main character: you'll choose a new one once this plan ends.",
		);
	});

	it("names another player's main character by its owner, who chooses the replacement", () => {
		expect(said(renderNote(peer({ owner_id: TARGET }), PREPARER))).toBe(
			"Dame Orr is sol's main character: they'll choose a new one once this plan ends.",
		);
	});

	it('reads "your" from the copied player, not from whoever is looking', () => {
		// A copy of sol's screen: the peer is sol's, so the copy says "your" as sol's screen does.
		expect(said(renderNote(peer({ owner_id: TARGET }), TARGET))).toBe(
			"Dame Orr is your main character: you'll choose a new one once this plan ends.",
		);
	});

	it('is absent for an ordinary peer', () => {
		expect(said(renderNote(peer({ is_main_character: false }), PREPARER))).toBe('');
	});

	it('is absent while no peer is chosen', () => {
		expect(said(renderNote(null, PREPARER))).toBe('');
		expect(said(renderNote(undefined, PREPARER))).toBe('');
	});
});
