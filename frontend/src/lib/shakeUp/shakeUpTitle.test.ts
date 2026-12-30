import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	canBearTitle,
	charactersOver,
	notePrefill,
	peerIsFull,
	plainNote,
	titleNoteScope,
	titleNoteWait,
	titleWords,
} from './shakeUpTitle.js';
import { TEXT_LIMITS } from '#lib/textLimits.js';

const note = (is_torn = false, title: string | null = null) => ({ is_torn, title });
const peer = (...marginalia: ReturnType<typeof note>[]) => ({ marginalia });

describe('plainNote', () => {
	it('is an intact marginalia with no title', () => {
		expect(plainNote(note())).toBe(true);
		expect(plainNote({ is_torn: false })).toBe(true); // a payload with no title field at all
	});
	it('is not a torn one, nor one that bears a title (it holds one)', () => {
		expect(plainNote(note(true))).toBe(false);
		expect(plainNote(note(false, 'monarch'))).toBe(false);
	});
});

describe('canBearTitle', () => {
	it('is any peer with a free slot, empty or not', () => {
		expect(canBearTitle(peer())).toBe(true);
		expect(canBearTitle(peer(note(), note(), note()))).toBe(true);
	});
	it('is a full peer with an intact untitled marginalia', () => {
		expect(peerIsFull(peer(note(), note(), note(), note()))).toBe(true);
		expect(canBearTitle(peer(note(), note(), note(), note()))).toBe(true);
		expect(canBearTitle(peer(note(true), note(false, 'monarch'), note(true), note()))).toBe(true);
	});
	it('is not a full peer whose marginalia are all torn or titled: a torn one keeps its slot', () => {
		expect(canBearTitle(peer(note(true), note(false, 'monarch'), note(true), note(true)))).toBe(false);
	});
});

describe('notePrefill', () => {
	it('puts the title first, then the words the marginalia has, with its own capitals', () => {
		expect(notePrefill('Ser Ott, loyal to a fault', 'The Spymaster')).toBe('The Spymaster — Ser Ott, loyal to a fault');
		expect(notePrefill('Reads every letter', 'The Spymaster')).toBe('The Spymaster — Reads every letter');
		expect(notePrefill('Reads every letter  ', 'The Spymaster')).toBe('The Spymaster — Reads every letter');
	});
});

describe('titleWords', () => {
	it("is the player's own wording for the title when they gave one", () => {
		expect(titleWords('  Ears in every wall ', 'The Spymaster')).toBe('Ears in every wall');
		expect(notePrefill('a fourth', titleWords('Ears in every wall', 'The Spymaster'))).toBe(
			'Ears in every wall — a fourth',
		);
	});
	it('is the title name when there is none, or it only repeats the name', () => {
		expect(titleWords(null, 'The Spymaster')).toBe('The Spymaster');
		expect(titleWords('   ', 'The Spymaster')).toBe('The Spymaster');
		expect(titleWords('The Spymaster', 'The Spymaster')).toBe('The Spymaster');
	});
});

describe('titleNoteScope', () => {
	it('differs by spend and by marginalia, so one claim never opens with the words of another', () => {
		expect(titleNoteScope(50, 7)).not.toBe(titleNoteScope(51, 7));
		expect(titleNoteScope(50, 7)).not.toBe(titleNoteScope(50, 8));
		expect(titleNoteScope(50, 7).startsWith('shakeup:')).toBe(true); // pruned when the Shake-Up ends
	});
});

describe('titleNoteWait', () => {
	const base = { needsNote: true, picked: note(), pickedID: 7 as number | '', text: 'Spymaster' };
	it('waits on nothing for a peer with a free slot', () => {
		expect(titleNoteWait({ ...base, needsNote: false, picked: null, pickedID: '', text: '' })).toBeNull();
	});
	it('waits on a pick for a full peer', () => {
		expect(titleNoteWait({ ...base, picked: null, pickedID: '' })).toBe('pick');
	});
	it('is ready once a marginalia is picked and the words fit', () => {
		expect(titleNoteWait(base)).toBeNull();
		expect(titleNoteWait({ ...base, text: 'x'.repeat(TEXT_LIMITS.MARGINALIA) })).toBeNull();
	});
	it('waits when the picked marginalia was torn or titled since, or is gone, whatever the words', () => {
		expect(titleNoteWait({ ...base, picked: note(true) })).toBe('lost');
		expect(titleNoteWait({ ...base, picked: note(false, 'true_heir') })).toBe('lost');
		expect(titleNoteWait({ ...base, picked: null })).toBe('lost');
		// The spend's own title on the picked marginalia: the claim landed, nothing is lost.
		expect(titleNoteWait({ ...base, picked: note(false, 'spymaster'), landed: true })).toBe('landed');
		expect(titleNoteWait({ ...base, picked: note(true), landed: false })).toBe('lost');
	});
	it('waits on words: not empty, at most the limit', () => {
		expect(titleNoteWait({ ...base, text: '   ' })).toBe('empty');
		expect(titleNoteWait({ ...base, text: 'x'.repeat(TEXT_LIMITS.MARGINALIA + 1) })).toBe('long');
	});
});

describe('charactersOver', () => {
	it('counts what the server counts: the trimmed text in characters, not UTF-16 units', () => {
		expect(charactersOver('x'.repeat(TEXT_LIMITS.MARGINALIA))).toBe(0);
		expect(charactersOver(`  ${'x'.repeat(TEXT_LIMITS.MARGINALIA + 3)}  `)).toBe(3);
		// 160 crowns are 320 UTF-16 units but 160 characters: they fit.
		expect(charactersOver('👑'.repeat(TEXT_LIMITS.MARGINALIA))).toBe(0);
	});
});

// The server's titleRoomOfNotes (handler/title_room_test.go) is held to the same table, so the two
// copies of "where can a title go on this peer?" can't drift.
describe('the cases the server also reads (game/testdata/title_room_cases.json)', () => {
	const { cases } = JSON.parse(
		readFileSync(new URL('../../../../game/testdata/title_room_cases.json', import.meta.url), 'utf8'),
	) as {
		cases: {
			name: string;
			notes: { position: number; torn?: boolean; title?: string }[];
			free_pos: number;
			plain: number[];
			can_bear: boolean;
		}[];
	};
	it('is not empty', () => expect(cases.length).toBeGreaterThan(5));
	it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
		const peer = {
			marginalia: c.notes.map((n) => ({ is_torn: n.torn ?? false, title: n.title ?? null, position: n.position })),
		};
		expect(peerIsFull(peer)).toBe(c.free_pos === 0);
		expect(peer.marginalia.filter(plainNote).map((m) => m.position)).toEqual(c.plain);
		expect(canBearTitle(peer)).toBe(c.can_bear);
	});
});
