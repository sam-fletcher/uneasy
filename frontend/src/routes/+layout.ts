import { stylesApplied } from '#lib/boot/appStyles.js';

// Disable SSR globally — we're running as a pure SPA backed by the Go API.
// SvelteKit still gives us file-based routing; it just renders everything
// client-side rather than on a Node server.
export const ssr = false;
export const prerender = false;

// The first screen waits for the stylesheets, which no longer hold the page back
// themselves (lib/boot/appStyles).
export async function load() {
	await stylesApplied(document);
}
