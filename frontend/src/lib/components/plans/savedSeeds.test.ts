import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { SAVED_OWNER_KEY, pruneSaved, savedKey, writeSaved } from '#lib/savedText.svelte.js';
import Amend from './decree/Amend.svelte';
import Arrival from './introductions/Arrival.svelte';
import AuthorMarginalia from './introductions/AuthorMarginalia.svelte';
import LateArrivalStep from '../LateArrivalStep.svelte';
import NamePeers from './introductions/NamePeers.svelte';
import SeekPreRoll from './seek/PreRoll.svelte';
import PreRollStep from './shared/PreRollStep.svelte';

/*
 * What a plan step's fields open with, when they start from something other than blank or
 * hold more than one thing: rendered with a seated viewer and a stubbed device store.
 */

const ME = { gameID: 1, playerID: 2 };

beforeEach(() => {
	const entries = new Map<string, string>();
	vi.stubGlobal('window', {
		localStorage: {
			getItem: (k: string) => entries.get(k) ?? null,
			setItem: (k: string, v: string) => entries.set(k, v),
			removeItem: (k: string) => entries.delete(k),
			key: (i: number) => [...entries.keys()][i] ?? null,
			get length() {
				return entries.size;
			},
		},
	});
});
afterEach(() => vi.unstubAllGlobals());

const save = (scope: string, text: string, base = '') => writeSaved(savedKey(ME, scope), text, base);

function draw(component: unknown, props: object): string {
	const context = new Map([[SAVED_OWNER_KEY, () => ME]]);
	return render(component as Component<Record<string, unknown>>, { props: { ...props }, context }).body;
}

const plan = { id: 9 };

describe('the arrival form', () => {
	const arrival = (draft: { id: string; name: string }) =>
		draw(Arrival, {
			ctx: { gameID: '1', plans: [], players: [] },
			plan,
			scene: { arrivingDraft: draft, arrivalsOwed: 2 },
		});

	it('names the arriving peer from the pre-roll, with what was typed for them', () => {
		save('plan:9:arrival:d1:marginalia', 'Owes everyone');
		const body = arrival({ id: 'd1', name: 'Lady Vane' });
		expect(body).toContain('Lady Vane');
		expect(body).toContain('Owes everyone');
		// The name is sent with the marginalia, so with both in hand the button is live.
		expect(/<button[^>]*action-btn primary[^>]*>/.exec(body)?.[0]).not.toContain('disabled');
	});

	it('starts the next peer blank', () => {
		save('plan:9:arrival:d1:marginalia', 'Owes everyone');
		const body = arrival({ id: 'd2', name: 'Lord Pell' });
		expect(body).toContain('Lord Pell');
		expect(body).not.toContain('Owes everyone');
	});
});

describe('the marginalia a mar owes', () => {
	const author = (draft: { id: string; name: string }) =>
		draw(AuthorMarginalia, {
			ctx: { gameID: '1', players: [], plans: [] },
			plan,
			draft,
			scene: { outcomeFor: () => ({ outcome: 'other_retinue' }), unresolvedDrafts: [] },
		});

	it('keeps what was typed for one newcomer off the form of another', () => {
		save('plan:9:author:d1', 'A cousin with debts');
		expect(author({ id: 'd1', name: 'Lady Vane' })).toContain('A cousin with debts');
		expect(author({ id: 'd2', name: 'Lord Pell' })).not.toContain('A cousin with debts');
	});
});

describe('the amend box', () => {
	const amend = (nextAmender: number, lawText = 'No hats indoors.') =>
		draw(Amend, { ctx: {}, plan, scene: { myAmendTurn: true, nextAmender, lawText } });

	it('opens on the law as it stands', () => {
		expect(amend(2)).toMatch(/<textarea[^>]*>No hats indoors\.<\/textarea>/);
	});

	it('gives each amender their own rewrite', () => {
		save('plan:9:amend:2', 'No hats at all.', 'No hats indoors.');
		expect(amend(2)).toContain('No hats at all.');
		expect(amend(3)).not.toContain('No hats at all.');
	});

	it('does not offer a rewrite of wording that has changed since', () => {
		save('plan:9:amend:2', 'No hats at all.', 'No hats indoors.');
		const body = amend(2, 'No hats, save the crown.');
		expect(body).toContain('No hats, save the crown.');
		expect(body).not.toContain('No hats at all.');
	});
});

describe('the peer names', () => {
	const names = () => {
		const body = draw(NamePeers, { ctx: { gameID: '1' }, plan, scene: { miPeerCountTarget: 3 } });
		return [...body.matchAll(/<input[^>]*>/g)].map((m) => /value="([^"]*)"/.exec(m[0])?.[1] ?? '');
	};

	it('shows what was typed, each name in its slot', () => {
		save('plan:9:peers', JSON.stringify(['Typed Vane', 'Typed Pell']));
		expect(names()).toEqual(['Typed Vane', 'Typed Pell', '']);
	});

	it('opens blank when what was saved is not a list', () => {
		save('plan:9:peers', '{}');
		expect(names()).toEqual(['', '', '']);
	});
});

describe('the pre-roll fields', () => {
	const fields = [{ key: 'narration', label: 'Your research', placeholder: '', max: 100, draft: 'Sketched' }];
	const preRoll = (ctx: { copy?: boolean }) =>
		draw(PreRollStep, { title: 't', prompt: 'p', fields, canAct: true, ctx, step: '9:preroll', onSubmit: () => {} });

	it('shows what was typed over the sketch', () => {
		save('plan:9:preroll', JSON.stringify({ narration: 'Typed since' }));
		expect(preRoll({})).toContain('Typed since');
	});

	it('shows a watcher’s copy nothing of the viewer’s own', () => {
		save('plan:9:preroll', JSON.stringify({ narration: 'Typed since' }));
		expect(preRoll({ copy: true })).not.toContain('Typed since');
	});

	it.each(['null', '{"narration":5}', 'not json'])('falls back to the sketch on a saved %s', (stored) => {
		save('plan:9:preroll', stored);
		expect(preRoll({})).toMatch(/<textarea[^>]*>Sketched<\/textarea>/);
	});
});

// Seek Answers' research field asks for what the preparation note already says, so it starts
// from the note (owner, 2026-12-13). What was learned is new, and starts blank.
describe('the Seek Answers pre-roll', () => {
	const preRoll = (preparation_notes: string | null) => {
		const body = draw(SeekPreRoll, {
			ctx: {},
			plan: { id: 9, preparation_notes },
			scene: { isPreparer: true },
		});
		return [...body.matchAll(/<textarea[^>]*>([^<]*)<\/textarea>/g)].map((m) => m[1]);
	};

	it('opens the research on the preparation note, and what was learned blank', () => {
		expect(preRoll('Old ledgers.')).toEqual(['Old ledgers.', '']);
	});

	it('keeps what the player has typed over the note', () => {
		save('plan:9:preroll', JSON.stringify({ narration: 'The harbour books.' }));
		expect(preRoll('Old ledgers.')).toEqual(['The harbour books.', '']);
	});

	it('stays empty once the player has cleared it', () => {
		save('plan:9:preroll', JSON.stringify({ narration: '' }));
		expect(preRoll('Old ledgers.')).toEqual(['', '']);
	});

	it('starts empty with no note', () => {
		expect(preRoll(null)).toEqual(['', '']);
	});
});

describe('a delayed newcomer', () => {
	const step = (id: number, copy = false) =>
		draw(LateArrivalStep, {
			gameID: 1,
			row: 6,
			arrival: { id, name: 'Sir Oswin', player_id: 2, origin_plan_id: 9 },
			plans: [],
			players: [],
			copy,
		});

	it('keeps what was typed through a reload, though the introduction is over, until the row is left', () => {
		save('row:6:arrival:3:marginalia', 'Owes everyone');
		const at = (currentRow: number) =>
			pruneSaved({
				owner: ME,
				phase: 'main_event',
				currentRow,
				plans: [{ id: 9, status: 'resolved', plan_type: 'make_introductions' }],
			});
		at(6);
		expect(step(3)).toContain('Owes everyone');
		expect(step(4), 'the next newcomer on the row').not.toContain('Owes everyone');
		expect(step(3, true), 'a watcher’s copy').not.toContain('Owes everyone');
		at(7);
		expect(step(3)).not.toContain('Owes everyone');
	});
});
