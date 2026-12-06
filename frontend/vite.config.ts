import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

// No build.target on purpose: Vite 8's default floor (Safari 16.4, Chrome 111,
// Firefox 114) is the owner's choice. Every iPhone from the iPhone 8 on runs iOS 16.4+.
export default defineConfig({
	plugins: [
		sveltekit({
			// adapter-static outputs a directory of HTML/JS/CSS that the Go binary
			// can serve as static files (or embed). The fallback index.html enables
			// SPA-style client-side routing — all unknown paths return index.html
			// and the client-side router takes over.
			adapter: adapter({
				fallback: 'index.html'
			}),
			// Kit 3 dropped the built-in $lib alias. Kept here so no import has to
			// change in this PR; next/deps-lib-subpath-imports.md replaces it.
			alias: { $lib: 'src/lib' }
		})
	],
	test: {
		// Pure-TS unit tests co-located under src/ ($lib plus route folders).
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
			port: 5173
		}
	}
});
