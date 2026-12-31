// A note on this device that a player was signed in here, so that opening the home page,
// which the installed app does, can wait for the session check behind the loading title
// instead of drawing the sign-in page on the way to Profile. It is a guess about what to
// draw and nothing more: the server's answer decides where the visitor goes. getMe and
// logout (lib/api/accounts) keep it.

const KEY = 'uneasy:signed-in';

/** False when storage can't be read, so the page draws at once. */
export function wasSignedIn(): boolean {
	try {
		return localStorage.getItem(KEY) !== null;
	} catch {
		return false;
	}
}

export function noteSignedIn(signedIn: boolean): void {
	try {
		if (signedIn) localStorage.setItem(KEY, '1');
		else localStorage.removeItem(KEY);
	} catch {
		// Storage is off: the home page draws at once, as it would with no mark.
	}
}
