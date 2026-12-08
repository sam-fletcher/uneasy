import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { ToneTopic, ToneTopicStatus } from '#lib/api/index.js';
import TonesSheet from './TonesSheet.svelte';

/*
 * The Tones sheet has two shapes. Before the Main Event it is the grid you set
 * tones on; once they lock it is a list of what was set. Checked by what the
 * component emits. The sheet's frame (RetinueSheet) draws nothing until it is
 * open, so every case renders open.
 */

let nextID = 1;
const topic = (name: string, status: ToneTopicStatus, floor?: ToneTopicStatus, own?: ToneTopicStatus): ToneTopic => ({
	id: nextID++,
	game_id: 1,
	topic: name,
	status,
	...(floor ? { floor_status: floor } : {}),
	...(own ? { own_status: own } : {}),
});

const topics = [
	topic('Betrayal', 'include'),
	topic('Plague', 'avoid_detail'),
	topic('Religion', 'default'),
	topic('Harm to children', 'never'),
	topic('Spiders', 'default'),
];

function sheet(
	locked: boolean,
	over: Partial<{ topics: ToneTopic[]; error: string; blocked: { topicID: number } | null }> = {},
) {
	return render(TonesSheet, {
		props: {
			open: true,
			onClose: vi.fn(),
			topics: over.topics ?? topics,
			locked,
			error: over.error ?? '',
			onCycle: vi.fn(),
			blocked: over.blocked ?? null,
			onAdd: vi.fn(async () => true),
		},
	}).body;
}

describe('the Tones sheet before tones lock', () => {
	const body = sheet(false);

	it('keeps the grid, one tile per topic, to set tones on', () => {
		expect(body.match(/<button[^>]*class="tone-tile\b/g)?.length).toBe(topics.length);
		expect(body).toContain('Tap to cycle');
		expect(body).toContain('aria-label="Harm to children: Never. Tap to cycle."');
	});

	it('keeps the key and the box to add a topic, with a greyed-out main button', () => {
		expect(body).toContain('aria-label="Legend"');
		expect(body).toContain('Add a custom topic');
		expect(body).toMatch(/<button[^>]*class="action-btn primary tone-add-button[^"]*"[^>]*disabled/);
	});

	it('shows no list of what was set', () => {
		expect(body).not.toContain('<section');
		expect(body).not.toContain('with no opinion');
	});
});

// Each player keeps their own setting and the tile shows the strictest. A tile
// someone else holds above your own setting wears the floor arrow in its corner,
// a tie wears none, and the key explains it (owner, 2026-12-07; the board's TN3-00).
describe('the floor arrow and its key', () => {
	const marked = [
		topic('Torture', 'never', 'never', 'default'), // someone's Never over nothing of yours
		topic('Sex', 'avoid_detail', 'avoid_detail', 'default'),
		topic('Haunting', 'avoid_detail', 'avoid_detail', 'include'), // theirs above yours
		topic('Gore', 'never', 'avoid_detail', 'never'), // your Never over someone's Avoid detail: no arrow
		topic('Incest', 'never', 'never', 'never'), // two Nevers: a tie, yours wins, no arrow
		topic('Poison', 'avoid_detail', 'avoid_detail', 'avoid_detail'), // a tie at a lower level: none
		topic('Romance', 'include', undefined, 'include'), // your own, or untouched: none
		topic('Execution', 'default'),
	];
	const body = sheet(false, { topics: marked });
	const tileOf = (name: string) => {
		const at = body.search(new RegExp(`<span class="tone-tile-topic[^"]*">${name}</span>`));
		return body.slice(at, body.indexOf('</button>', at));
	};

	it('wears the arrow on exactly the tiles someone else holds above your own setting', () => {
		expect(tileOf('Torture')).toContain('tone-tile-floor');
		expect(tileOf('Sex')).toContain('tone-tile-floor');
		expect(tileOf('Haunting')).toContain('tone-tile-floor');
		expect(tileOf('Gore')).not.toContain('tone-tile-floor');
		expect(tileOf('Incest')).not.toContain('tone-tile-floor');
		expect(tileOf('Poison')).not.toContain('tone-tile-floor');
		expect(tileOf('Romance')).not.toContain('tone-tile-floor');
		expect(tileOf('Execution')).not.toContain('tone-tile-floor');
	});

	it('draws the arrow as the board does: an up arrow standing on a line', () => {
		expect(tileOf('Torture')).toContain('d="M12 17V6 M7.5 10.5L12 6l4.5 4.5 M6 20.5h12"');
		// The tile's own name carries the words, so the drawing is hidden from a screen reader.
		expect(tileOf('Torture')).toContain('aria-hidden="true"');
	});

	it('says so in the tile’s name for a screen reader, naming no one', () => {
		expect(body).toContain('aria-label="Torture: Never. Someone raised it: you can only raise further. Tap to cycle."');
		expect(body).toContain('aria-label="Gore: Never. Tap to cycle."');
		expect(body).toContain('aria-label="Incest: Never. Tap to cycle."');
	});

	it('adds a line to the key under the swatches, and joins the swatches with ›', () => {
		const key = body.slice(body.indexOf('aria-label="Legend"'), body.indexOf('class="tone-grid"'));
		expect(key).toContain('Someone raised it · you can only raise further');
		expect(key.indexOf('Never')).toBeLessThan(key.indexOf('Someone raised it'));
		expect(key.match(/class="tone-legend-join/g)?.length).toBe(3);
		expect(key).toContain('d="M12 17V6 M7.5 10.5L12 6l4.5 4.5 M6 20.5h12"');
		expect(key).toMatch(/class="tone-legend-floor[^"]*" data-lit="false"/);
	});

	it('keeps the lede as it was: the sheet is the only place tones are explained, and the mark and key carry the sharing', () => {
		expect(body).toContain(
			'Themes and topics the table wants to include or avoid. Set as many as you like. No one is told who set each.',
		);
	});

	it('shows no arrow once tones lock: the list names only what was set', () => {
		expect(sheet(true, { topics: marked })).not.toContain('tone-tile-floor');
	});
});

describe('the Tones sheet once tones lock', () => {
	const body = sheet(true);

	it('lists only the topics someone set, grouped Include, Avoid detail, Never', () => {
		const include = body.indexOf('>Include<');
		const avoid = body.indexOf('>Avoid detail<');
		const never = body.indexOf('>Never<');
		expect(include).toBeGreaterThan(-1);
		expect(avoid).toBeGreaterThan(include);
		expect(never).toBeGreaterThan(avoid);
		for (const set of ['Harm to children', 'Plague', 'Betrayal']) expect(body).toContain(set);
		// The topics with no opinion are counted, not listed.
		expect(body).not.toContain('Religion');
		expect(body).not.toContain('Spiders');
		expect(body).toContain('2 more with no opinion.');
	});

	it('is no longer a grid of things that look pressable', () => {
		expect(body).not.toContain('tone-tile');
		expect(body).not.toContain('tone-grid');
		expect(body).not.toContain('Tap to cycle');
		expect(body).not.toContain('Add a custom topic');
		expect(body).toContain('Locked');
	});

	it('names each group in words beside its swatch, which a screen reader skips', () => {
		expect(body).toMatch(/class="swatch[^"]*" aria-hidden="true"/);
	});

	it('says so when nothing was set, and still counts the topics', () => {
		const none = sheet(true, { topics: [topic('Fire', 'default'), topic('Gore', 'default')] });
		expect(none).toContain('No tones were set.');
		expect(none).toContain('All 2 topics have no opinion.');
		expect(none).not.toContain('<section');
	});

	it('shows a failed write inside the sheet, not under it', () => {
		expect(sheet(true, { error: 'Could not save.' })).toContain('Could not save.');
	});
});
