import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { ChatPost, Plan, Player } from '#lib/api/index.js';
import type { RollState } from '#lib/roll/rollsSeen.svelte.js';
import ChatPanel from './ChatPanel.svelte';

vi.mock('#lib/api/index.js', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/api/index.js')>()),
	updateReadMarker: vi.fn(async () => ({ last_read_post_id: 0 })),
}));

/*
 * A roll's line, as the feed draws it before and after the player has seen the dice (DECISIONS "The roll's
 * sheet"). Server render: structure and words; the browser spec (roll_line.spec.ts) has the line changing.
 */

const players = [{ id: 1, game_id: 1, account_id: 1, display_name: 'Ash', seat_order: 1 } as Player];

const roll: ChatPost = {
	id: 5,
	game_id: 1,
	row_number: 1,
	plan_id: 4,
	scene_id: null,
	author_id: null,
	body: '@@1|Ash@@ rolled 4 vs difficulty 4 → Make',
	created_at: new Date().toISOString(),
	severity: 75,
	system_code: 'roll.resolved',
	system_data: { roll_id: 12, effective_difficulty: 4, dice_for: 5, dice_against: 0 },
	speaking_as_asset_id: null,
	voice: null,
	mentioned_player_ids: [],
};

/** The feed's text and tags, for a player whose list says `state` of the roll. */
function feed(state: RollState | undefined, plans: Plan[] = [], post: ChatPost = roll) {
	const html = render(ChatPanel, {
		props: {
			gameID: 1,
			feed: {
				gameID: 1,
				posts: [post],
				mode: 'live',
				hasMoreBefore: false,
				hasMoreAfter: false,
				lastReadPostID: 999,
				initialReadMarker: 999,
				loadingOlder: false,
				syncedAt: null,
				syncedTo: null,
				ownPosts: [],
			},
			players,
			currentPlayerID: 1,
			chatWindow: 1,
			typingLabel: '',
			plans,
			rollsSeen: state && { state: () => state, ask: () => {} },
		},
	}).body.replace(/<!--[\s\S]*?-->/g, '');
	const line = html.slice(html.indexOf('data-code="roll.resolved"'), html.indexOf('time-chip log-time'));
	return {
		words: line.replace(/^[^>]*>/, '').replace(/<[^>]*>/g, ''),
		// The rest of the line: its button, if it has one.
		after: html.slice(html.indexOf('time-chip log-time'), html.indexOf('</div>', html.indexOf('time-chip log-time'))),
	};
}

describe('a roll’s line in the chat', () => {
	it.each(['unseen', 'asking'] as const)('keeps the result of an %s roll back, with the way to the dice', (state) => {
		const { words, after } = feed(state);
		expect(words).toContain('Ash rolled five dice against difficulty 4.');
		expect(words).not.toContain('Make');
		expect(after).toContain('See the dice');
		expect(after).toContain('aria-haspopup="dialog"');
	});

	it.each(['seen', 'revealed'] as const)('says the result of a %s roll, and keeps the way to it', (state) => {
		const { words, after } = feed(state);
		expect(words).toContain('Ash rolled 4 vs difficulty 4 → Make');
		expect(after).toContain('See the dice');
	});

	it('has the button on a line from before posts counted their dice', () => {
		const old = { ...roll, system_data: { roll_id: 12, effective_difficulty: 4 } };
		const { words, after } = feed('unseen', [], old);
		expect(words).toContain('→ Make');
		expect(after).toContain('See the dice');
	});

	it('draws a duel’s roll as any log line, seen or not', () => {
		const { words, after } = feed('unseen', [{ id: 4, plan_type: 'propose_duel' } as Plan]);
		expect(words).toContain('→ Make');
		expect(after).not.toContain('<button');
	});
});
