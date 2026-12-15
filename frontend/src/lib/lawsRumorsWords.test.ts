import { describe, expect, it } from 'vitest';
import { LAW_WORDS, LAWS_AND_RUMORS_WORDS, RUMOR_WORDS } from './lawsRumorsWords';

// The words are the owner's, and the other tests import these constants, so only this one pins the
// text itself (owner, 2026-12-15, at #502's review: the first form had a run-on second sentence).
describe('the laws and rumors words', () => {
	it('say the shorter forms with the departure ("not any dice") in a sentence of its own', () => {
		expect(LAW_WORDS).toBe(
			"Laws are part of the story you're telling, and are up to the Monarch to enforce. They affect your characters but not any dice.",
		);
		expect(RUMOR_WORDS).toBe(
			"Rumors are part of the story you're telling, and may or may not be true. They affect your characters but not any dice.",
		);
	});

	it("say Help's three sentences for both, its last in the law words' own terms", () => {
		expect(LAWS_AND_RUMORS_WORDS).toBe(
			"Laws and rumors in the Public Record are part of the story you're telling. They affect your characters but not any dice. Laws are up to the Monarch to enforce; rumors may or may not be true.",
		);
	});
});
