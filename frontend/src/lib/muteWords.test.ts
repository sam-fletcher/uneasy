import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isMuted, muteEnd, mutedTitle, untilDate, untilWords } from './muteWords';

// A mute's days are read in the player's own zone. These run in London, where
// the clocks change on 28 March and 31 October 2027.
let zone: string | undefined;
beforeAll(() => {
	zone = process.env.TZ;
	process.env.TZ = 'Europe/London';
});
afterAll(() => {
	if (zone === undefined) delete process.env.TZ;
	else process.env.TZ = zone;
});

const at = (iso: string) => Date.parse(iso);
const words = (days: 3 | 7 | 21, now: string) => untilWords(muteEnd(days, at(now)), at(now));

describe('the day a mute ends', () => {
	it('is a weekday alone within six days, else the date', () => {
		const tap = '2027-12-22T10:00:00Z'; // a Wednesday
		expect(words(3, tap)).toBe('until Sat');
		expect(words(7, tap)).toBe('until Wed 29 Dec');
		expect(words(21, tap)).toBe('until Wed 12 Jan');
		// Six days is the last that a weekday alone can name.
		expect(untilWords(at('2027-12-28T23:59:00Z'), at(tap))).toBe('until Tue');
		expect(untilWords(at('2027-12-29T00:00:00Z'), at(tap))).toBe('until Wed 29 Dec');
	});

	it('is the player’s own date either side of midnight', () => {
		// 23:30 and 00:30 in London in June, which is an hour ahead of UTC.
		expect(words(3, '2027-06-21T22:30:00Z')).toBe('until Thu');
		expect(words(3, '2027-06-21T23:30:00Z')).toBe('until Fri');
	});

	it('is exactly that many days of 24 hours, so a clock change can move the hour and the day', () => {
		// 23:30 GMT on Friday 26 March; three 24-hour days later it is 00:30 BST on Tuesday.
		expect(words(3, '2027-03-26T23:30:00Z')).toBe('until Tue');
		// 00:30 BST on Saturday 30 October; three days later it is 23:30 GMT on Monday.
		expect(words(3, '2027-10-29T23:30:00Z')).toBe('until Mon');
		// A week over the change still counts dates, not hours.
		expect(words(7, '2027-03-25T23:30:00Z')).toBe('until Fri 2 Apr');
	});

	it('spells the months itself, "Sep" included', () => {
		expect(mutedTitle('2027-09-10T12:00:00Z')).toBe('Muted until Fri 10 Sep');
	});
});

describe('isMuted', () => {
	it('is true only while the end is ahead', () => {
		const now = at('2027-12-22T10:00:00Z');
		expect(isMuted('2027-12-22T10:00:01Z', now)).toBe(true);
		expect(isMuted('2027-12-22T10:00:00Z', now)).toBe(false);
		expect(isMuted(null, now)).toBe(false);
		expect(isMuted(undefined, now)).toBe(false);
	});
});

describe('untilDate', () => {
	// The lines with the struck bell have no weekday: with it they wrap on a phone.
	it("is the date alone, read in the player's zone", () => {
		expect(untilDate('2028-01-01T12:00:00Z')).toBe('1 Jan');
		// Half an hour into 11 September in London.
		expect(untilDate('2027-09-10T23:30:00Z')).toBe('11 Sep');
	});
});
