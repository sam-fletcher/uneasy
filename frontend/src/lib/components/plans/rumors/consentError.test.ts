import { describe, expect, it } from 'vitest';
import { ApiError } from '#lib/api/index.js';
import type { TakeConsentRequest } from '#lib/plans/resolutionData/spread_rumors.js';
import { ConsentErrorLine } from './consentError';

const request = (asset: number): TakeConsentRequest => ({
	choices: ['take_asset'],
	result: 'make',
	asset_ids: [asset],
	victim_id: 2,
	requested_by: 1,
});

const lapsed = new ApiError('the request has lapsed', 409);
const changed = new ApiError('the request has changed since you saw it', 412);

/** A screen already showing the request for asset 1. */
function showing(): ConsentErrorLine {
	const line = new ConsentErrorLine();
	line.shows(request(1));
	return line;
}

describe('ConsentErrorLine', () => {
	it('clears an old line when the request after a lapse arrives', () => {
		const line = showing();
		line.tapped();
		line.refused(lapsed);
		expect(line.shows(request(2))).toBe(true);
	});

	it('keeps the line while the same request is read again', () => {
		const line = showing();
		line.refused(new ApiError('offline', 0));
		expect(line.shows(request(1))).toBe(false);
	});

	it('keeps "it has changed" over the replacement that arrives after it', () => {
		const line = showing();
		line.tapped();
		line.refused(changed);
		expect(line.shows(request(2))).toBe(false);
		expect(line.shows(request(3))).toBe(true);
	});

	it('leaves "it has changed" alone when the replacement got there first', () => {
		const line = showing();
		line.tapped();
		expect(line.shows(request(2))).toBe(true); // before the refusal: nothing to lose
		line.refused(changed);
		expect(line.shows(request(2))).toBe(false);
		line.tapped();
		expect(line.shows(request(3))).toBe(true);
	});
});
