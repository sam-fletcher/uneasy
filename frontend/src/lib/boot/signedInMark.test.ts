import { afterEach, describe, expect, it, vi } from 'vitest';
import { noteSignedIn, wasSignedIn } from './signedInMark.js';

afterEach(() => vi.unstubAllGlobals());

describe('signedInMark', () => {
	it('remembers a sign-in until it is cleared', () => {
		const kept = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => kept.get(key) ?? null,
			setItem: (key: string, value: string) => kept.set(key, value),
			removeItem: (key: string) => kept.delete(key),
		});
		expect(wasSignedIn()).toBe(false);
		noteSignedIn(true);
		expect(wasSignedIn()).toBe(true);
		noteSignedIn(false);
		expect(wasSignedIn()).toBe(false);
	});

	it('says no, and throws nothing, when storage cannot be used', () => {
		const refuse = () => {
			throw new Error('SecurityError');
		};
		vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
		expect(() => noteSignedIn(true)).not.toThrow();
		expect(wasSignedIn()).toBe(false);
	});
});
