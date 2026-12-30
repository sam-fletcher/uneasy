import { describe, expect, it } from 'vitest';
import { MoveStatus } from './moveStatus.svelte';

describe('a request’s status, held outside its control', () => {
	it('has one request out under a key, and frees only that one', () => {
		const status = new MoveStatus();
		expect(status.start('1')).toBe(true);
		expect(status.start('1')).toBe(false);
		status.start('2');
		status.end('1'); // an old plan's request, answering late
		expect(status.busy('2')).toBe(true);
		expect(status.busy('1')).toBe(false);
	});

	it('draws a line only under the move it speaks of, until the next send or its landing', () => {
		const status = new MoveStatus();
		status.fail('7:21', 'no');
		expect(status.line('7:22')).toBe('');
		status.clear('7:22');
		expect(status.line('7:21')).toBe('no');
		status.clear('7:21');
		expect(status.line('7:21')).toBe('');
		status.fail('7:21', 'no');
		status.start('7');
		expect(status.line('7:21')).toBe('');
	});
});
