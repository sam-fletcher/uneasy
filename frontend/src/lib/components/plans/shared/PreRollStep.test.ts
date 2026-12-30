import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import PreRollStep from './PreRollStep.svelte';
import { screenContext } from '#lib/plans/screenPlayerContext.js';
import { text } from '#lib/testing/html.js';
import type { Player } from '#lib/api/index.js';

/*
 * The pre-roll step is shared by Spread Propaganda and Spread Rumors, so what it
 * promises is checked once here: the actor gets the book's prompt, one field per
 * entry, and a submit that is dead until every field has text; everyone else gets
 * no form at all, and no line either: the open step's heading says who is owed.
 * Rendered through svelte/server (no jsdom in this suite), so typing and the click
 * are out of reach; the real-browser pass covers them.
 */

const fields = [
	{ key: 'rumor', label: 'The rumor', placeholder: 'What are people about to be told?', max: 1000 },
	{ key: 'how', label: 'How you are spreading it', placeholder: 'In taverns?', max: 1000 },
];

const props = {
	title: 'Spread the rumor',
	prompt: "State the rumor you plan to spread and explain how you're spreading it.",
	fields,
	busy: false,
	ctx: { players: [], currentPlayerID: 1 },
	step: '9:preroll',
	onSubmit: () => {},
};

const ME = { id: 1, display_name: 'alice', token_color: null, seat_order: 0 } as never as Player;

describe('PreRollStep', () => {
	it('gives the actor the prompt, every field, and a submit that waits for text', () => {
		const { body } = render(PreRollStep, { props: { ...props, canAct: true } });
		expect(body).toContain('State the rumor you plan to spread');
		expect(body).toContain('The rumor');
		expect(body).toContain('How you are spreading it');
		expect(body.match(/<textarea/g)).toHaveLength(2);
		// Why the step exists, said to the person writing it.
		expect(body).toContain('The table reads this before anyone decides');
		expect(body).toMatch(/<button[^>]*disabled[^>]*>\s*Post &amp; open the roll/);
	});

	it('starts a field from its preparation sketch, and says so', () => {
		const sketched = [{ ...fields[0], draft: 'The duke owes money' }, fields[1]];
		const { body } = render(PreRollStep, {
			props: { ...props, fields: sketched, canAct: true, ctx: { players: [ME], currentPlayerID: ME.id } },
			context: screenContext(ME.id),
		});
		expect(body).toMatch(/<textarea[^>]*>The duke owes money<\/textarea>/);
		expect(text(body)).toContain('Starts from your preparation note');
	});

	// Spread Rumors' rumor: its prompt says "You can edit your draft." instead, so the "Laws, rumors
	// and tones" link sits alone under the box (owner, 2026-12-12).
	it('leaves the sketch line out where a field asks, and still starts from the sketch', () => {
		const sketched = [{ ...fields[0], draft: 'The duke owes money', draftLine: false }, fields[1]];
		const { body } = render(PreRollStep, { props: { ...props, fields: sketched, canAct: true } });
		expect(body).toMatch(/<textarea[^>]*>The duke owes money<\/textarea>/);
		expect(body).not.toContain('Starts from your preparation note');
	});

	it('gives everyone else no form, and no waiting line (the heading says who)', () => {
		const { body } = render(PreRollStep, { props: { ...props, canAct: false } });
		expect(body).not.toContain('<textarea');
		expect(body).not.toContain('<button');
		expect(body).not.toContain('about to');
		expect(body.replace(/<!--[\s\S]*?-->/g, '').trim()).toBe('');
	});
});
