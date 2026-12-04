import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	fromBase64url, toBase64url, creationOptions, requestOptions, credentialJSON,
	passkeyErrorMessage, passkeyLine, devicePasskeyAvailable, DEVICE_CHECK_MS,
} from './passkey';
import { ApiError } from './api';

const bytes = (...b: number[]) => new Uint8Array(b).buffer;

describe('base64url', () => {
	it('round-trips bytes that use every awkward character', () => {
		// 0xfb 0xff encode to "-_8" in base64url ("+/8=" in plain base64).
		const buf = bytes(0xfb, 0xff, 0x00, 0x10);
		const s = toBase64url(buf);
		expect(s).not.toMatch(/[+/=]/);
		expect(new Uint8Array(fromBase64url(s))).toEqual(new Uint8Array(buf));
	});

	it('reads a view into a larger buffer, not the whole buffer', () => {
		const view = new Uint8Array([9, 1, 2, 9]).subarray(1, 3);
		expect(toBase64url(view)).toBe(toBase64url(bytes(1, 2)));
	});
});

describe('options from the server', () => {
	it('turns the create challenge, user id and excluded ids into bytes', () => {
		const opts = creationOptions({
			publicKey: {
				challenge: toBase64url(bytes(1, 2, 3)),
				rp: { id: 'localhost', name: 'Uneasy' },
				user: { id: toBase64url(bytes(7)), name: 'Ophelia', displayName: 'Ophelia' },
				pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
				excludeCredentials: [{ id: toBase64url(bytes(5, 5)), type: 'public-key', transports: ['internal'] }],
			},
		});
		expect(new Uint8Array(opts.challenge as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
		expect(new Uint8Array(opts.user.id as ArrayBuffer)).toEqual(new Uint8Array([7]));
		expect(opts.user.name).toBe('Ophelia');
		expect(opts.rp).toEqual({ id: 'localhost', name: 'Uneasy' });
		expect(new Uint8Array(opts.excludeCredentials![0].id as ArrayBuffer)).toEqual(new Uint8Array([5, 5]));
		expect(opts.excludeCredentials![0].transports).toEqual(['internal']);
	});

	it('turns the get challenge into bytes and leaves a nameless login nameless', () => {
		const opts = requestOptions({ publicKey: { challenge: toBase64url(bytes(4)), rpId: 'localhost' } });
		expect(new Uint8Array(opts.challenge as ArrayBuffer)).toEqual(new Uint8Array([4]));
		expect(opts.rpId).toBe('localhost');
		expect(opts.allowCredentials).toBeUndefined();
	});
});

describe('credential to the server', () => {
	it('serialises a made passkey with its transports', () => {
		const json = credentialJSON({
			id: 'abc',
			rawId: bytes(1),
			type: 'public-key',
			authenticatorAttachment: 'platform',
			getClientExtensionResults: () => ({}),
			response: { clientDataJSON: bytes(2), attestationObject: bytes(3), getTransports: () => ['internal', 'hybrid'] },
		});
		expect(json).toEqual({
			id: 'abc',
			rawId: toBase64url(bytes(1)),
			type: 'public-key',
			response: {
				clientDataJSON: toBase64url(bytes(2)),
				attestationObject: toBase64url(bytes(3)),
				transports: ['internal', 'hybrid'],
			},
			clientExtensionResults: {},
			authenticatorAttachment: 'platform',
		});
	});

	it('serialises a login with its signature and user handle', () => {
		const json = credentialJSON({
			id: 'abc',
			rawId: bytes(1),
			type: 'public-key',
			response: { clientDataJSON: bytes(2), authenticatorData: bytes(3), signature: bytes(4), userHandle: bytes(5) },
		});
		expect(json.response).toEqual({
			clientDataJSON: toBase64url(bytes(2)),
			authenticatorData: toBase64url(bytes(3)),
			signature: toBase64url(bytes(4)),
			userHandle: toBase64url(bytes(5)),
		});
	});
});

describe('passkeyErrorMessage', () => {
	const dom = (name: string) => new DOMException('browser words', name);

	it('names the way back for a cancelled ceremony', () => {
		expect(passkeyErrorMessage(dom('NotAllowedError'), 'login')).toContain('log in with your password');
		expect(passkeyErrorMessage(dom('NotAllowedError'), 'signup')).toContain('use a password instead');
	});

	it('sends a device that already has a passkey to log in with it', () => {
		expect(passkeyErrorMessage(dom('InvalidStateError'), 'signup')).toContain('Log in with it');
	});

	it("passes the server's own words through", () => {
		expect(passkeyErrorMessage(new ApiError('username taken', 409), 'signup')).toBe('username taken');
	});

	it("never shows the browser's developer wording", () => {
		expect(passkeyErrorMessage(dom('UnknownError'), 'add')).not.toContain('browser words');
	});
});

describe('passkeyLine', () => {
	const now = new Date(2026, 11, 3, 15, 0);
	const iso = (y: number, m: number, d: number) => new Date(y, m, d, 12, 0).toISOString();

	it('says when a passkey was added, and nothing about use before it has any', () => {
		const line = passkeyLine({ id: 1, created_at: iso(2026, 11, 1), last_used_at: null }, now);
		expect(line).toMatch(/^Added .*1/);
		expect(line).not.toContain('last used');
	});

	it('says today and yesterday for recent use', () => {
		expect(passkeyLine({ id: 1, created_at: iso(2026, 10, 2), last_used_at: iso(2026, 11, 3) }, now)).toMatch(/last used today$/);
		expect(passkeyLine({ id: 1, created_at: iso(2026, 10, 2), last_used_at: iso(2026, 11, 2) }, now)).toMatch(/last used yesterday$/);
	});

	it('adds the year only for another year', () => {
		expect(passkeyLine({ id: 1, created_at: iso(2025, 5, 9), last_used_at: null }, now)).toContain('2025');
		expect(passkeyLine({ id: 1, created_at: iso(2026, 5, 9), last_used_at: null }, now)).not.toContain('2026');
	});
});

describe('devicePasskeyAvailable', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	// A browser with WebAuthn whose platform check answers with `answer`.
	function stubBrowser(answer: () => Promise<boolean>) {
		const PublicKeyCredential = Object.assign(function PublicKeyCredential() {}, {
			isUserVerifyingPlatformAuthenticatorAvailable: answer,
		});
		vi.stubGlobal('window', { PublicKeyCredential });
		vi.stubGlobal('PublicKeyCredential', PublicKeyCredential);
		vi.stubGlobal('navigator', { credentials: { create: () => null } });
	}

	it("passes the device's answer through", async () => {
		stubBrowser(() => Promise.resolve(true));
		expect(await devicePasskeyAvailable()).toBe(true);
	});

	it('gives up after a moment when the device never answers', async () => {
		vi.useFakeTimers();
		stubBrowser(() => new Promise<boolean>(() => {}));
		const answer = devicePasskeyAvailable();
		await vi.advanceTimersByTimeAsync(DEVICE_CHECK_MS);
		expect(await answer).toBe(false);
	});
});
