import { defineConfig, devices } from '@playwright/test';
import { E2E } from './tests/e2e/baseUrl';

export default defineConfig({
	testDir: './tests/e2e',
	// Aborts the whole run at once, with one message, if the app is down or
	// returning errors (instead of ~150 specs each timing out at 30s).
	globalSetup: './tests/e2e/globalSetup.ts',
	// Spec files run side by side; the tests within one file still run in order
	// (side by side is untried for them).
	fullyParallel: false,
	forbidOnly: !!process.env.CI,
	retries: 0,
	// Two files at a time on a developer's machine, one on GitHub (which sets
	// CI=true). Each test seeds its own game, so what parallel files share is the
	// server, the database and the account names (docs/development/e2e-tests.md,
	// "Specs run side by side").
	//
	// Measured 2026-12-14, all 456 tests on a 10-core Mac: 1 worker 9.1 min;
	// 2 workers 5.1 to 5.3 min (four runs, all passing); 4 workers 3.1 min (two
	// runs). On GitHub's 4-CPU runner the browsers, the server and Postgres crowd
	// each other. Two runs there of 459 tests on 2 workers: 9 min 20 s with all
	// passing, and 8 min 58 s with 2 failed on timing. The nightlies before took
	// 10 to 12.5 min on 1. A nightly is worth having only if a red run means
	// something, so a minute or so saved is a bad trade there.
	workers: process.env.CI ? 1 : 2,
	// Locally: the plain `list`. On CI (GitHub Actions sets CI=true): the same
	// list in the log, plus
	//  - `json`, a machine-readable report the nightly workflow reads to name
	//    the failing specs in the issue it files. It sits inside test-results/
	//    so one folder upload carries it together with the traces.
	//  - `github`, which turns each failure into an annotation on the run page.
	reporter: process.env.CI ? [['list'], ['json', { outputFile: 'test-results/report.json' }], ['github']] : 'list',
	use: {
		baseURL: E2E,
		trace: 'retain-on-failure',
	},
	projects: [
		{
			name: 'chromium',
			use: { ...devices['Desktop Chrome'] },
		},
	],
});
