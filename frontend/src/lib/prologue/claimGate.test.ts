import { describe, expect, it } from 'vitest';
import { prologueCopyOf, type ClaimGateInput } from './claimGate.js';

const CAROL = 3;

// bob's choosing screen, as the page derives it. While the game waits on bob he has his own screen;
// once a claim passes the turn on, he watches carol.
const waitingOnBob = { watching: false, copyOf: null };
const waitingOnCarol = { watching: true, copyOf: CAROL };

/** Each state the screen passes through, as the copy it shows. */
function replay(steps: Partial<ClaimGateInput>[]): (number | null)[] {
	let state: ClaimGateInput = { copyStep: true, claimOpen: false, claimLanding: false, heading: waitingOnBob };
	return steps.map((s) => prologueCopyOf((state = { ...state, ...s })));
}

/** How many times the copy switches on. The own-claim hand-off must be one, never a flash and a return. */
const starts = (shown: (number | null)[]) =>
	shown.filter((c, i) => c != null && (i === 0 || shown[i - 1] == null)).length;

describe("the copy after the viewer's own claim", () => {
	it("is the viewer's own screen while it is their move", () => {
		expect(replay([{}])).toEqual([null]);
	});

	it('starts at once when the claim has landed and the turn has passed: no hold', () => {
		const shown = replay([
			{ claimOpen: true }, // the modal opens
			{ claimOpen: false, claimLanding: true }, // the reply arrives
			{ claimLanding: false, heading: waitingOnCarol }, // applied, and the turn is carol's
		]);
		expect(shown).toEqual([null, null, CAROL]);
	});

	it('echo before reply: the turn passes under the open modal and the copy waits for the reply', () => {
		const shown = replay([
			{ claimOpen: true },
			{ heading: waitingOnCarol }, // the socket echo: the turn is carol's, the modal is still open
			{ claimOpen: false, claimLanding: true }, // the reply comes: applied, not landed yet
			{ claimLanding: false }, // landed
		]);
		expect(shown).toEqual([null, null, null, CAROL]);
		expect(starts(shown)).toBe(1);
	});

	it('reply before echo: nothing shows until the echo passes the turn, then the copy starts', () => {
		const shown = replay([
			{ claimOpen: true },
			{ claimOpen: false, claimLanding: true },
			{ claimLanding: false }, // landed, but the turn has not moved yet
			{ heading: waitingOnCarol }, // the echo
		]);
		expect(shown).toEqual([null, null, null, CAROL]);
		expect(starts(shown)).toBe(1);
	});

	it('is never a copy of a step that has none, or when the heading names no one to watch', () => {
		expect(
			prologueCopyOf({ copyStep: false, claimOpen: false, claimLanding: false, heading: waitingOnCarol }),
		).toBeNull();
		expect(prologueCopyOf({ copyStep: true, claimOpen: false, claimLanding: false, heading: null })).toBeNull();
	});
});
