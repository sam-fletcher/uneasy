import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecordJump } from './recordJump.svelte.js';
import { createRecordJumps } from './recordJumps.svelte.js';

afterEach(() => vi.restoreAllMocks());

describe('a jump from the record to a plan', () => {
	it('lands on the preparation while the plan waits, and on the resolution after', () => {
		const to = vi.spyOn(RecordJump.prototype, 'to').mockResolvedValue(undefined);
		const jumps = createRecordJumps({ feed: {} as never, phone: () => false, showChat: vi.fn() });
		jumps.toPlan(4, 'pending');
		expect(to).toHaveBeenLastCalledWith({ code: 'plan.prepared', planID: 4 }, 'plan:4');
		jumps.toPlan(4, 'resolved');
		expect(to).toHaveBeenLastCalledWith({ code: 'plan.resolving', planID: 4 }, 'plan:4');
	});
});
