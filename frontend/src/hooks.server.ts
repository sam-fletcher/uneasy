// The app has no server of its own (ssr is off; the Go server serves the built files).
// This runs when adapter-static writes index.html, and in `vite dev`.
import type { Handle } from '@sveltejs/kit/hooks';
import { deferStylesheets } from '#lib/boot/appStyles.js';

export const handle: Handle = ({ event, resolve }) =>
	resolve(event, { transformPageChunk: ({ html }) => deferStylesheets(html) });
