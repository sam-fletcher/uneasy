import { describe, it, expect, vi, afterEach } from 'vitest';
import { canCast, TABLE_BEHIND_EVENT } from './tableBehind';
import { ApiError } from './client';
import * as plans from './plans';

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Stubs `window` and counts what it was told. */
function heard() {
	const told: string[] = [];
	vi.stubGlobal('window', {
		dispatchEvent(e: Event) {
			told.push(e.type);
			return true;
		},
	});
	return told;
}

describe('canCast', () => {
	for (const [name, error] of [
		['no answer', new ApiError('offline', 0)],
		['the server failing', new ApiError('oops', 500)],
		['an answer that could not be read', new SyntaxError('cut off')],
		['a refusal of who may', new ApiError('only the preparer can', 403)],
		['a refusal of something gone', new ApiError('not found', 404)],
		['a refusal of something done', new ApiError('the dice have already been cast', 409)],
	] as const) {
		it(`tells the page of ${name}, and still fails the call`, async () => {
			const told = heard();
			await expect(canCast(Promise.reject(error))).rejects.toBe(error);
			expect(told).toEqual([TABLE_BEHIND_EVENT]);
		});
	}

	it('says nothing of a bad request, which says nothing of the table', async () => {
		const told = heard();
		const error = new ApiError('say something', 400);
		await expect(canCast(Promise.reject(error))).rejects.toBe(error);
		expect(told).toEqual([]);
	});

	it('says nothing when the call lands', async () => {
		const told = heard();
		await expect(canCast(Promise.resolve(3))).resolves.toBe(3);
		expect(told).toEqual([]);
	});

	// Every call behind a plan's form that can open a roll. A new one belongs here and in `canCast`. The
	// Shake-Up's moves open rolls too (the next roller's, a category's first) and are left out: they have
	// no cast form to strand.
	for (const [name, call] of [
		['finalize-peers', () => plans.finalizeIntroductionsPeers(1, ['a'])],
		['seek-cast-roll', () => plans.castSeekAnswersRoll(1, 'a', 'b')],
		['sp-cast-roll', () => plans.castSpreadPropagandaRoll(1, 'a')],
		['sr-cast-roll', () => plans.castSpreadRumorsRoll(1, 'a', 'b')],
		['cast-roll', () => plans.castChronicleRoll(1, [])],
		['demand-narrate', () => plans.narrateDemand(1, 'a')],
		['call-roll', () => plans.callRoll(1)],
		['reaim', () => plans.reAimPlan(1, {} as never)],
		['guest-roll', () => plans.guestRoll(1, 'roll')],
		['fair-trade', () => plans.fairTrade(1, { action: 'decline' })],
		['bout-respond', () => plans.boutRespond(1, 2)],
	] as const) {
		it(`covers ${name}`, async () => {
			const told = heard();
			vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
			await expect((call as () => Promise<unknown>)()).rejects.toThrow();
			expect(told).toEqual([TABLE_BEHIND_EVENT]);
		});
	}
});
