import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

// No build.target on purpose: Vite 8's default (Safari 16.4, Chrome 111, Firefox 114)
// is the owner's choice. Every iPhone from the iPhone 8 on runs iOS 16.4+. The oldest
// browsers we support are newer, Chrome 117 and Firefox 121, because our CSS uses
// subgrid and :has(): docs/decisions/hosting-and-operations.md.
export default defineConfig({
	plugins: [
		sveltekit({
			// adapter-static outputs a directory of HTML/JS/CSS that the Go binary
			// can serve as static files (or embed). The fallback index.html enables
			// SPA-style client-side routing — all unknown paths return index.html
			// and the client-side router takes over.
			adapter: adapter({
				fallback: 'index.html',
			}),
			// Why a tab can go stale: a tab left open across a deploy keeps the OLD
			// build's chunk hashes baked into its JS. Those files are gone from the
			// new build, and the Go server's SPA fallback answers any unknown path
			// with index.html at 200 text/html (cmd/server/main.go, setupFrontend),
			// so a stale chunk never 404s: it arrives as HTML and dies at parse
			// time. SvelteKit hard-reloads when a *navigation* hits that, so route
			// changes self-heal; what breaks is in-place lazy loading (hover
			// preloads, deferred components), which fails silently in the console.
			// Hence the banner (UpdateBanner.svelte), driven by `updated.current`
			// from `$app/state`.
			//
			// Why no timer: SvelteKit already checks _app/version.json whenever a
			// tab regains focus or becomes visible, which is exactly when a stale
			// tab is about to be used, and costs one request for a static embedded
			// file that touches no DB. Its default also polls every hour. We set
			// that to 0 because a timer wakes the stack for tabs nobody is looking
			// at, the same cost mistake as the notifications ticker (see the
			// refresh-on-return note in routes/profile/+page.svelte).
			//
			// Dev: `updated.check()` returns false under DEV, so the banner only
			// ever appears against a real production build.
			version: {
				pollInterval: 0,
			},
		}),
	],
	test: {
		// Pure-TS unit tests co-located under src/ (src/lib plus route folders).
		// The Playwright suite lives under tests/e2e/ (outside src/) and is
		// excluded here.
		include: ['src/lib/**/*.{test,spec}.ts', 'src/routes/**/*.{test,spec}.ts'],
	},
	server: {
		// In docker-compose, Vite needs to accept connections from outside the
		// container (the Go proxy running in a different container).
		host: '0.0.0.0',
		port: 5173,
		// HMR websocket: tell the browser where to connect for hot reload.
		// When running behind the Go proxy on port 8080, HMR still connects
		// directly to Vite on 5173.
		hmr: {
			host: 'localhost',
			port: 5173,
		},
	},
});
