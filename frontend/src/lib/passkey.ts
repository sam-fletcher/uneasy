// lib/passkey.ts — the browser half of a passkey ceremony (handler/passkeys.go
// has the server half). The server's begin options arrive as JSON, with every
// binary field base64url-encoded; navigator.credentials wants those as bytes,
// and hands back a credential whose bytes must go back to the server as
// base64url again. That conversion, the feature checks and the words for a
// failed ceremony live here, so the entry page and Profile share them.
//
// Written out by hand rather than with PublicKeyCredential.parseCreationOptionsFromJSON
// and credential.toJSON(): those are recent (Safari 18.4), and a player on an
// older iPhone should still get a passkey.

import {
	ApiError,
	beginPasskeyLogin, finishPasskeyLogin,
	beginPasskeySignup, finishPasskeySignup,
	beginPasskeyRegistration, finishPasskeyRegistration,
	type Account, type Passkey, type PasskeyOptionsJSON, type PasskeyCredentialJSON,
} from './api';

// ── base64url ───────────────────────────────────────────────────────────────

export function fromBase64url(s: string): ArrayBuffer {
	const padded = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
	const raw = atob(padded);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return bytes.buffer;
}

export function toBase64url(buf: ArrayBuffer | ArrayBufferView): string {
	const bytes = buf instanceof ArrayBuffer
		? new Uint8Array(buf)
		: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
	let raw = '';
	for (const b of bytes) raw += String.fromCharCode(b);
	return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ── Options in ──────────────────────────────────────────────────────────────

type DescriptorJSON = { id: string; type: string; transports?: string[] };

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
	if (!Array.isArray(list)) return undefined;
	return (list as DescriptorJSON[]).map((d) => ({
		...d,
		id: fromBase64url(d.id),
		type: 'public-key',
		transports: d.transports as AuthenticatorTransport[] | undefined,
	}));
}

/** The server's create options, with challenge, user id and the passkeys to
 *  exclude turned into bytes. */
export function creationOptions(json: PasskeyOptionsJSON): PublicKeyCredentialCreationOptions {
	const pk = json.publicKey as Record<string, unknown> & {
		challenge: string;
		user: { id: string; name: string; displayName: string };
		excludeCredentials?: DescriptorJSON[];
	};
	return {
		...(pk as unknown as PublicKeyCredentialCreationOptions),
		challenge: fromBase64url(pk.challenge),
		user: { ...pk.user, id: fromBase64url(pk.user.id) },
		excludeCredentials: descriptors(pk.excludeCredentials),
	};
}

/** The server's get options, with the challenge (and any allowed passkeys)
 *  turned into bytes. */
export function requestOptions(json: PasskeyOptionsJSON): PublicKeyCredentialRequestOptions {
	const pk = json.publicKey as Record<string, unknown> & {
		challenge: string;
		allowCredentials?: DescriptorJSON[];
	};
	return {
		...(pk as unknown as PublicKeyCredentialRequestOptions),
		challenge: fromBase64url(pk.challenge),
		allowCredentials: descriptors(pk.allowCredentials),
	};
}

// ── Credential out ──────────────────────────────────────────────────────────

/** The parts of a PublicKeyCredential the server reads. Typed loosely so a
 *  test can hand in a plain object. */
export type CredentialLike = {
	id: string;
	rawId: ArrayBuffer;
	type: string;
	authenticatorAttachment?: string | null;
	getClientExtensionResults?: () => unknown;
	response: {
		clientDataJSON: ArrayBuffer;
		attestationObject?: ArrayBuffer;
		getTransports?: () => string[];
		authenticatorData?: ArrayBuffer;
		signature?: ArrayBuffer;
		userHandle?: ArrayBuffer | null;
	};
};

/** A credential as the finish routes read it: the WebAuthn JSON form, the
 *  same shape credential.toJSON() gives where a browser has it. */
export function credentialJSON(cred: CredentialLike): PasskeyCredentialJSON {
	const r = cred.response;
	const response: Record<string, unknown> = { clientDataJSON: toBase64url(r.clientDataJSON) };
	if (r.attestationObject) {
		response.attestationObject = toBase64url(r.attestationObject);
		response.transports = r.getTransports?.() ?? [];
	}
	if (r.authenticatorData) response.authenticatorData = toBase64url(r.authenticatorData);
	if (r.signature) response.signature = toBase64url(r.signature);
	if (r.userHandle) response.userHandle = toBase64url(r.userHandle);
	return {
		id: cred.id,
		rawId: toBase64url(cred.rawId),
		type: cred.type,
		response,
		clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
		authenticatorAttachment: cred.authenticatorAttachment ?? undefined,
	};
}

// ── Feature checks ──────────────────────────────────────────────────────────

/** The browser speaks WebAuthn at all. Enough for the Log in button: a passkey
 *  on a phone can sign in a laptop that has none of its own. */
export function passkeysSupported(): boolean {
	return typeof window !== 'undefined'
		&& typeof window.PublicKeyCredential === 'function'
		&& typeof navigator.credentials?.create === 'function';
}

/** This device can make and keep a passkey itself (Face ID, Touch ID, Windows
 *  Hello, an Android screen lock). Sign up is passkey-first only then: elsewhere
 *  "Sign up with a passkey" would open a QR code for another device, which is
 *  no way to meet a new player. */
export async function devicePasskeyAvailable(): Promise<boolean> {
	if (!passkeysSupported()) return false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const gaveUp = new Promise<boolean>((resolve) => {
		timer = setTimeout(() => resolve(false), DEVICE_CHECK_MS);
	});
	try {
		return await Promise.race([
			PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
			gaveUp,
		]);
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

/** How long the device check may take before the entry screen stops waiting
 *  and shows the password-first form. The check answers in milliseconds where
 *  it answers at all; a browser whose answer never comes mustn't leave the
 *  entry screen without its form. */
export const DEVICE_CHECK_MS = 1000;

// ── Waiting for the browser ─────────────────────────────────────────────────

/** How long to wait for the browser when the server's options name no time.
 *  The server forgets a begun ceremony after five minutes (handler/passkeys.go
 *  ceremonyTTL), so an answer after that couldn't sign anyone in. */
const CEREMONY_FALLBACK_MS = 5 * 60 * 1000;

const cancelled = () => new DOMException('The player cancelled.', 'AbortError');

/**
 * The browser's answer to `ask`, or a rejection once the player cancels
 * (`cancel`: an AbortError) or `limitMs` has passed (a TimeoutError, which
 * passkeyErrorMessage words as a ceremony that ended with no passkey).
 *
 * A browser settles a ceremony itself: the player picks a passkey or cancels,
 * or its own timer runs out. But a password manager's extension can take the
 * ceremony over and never settle it. 1Password did, on a site where it held
 * no passkey, after asking to be unlocked, and left the page on "Logging in…"
 * with every control disabled. So the page doesn't rely on an answer coming.
 * `ask` gets a signal to hand the browser, which drops its own request when
 * the wait ends; for an extension that ignores the signal, the wait ends here
 * all the same, and a late answer is ignored.
 */
export async function waitForBrowser<T>(
	ask: (signal: AbortSignal) => Promise<T>,
	limitMs: number,
	cancel?: AbortSignal,
): Promise<T> {
	// Cancelled while the server's options were on their way: never open the
	// prompt, since an extension that ignores the signal would still show it.
	if (cancel?.aborted) throw cancelled();

	const stop = new AbortController();
	// Why the wait ended, kept here rather than read back from the signal:
	// AbortSignal.reason is iOS 15.4 and later, and an older iPhone would
	// reject with undefined, which no message is written for.
	let why: DOMException | undefined;
	const end = (reason: DOMException) => {
		if (why) return;
		why = reason;
		stop.abort(reason);
	};
	// Listening before anything can abort, so no abort is missed.
	const stopped = new Promise<never>((_, reject) => {
		stop.signal.addEventListener('abort', () => reject(why), { once: true });
	});
	const onCancel = () => end(cancelled());
	const timer = setTimeout(
		() => end(new DOMException('No answer from the passkey prompt.', 'TimeoutError')),
		limitMs,
	);
	cancel?.addEventListener('abort', onCancel, { once: true });
	try {
		return await Promise.race([ask(stop.signal), stopped]);
	} finally {
		clearTimeout(timer);
		cancel?.removeEventListener('abort', onCancel);
	}
}

/**
 * True when a ceremony ended because the player pressed Cancel. The page then
 * says nothing: they chose to stop. A Cancel pressed while the server was
 * finishing a sign-in doesn't hide that request's own error, which isn't an
 * AbortError.
 */
export function cancelledByPlayer(e: unknown, cancel: AbortSignal): boolean {
	return cancel.aborted && e instanceof DOMException && e.name === 'AbortError';
}

/** The ceremony's time limit, as the server set it in the options. */
function limitOf(options: PasskeyOptionsJSON): number {
	const t = (options.publicKey as { timeout?: unknown }).timeout;
	return typeof t === 'number' && t > 0 ? t : CEREMONY_FALLBACK_MS;
}

// ── Ceremonies ──────────────────────────────────────────────────────────────
//
// Each takes an optional `cancel` signal: the page's Cancel, shown while it
// waits for the passkey prompt.

async function create(options: PasskeyOptionsJSON, cancel?: AbortSignal): Promise<PasskeyCredentialJSON> {
	const cred = await waitForBrowser(
		(signal) => navigator.credentials.create({ publicKey: creationOptions(options), signal }),
		limitOf(options),
		cancel,
	);
	if (!cred) throw new DOMException('No passkey was made.', 'NotAllowedError');
	return credentialJSON(cred as unknown as CredentialLike);
}

async function get(options: PasskeyOptionsJSON, cancel?: AbortSignal): Promise<PasskeyCredentialJSON> {
	const cred = await waitForBrowser(
		(signal) => navigator.credentials.get({ publicKey: requestOptions(options), signal }),
		limitOf(options),
		cancel,
	);
	if (!cred) throw new DOMException('No passkey was used.', 'NotAllowedError');
	return credentialJSON(cred as unknown as CredentialLike);
}

/** Sign up: a name and a new passkey make an account with no password. */
export async function signUpWithPasskey(username: string, cancel?: AbortSignal): Promise<Account> {
	return finishPasskeySignup(await create(await beginPasskeySignup(username), cancel));
}

/** Log in with whichever Uneasy passkey the device offers. */
export async function logInWithPasskey(cancel?: AbortSignal): Promise<Account> {
	return finishPasskeyLogin(await get(await beginPasskeyLogin(), cancel));
}

/** Add a passkey to the signed-in account. */
export async function addPasskey(cancel?: AbortSignal): Promise<Passkey> {
	return finishPasskeyRegistration(await create(await beginPasskeyRegistration(), cancel));
}

// ── Words ───────────────────────────────────────────────────────────────────

export type PasskeyAction = 'signup' | 'login' | 'add';

/** What to tell the player when a ceremony fails. The browser's own messages
 *  are written for developers, so its error *names* decide the words. */
export function passkeyErrorMessage(e: unknown, action: PasskeyAction): string {
	if (e instanceof ApiError) return e.message;
	const name = e instanceof DOMException || e instanceof Error ? e.name : '';
	switch (name) {
		// Cancelled, timed out, or (on login) no passkey for this site: the
		// browser deliberately reports all three the same way. TimeoutError is
		// waitForBrowser giving up on a prompt that never answered.
		case 'NotAllowedError':
		case 'AbortError':
		case 'TimeoutError':
			return action === 'login'
				? 'No passkey was used. Try again, or log in with your password.'
				: action === 'signup'
					? 'No passkey was made. Try again, or use a password instead.'
					: 'No passkey was made.';
		case 'InvalidStateError':
			return action === 'signup'
				? 'This device already has a passkey for Uneasy. Log in with it instead.'
				: 'This device already has a passkey for your account.';
		case 'SecurityError':
			return "Passkeys don't work on this web address.";
		default:
			return action === 'login' ? 'Passkey login failed.' : 'The passkey couldn’t be made.';
	}
}

/** "Added 3 Dec · last used today": a passkey's row on Profile. The device's
 *  name isn't something a site can learn, so its dates stand in. */
export function passkeyLine(p: Passkey, now: Date): string {
	const added = `Added ${dayLabel(p.created_at, now, false)}`;
	return p.last_used_at ? `${added} · last used ${dayLabel(p.last_used_at, now, true)}` : added;
}

function dayLabel(iso: string, now: Date, relative: boolean): string {
	const d = new Date(iso);
	const sameDay = (a: Date, b: Date) =>
		a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
	if (relative) {
		if (sameDay(d, now)) return 'today';
		if (sameDay(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'yesterday';
	}
	const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
	if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
	return d.toLocaleDateString(undefined, opts);
}
