import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'svelte/server';
import PeerTrackPick from './phases/prologue/PeerTrackPick.svelte';
import TileSlot from './phases/prologue/TileSlot.svelte';
import { padlockLine, PEER_MARGINALIA_PLACEHOLDER } from '../prologue/peerTrack';

/*
 * A peer's track on the claim sheet, and the word ALL (owner, 2026-12-10, the Prologue points board;
 * DECISIONS, "Points replace ANY: the screens"). What a player reads is checked by what the component
 * emits, rendered through svelte/server (no DOM); the claim sheet's behaviour is in
 * prologue/claimSheetPeers.test.ts.
 */

const html = (component: unknown, props: Record<string, unknown> = {}) =>
	render(component as never, { props } as never).body;
// An italic asset name is inline: drop its tags without a gap, so "Brother Aldric." reads as it does.
const text = (body: string) =>
	body
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<\/?em[^>]*>/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
const read = (...rel: string[]) => readFileSync(join(__dirname, ...rel), 'utf8');

const made = { name: 'Brother Aldric', made: true, round: 2, track: null, note: '', onPick: () => {} };

describe('a peer’s track: the sentence and the chips', () => {
	it('asks which track it serves in, with three chips that finish the sentence', () => {
		const out = html(PeerTrackPick, made);
		expect(text(out)).toContain('Brother Aldric serves you in…');
		for (const label of ['Power', 'Knowledge', 'Esteem']) expect(out).toMatch(new RegExp(`>\\s*${label}\\s*<`));
		// The name is an asset, so it is italic (AssetName), and nothing is picked yet.
		expect(out).toContain('<em');
		expect(out).not.toMatch(/aria-pressed="true"/);
	});

	it('marks only the picked chip, and a chip is a tap target (the house chip)', () => {
		const out = html(PeerTrackPick, { ...made, track: 'knowledge' });
		expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
		expect(out).toMatch(/class="chip selected"[^>]*>(?:<!---->)?\s*Knowledge/);
		expect(out).toContain('class="chip');
	});

	it('before a pick there is no marginalia box: its question names the track', () => {
		const out = html(PeerTrackPick, made);
		expect(out).not.toContain('<textarea');
		expect(text(out)).not.toContain('How does');
	});

	it('names a new peer the player has not named yet, rather than leaving a hole', () => {
		expect(text(html(PeerTrackPick, { ...made, name: '' }))).toContain('Your new peer serves you in…');
		expect(text(html(PeerTrackPick, { ...made, name: '', made: false }))).toContain('The peer serves you in…');
	});
});

describe('a made peer’s marginalia', () => {
	it('appears once a chip is picked, with a question naming the track and the track’s own placeholder', () => {
		const out = html(PeerTrackPick, { ...made, track: 'esteem' });
		expect(out).toContain('<textarea');
		expect(text(out)).toContain('How does Brother Aldric serve you in Esteem?');
		expect(out).toContain('placeholder="Sings your praises at every feast…"');
	});

	it('swaps its placeholder when the pick changes, one line per track', () => {
		expect(PEER_MARGINALIA_PLACEHOLDER).toEqual({
			power: 'Keeps the garrison loyal to you…',
			knowledge: 'Reads every letter before it is sealed…',
			esteem: 'Sings your praises at every feast…',
		});
		for (const [track, line] of Object.entries(PEER_MARGINALIA_PLACEHOLDER)) {
			const out = html(PeerTrackPick, { ...made, track });
			expect(out).toContain(`placeholder="${line}"`);
			expect(text(out)).toContain(`serve you in ${track[0].toUpperCase()}${track.slice(1)}?`);
		}
	});

	it('is required and offers no suggestions and no reroll', () => {
		const out = html(PeerTrackPick, { ...made, track: 'power' });
		expect(out).not.toMatch(/reroll|suggest/i);
		expect(out.match(/<textarea/g)).toHaveLength(1);
	});

	it('says it adds a marginalia to the peer, in the Titles step’s hint style', () => {
		expect(text(html(PeerTrackPick, { ...made, track: 'power' }))).toContain('Adds 1 marginalia to Brother Aldric.');
	});
});

describe('the padlock line', () => {
	it('on a take says only the claimer sees the track until the round ends, naming the round', () => {
		const out = text(html(PeerTrackPick, { ...made, made: false, round: 3, name: 'Lady Joan' }));
		expect(out).toContain('Only you see the track until round 3 ends.');
		expect(out).not.toContain('The marginalia shows at once');
	});

	it('on a make adds that the marginalia shows at once (it is not sealed with the track)', () => {
		expect(text(html(PeerTrackPick, made))).toContain(
			'Only you see the track until round 2 ends. The marginalia shows at once.',
		);
		expect(padlockLine(1, true)).toBe('Only you see the track until round 1 ends. The marginalia shows at once.');
	});

	it('a take gets no marginalia box of its own, whatever is picked: its take note is its only one', () => {
		const out = html(PeerTrackPick, { ...made, made: false, track: 'power', name: 'Lady Joan' });
		expect(out).not.toContain('<textarea');
		expect(text(out)).not.toContain('How does');
	});

	it('the screens never say "note": it is a marginalia', () => {
		for (const props of [made, { ...made, track: 'power' }, { ...made, made: false }]) {
			expect(text(html(PeerTrackPick, props))).not.toMatch(/\bnotes?\b/i);
		}
	});
});

describe('ALL: a slot with no asset scores on every track', () => {
	const holder = { display_name: 'bob', token_color: null, seat_order: 2 };

	it('the tile reads ALL after the dash, never ANY', () => {
		const out = html(TileSlot, { suit: 'C', state: 'any', holder });
		expect(text(out)).toContain('ALL');
		expect(text(out)).not.toContain('ANY');
		expect(out).toContain('no-asset-glyph');
	});

	it('a heart that makes or takes still reads ANY, with its Peer icon', () => {
		for (const state of ['make', 'take']) {
			const out = html(TileSlot, { suit: 'H', state, holder });
			expect(text(out)).toContain('ANY');
			expect(text(out)).not.toContain('ALL');
			expect(out).not.toContain('no-asset-glyph');
		}
	});

	it('the claim sheet’s “Nothing to take” row wears ALL in its code column', () => {
		const modal = read('phases', 'ClaimChoiceModal.svelte').replace(/<!--[\s\S]*?-->/g, '');
		expect(modal).toContain("step.outcome === 'any' ? ALL_CODE : trackCode(slot.suit)");
		expect(modal).not.toContain('ANY_CODE');
	});
});
