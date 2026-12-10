import { describe, expect, it } from 'vitest';
import { text } from './html';

describe('text', () => {
	it('drops comments, turns tags into single spaces, collapses whitespace and trims', () => {
		expect(text('<!--[--><p>Make\n  <b>war</b></p><!--]-->\n')).toBe('Make war');
	});

	it('keeps adjacent elements apart, so "<b>a</b><i>b</i>" reads "a b"', () => {
		expect(text('<b>a</b><i>b</i>')).toBe('a b');
	});

	it('can remove tags outright instead of spacing them', () => {
		expect(text('<b>un</b>der', { tags: '' })).toBe('under');
	});

	it('can keep the ends untrimmed', () => {
		expect(text('<p> a </p>', { trim: false })).toBe(' a ');
		expect(text('<p> a </p>')).toBe('a');
	});

	it('drops a comment that spans lines', () => {
		expect(text('a<!-- one\ntwo -->b')).toBe('ab');
	});
});
