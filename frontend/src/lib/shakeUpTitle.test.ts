import { describe, expect, it } from 'vitest';
import { canBearTitle, charactersOver, notePrefill, peerIsFull, plainNote, titleNoteWait } from './shakeUpTitle.js';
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
	it('puts the new title after the words the marginalia has', () => {
		expect(notePrefill('Reads every letter', 'The Spymaster')).toBe('Reads every letter — The Spymaster');
		expect(notePrefill('Reads every letter  ', 'The Spymaster')).toBe('Reads every letter — The Spymaster');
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
