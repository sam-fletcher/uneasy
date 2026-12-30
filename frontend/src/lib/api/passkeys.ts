// api/passkeys.ts — the passkey routes (handler/passkeys.go). Each ceremony is
// a begin, which returns the options for navigator.credentials, and a finish,
// which posts what the device made or signed. lib/passkey.ts does the browser
// half in between; these functions only carry JSON.

import { apiFetch } from './client';
import type { Account, Passkey } from './types';
import { clearPageCache } from '#lib/sync/pageCache.js';
import { accountChanged } from './accounts';

/** A begin response, as the server sends it: binary fields are base64url. */
export type PasskeyOptionsJSON = { publicKey: Record<string, unknown> };

/** A credential serialised for a finish request (lib/passkey.ts). */
export type PasskeyCredentialJSON = Record<string, unknown>;

export function beginPasskeySignup(username: string): Promise<PasskeyOptionsJSON> {
	return apiFetch('/passkeys/signup/begin', { method: 'POST', body: JSON.stringify({ username }) });
}

export async function finishPasskeySignup(credential: PasskeyCredentialJSON): Promise<Account> {
	const account = await apiFetch<Account>('/passkeys/signup/finish', {
		method: 'POST',
		body: JSON.stringify(credential),
	});
	accountChanged();
	return account;
}

export function beginPasskeyLogin(): Promise<PasskeyOptionsJSON> {
	return apiFetch('/passkeys/login/begin', { method: 'POST' });
}

export async function finishPasskeyLogin(credential: PasskeyCredentialJSON): Promise<Account> {
	// As with password login (accounts.ts): whoever was here before is not
	// who is here now.
	clearPageCache();
	const account = await apiFetch<Account>('/passkeys/login/finish', {
		method: 'POST',
		body: JSON.stringify(credential),
	});
	accountChanged();
	return account;
}

export function beginPasskeyRegistration(): Promise<PasskeyOptionsJSON> {
	return apiFetch('/passkeys/register/begin', { method: 'POST' });
}

export function finishPasskeyRegistration(credential: PasskeyCredentialJSON): Promise<Passkey> {
	return apiFetch('/passkeys/register/finish', { method: 'POST', body: JSON.stringify(credential) });
}

export function listPasskeys(): Promise<{ passkeys: Passkey[] }> {
	return apiFetch('/passkeys');
}

export async function deletePasskey(id: number): Promise<void> {
	await apiFetch<void>(`/passkeys/${id}`, { method: 'DELETE' });
}
