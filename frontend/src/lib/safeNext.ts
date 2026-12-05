/**
 * Where the entry screen sends a player once they're signed in: the ?next=
 * path it was given, when that is a page of this site other than the entry
 * screen itself, else Profile.
 *
 * Join links made ?next= something people paste around. SvelteKit's goto
 * refuses another site's address, so a bad value was never an open redirect,
 * but it left the player signed in on the entry screen with nothing happening.
 *
 * "Another site" is decided the way the browser decides it: by resolving the
 * value against this site and comparing origins. Prefix checks alone miss
 * "/\t/host" and "/\n/host", which a URL parser reads as "//host" once it has
 * dropped the tab or newline. "/" (or "/?…") is the entry screen, which would
 * just send them back here.
 */
const HERE = 'https://this-site.invalid';

export function safeNext(raw: string | null): string {
	if (!raw || !raw.startsWith('/')) return '/profile';
	let url: URL;
	try {
		url = new URL(raw, HERE);
	} catch {
		return '/profile';
	}
	if (url.origin !== HERE) return '/profile';
	if (url.pathname === '/') return '/profile';
	return url.pathname + url.search + url.hash;
}
