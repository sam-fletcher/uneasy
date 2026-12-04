import { describe, it, expect } from 'vitest';
import {
	advanceRankingsMarker, advanceTonesMarker, mergeSeenMarkers, rereadCouldClearADot, dividerMarkerAfterReread,
	chatOnScreenForDivider,
} from './seenMarkers';

// The three markers a table page holds for "what is new to me": Laws, Rumors and
// chat. Another device may have moved any of them, and a re-read brings the
// news. The merge is the part that has to be right whichever order replies
// arrive in, so it is pure and pinned here.

describe('mergeSeenMarkers', () => {
	const current = { laws: 4, rumors: 2, chat: 90 };

	it('takes a marker another device moved forward', () => {
		const next = mergeSeenMarkers(current, { laws: 9, rumors: 2, last_read_post_id: 120 });
		expect(next).toEqual({ laws: 9, rumors: 2, chat: 120 });
	});

	it('never moves a marker back: a slow reply from before the player read must not relight a dot', () => {
		const next = mergeSeenMarkers(current, { laws: 1, rumors: 0, last_read_post_id: 10 });
		expect(next).toEqual(current);
	});

	it('moves each marker on its own', () => {
		const next = mergeSeenMarkers(current, { laws: 4, rumors: 7, last_read_post_id: 90 });
		expect(next).toEqual({ laws: 4, rumors: 7, chat: 90 });
	});

	it('fills a marker the page has not loaded yet (null) with the server value', () => {
		const next = mergeSeenMarkers(
			{ laws: null, rumors: null, chat: 0 },
			{ laws: 3, rumors: 0, last_read_post_id: 5 },
		);
		expect(next).toEqual({ laws: 3, rumors: 0, chat: 5 });
	});

	it('returns the same object when nothing moved, so callers can skip a write', () => {
		const next = mergeSeenMarkers(current, { laws: 4, rumors: 2, last_read_post_id: 90 });
		expect(next).toBe(current);
	});
});

// A re-read can only clear dots: markers move forward, and a dot is "something
// above my marker". So when no dot is lit there is nothing it could change, and
// the request is skipped. That makes most returns to a phone free. The one thing
// worth asking even with no dot is a marker the page hasn't loaded yet (null).

describe('rereadCouldClearADot', () => {
	const quiet = { lawsNew: false, rumorsNew: false, unreadChat: false, laws: 4, rumors: 2 };

	it('is false when no dot is lit and every marker is loaded: nothing to clear', () => {
		expect(rereadCouldClearADot(quiet)).toBe(false);
	});

	it.each([
		['a Laws dot', { lawsNew: true }],
		['a Rumors dot', { rumorsNew: true }],
		['an unread-chat dot', { unreadChat: true }],
	])('is true with %s lit', (_name, lit) => {
		expect(rereadCouldClearADot({ ...quiet, ...lit })).toBe(true);
	});

	it('is true while a Laws or Rumors marker has not loaded (null)', () => {
		expect(rereadCouldClearADot({ ...quiet, laws: null })).toBe(true);
		expect(rereadCouldClearADot({ ...quiet, rumors: null })).toBe(true);
	});
});

// Chat's "N new" divider is frozen where the window loaded. It moves with the dot
// only when the news is that chat's own marker moved elsewhere, and Chat is off
// screen. This device's own reading is already in its chat marker (it reported
// it), so comparing against that would swallow a divider this device left behind
// whenever only Laws or Rumors moved elsewhere.

describe('dividerMarkerAfterReread', () => {
	const fresh = (chat: number) => ({ laws: 0, rumors: 0, last_read_post_id: chat });

	it('moves to the server marker when chat was read elsewhere and is off screen', () => {
		expect(dividerMarkerAfterReread({ divider: 40, chat: 50, chatOnScreen: false }, fresh(80))).toBe(80);
	});

	it('stays put when only Laws or Rumors moved: the server chat marker is no further than this device\'s own', () => {
		// This device read up to 50 itself and left its divider at 40.
		expect(dividerMarkerAfterReread({ divider: 40, chat: 50, chatOnScreen: false }, fresh(50))).toBe(40);
		expect(dividerMarkerAfterReread({ divider: 40, chat: 50, chatOnScreen: false }, fresh(30))).toBe(40);
	});

	it('stays put while chat is on screen: the reader may be parked on it', () => {
		expect(dividerMarkerAfterReread({ divider: 40, chat: 50, chatOnScreen: true }, fresh(80))).toBe(40);
	});

	// Docked Chat is on screen, but a window hidden since the last re-read had
	// nobody reading at the divider: chat read on another device moves it, as it
	// does for a phone on another tab. The caller passes chatOnScreenForDivider.
	it('moves when chat was read elsewhere and the window was hidden, even with Chat docked on screen', () => {
		const chatOnScreen = chatOnScreenForDivider(true, true);
		expect(dividerMarkerAfterReread({ divider: 40, chat: 50, chatOnScreen }, fresh(80))).toBe(80);
	});

	it('never moves back', () => {
		expect(dividerMarkerAfterReread({ divider: 90, chat: 50, chatOnScreen: false }, fresh(80))).toBe(90);
	});
});

// The divider's "on screen" input. Chat counts as on screen only when its pane is
// shown AND the window stayed visible since the last re-read.
describe('chatOnScreenForDivider', () => {
	it('is true for a docked Chat in a window that stayed visible (the reader may be at the divider)', () => {
		expect(chatOnScreenForDivider(true, false)).toBe(true);
	});

	it('is false for a docked Chat once the window was hidden since the last re-read', () => {
		expect(chatOnScreenForDivider(true, true)).toBe(false);
	});

	it('is false when Chat is not shown (a phone on another tab), hidden or not', () => {
		expect(chatOnScreenForDivider(false, false)).toBe(false);
		expect(chatOnScreenForDivider(false, true)).toBe(false);
	});
});

// The podium's dot (migration 064): the last rank update seen, where null means
// none and undefined means the page does not know (not loaded, or an older server).
describe('the rank-update marker', () => {
	it('takes an update another device saw, and never moves back', () => {
		expect(advanceRankingsMarker(4, 8)).toBe(8);
		expect(advanceRankingsMarker(8, 4)).toBe(8);
		expect(advanceRankingsMarker(0, 0)).toBe(0);
	});

	it('fills a marker nobody has loaded, with a value or with "none seen"', () => {
		expect(advanceRankingsMarker(undefined, 4)).toBe(4);
		expect(advanceRankingsMarker(undefined, null)).toBeNull();
		expect(advanceRankingsMarker(null, 0)).toBe(0);
	});

	it('keeps what the page has when the server says none seen, or does not say', () => {
		expect(advanceRankingsMarker(4, null)).toBe(4);
		expect(advanceRankingsMarker(4, undefined)).toBe(4);
		expect(advanceRankingsMarker(undefined, undefined)).toBeUndefined();
	});

	it('merges into the page\'s markers, and an older server\'s reply leaves it alone', () => {
		const current = { laws: 1, rumors: 1, chat: 1, rankings: 4 };
		expect(mergeSeenMarkers(current, { laws: 1, rumors: 1, last_read_post_id: 1, rankings: 8 }).rankings).toBe(8);
		expect(mergeSeenMarkers(current, { laws: 1, rumors: 1, last_read_post_id: 1 })).toBe(current);
		expect(mergeSeenMarkers(current, { laws: 1, rumors: 1, last_read_post_id: 1, rankings: 0 })).toBe(current);
	});

	it('is worth a re-read while the dot is lit, and not otherwise', () => {
		const dark = { lawsNew: false, rumorsNew: false, unreadChat: false, laws: 1, rumors: 1 };
		expect(rereadCouldClearADot({ ...dark, rankingsNew: true })).toBe(true);
		expect(rereadCouldClearADot({ ...dark, rankingsNew: false })).toBe(false);
	});
});

// The Tones row's marker (migration 068) folds in like the others: forward only,
// and an older server that doesn't send it changes nothing.

describe('tones marker', () => {
	it('advanceTonesMarker fills an unloaded marker, moves forward only, and ignores an absent value', () => {
		expect(advanceTonesMarker(null, 6)).toBe(6);
		expect(advanceTonesMarker(4, 9)).toBe(9);
		expect(advanceTonesMarker(9, 4)).toBe(9);
		expect(advanceTonesMarker(9, undefined)).toBe(9);
		expect(advanceTonesMarker(null, undefined)).toBeNull();
	});

	it('mergeSeenMarkers takes a tones marker another device moved, never moves it back', () => {
		const current = { laws: 4, rumors: 2, chat: 90, tones: 5 };
		const moved = mergeSeenMarkers(current, { laws: 4, rumors: 2, last_read_post_id: 90, tones: 8 });
		expect(moved.tones).toBe(8);
		const older = mergeSeenMarkers(current, { laws: 4, rumors: 2, last_read_post_id: 90, tones: 1 });
		expect(older).toBe(current);
	});

	it('mergeSeenMarkers leaves the tones marker alone for a reply without one', () => {
		const current = { laws: 4, rumors: 2, chat: 90, tones: 5 };
		expect(mergeSeenMarkers(current, { laws: 4, rumors: 2, last_read_post_id: 90 })).toBe(current);
	});

	it('a lit Tones dot, or an unloaded marker, makes a re-read worth asking for; a quiet one does not', () => {
		const quiet = { lawsNew: false, rumorsNew: false, unreadChat: false, laws: 4, rumors: 2, tones: 3 };
		expect(rereadCouldClearADot(quiet)).toBe(false);
		expect(rereadCouldClearADot({ ...quiet, tonesNew: true })).toBe(true);
		expect(rereadCouldClearADot({ ...quiet, tones: null })).toBe(true);
	});
});
