import { describe, expect, it, vi } from 'vitest';
import {
	clearConnection,
	connectionStatus,
	publishConnection,
	setConnectionDown,
} from './connectionStatus.svelte';

/*
 * The state the table page publishes and +layout.svelte draws the top strip
 * from. What matters is that it starts empty and goes back to empty: a warning
 * that outlived its table would show on the profile page, with a retry that
 * points at a connection already shut down.
 */

describe('connectionStatus', () => {
	it('starts with nothing down and no retry', () => {
		clearConnection();
		expect(connectionStatus.down).toBe(false);
		expect(connectionStatus.retry).toBeNull();
	});

	it('goes down and live as ws.ts reports, keeping the retry it was given', () => {
		const retry = vi.fn();
		publishConnection(retry);
		setConnectionDown(true);
		expect(connectionStatus.down).toBe(true);
		connectionStatus.retry?.();
		connectionStatus.retry?.();
		expect(retry).toHaveBeenCalledTimes(2);
		setConnectionDown(false);
		expect(connectionStatus.down).toBe(false);
		clearConnection();
	});

	it('clearing on the way out drops both the warning and the dead retry', () => {
		publishConnection(vi.fn());
		setConnectionDown(true);
		clearConnection();
		expect(connectionStatus.down).toBe(false);
		expect(connectionStatus.retry).toBeNull();
	});

	it("a table opened after another starts clean, not with the last table's warning", () => {
		publishConnection(vi.fn());
		setConnectionDown(true);
		// Table A is destroyed without a 'live' ever arriving; table B publishes.
		publishConnection(vi.fn());
		expect(connectionStatus.down).toBe(false);
		clearConnection();
	});
});
