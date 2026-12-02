import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import ConnectionNotice from './ConnectionNotice.svelte';

/*
 * The strip shown at the very top of the screen while the table's live
 * connection is down. When it shows is ws.ts's business (see ws.test.ts) and
 * where it sits is +layout.svelte's (connectionStatus.test.ts); this pins what
 * it says and how it behaves.
 * Rendered through svelte/server, as the other component tests are, so every
 * assertion is about what the component emits.
 */

const strip = () => render(ConnectionNotice, { props: { onTry: vi.fn() } }).body;

describe('ConnectionNotice', () => {
	it('is announced when it appears, as a warning notice and not an error', () => {
		const html = strip();
		// role="status" (Notice's `live`): polite, so it doesn't interrupt typing.
		expect(html).toMatch(/<p[^>]*role="status"/);
		expect(html).toContain('data-tone="warning"');
		expect(html).not.toContain('role="alert"');
	});

	it('says what is wrong in words, so colour is never the only signal', () => {
		const html = strip();
		expect(html).toContain('Connection lost');
		expect(html).toContain("This table isn't updating");
		expect(html).toContain('Reconnecting');
	});

	it('offers "Try now" as the house secondary button', () => {
		const html = strip();
		expect(html).toMatch(/<button[^>]*class="[^"]*\baction-btn\b[^"]*\bsecondary\b[^"]*"[^>]*>Try now<\/button>/);
		expect(html).not.toContain('aria-disabled');
	});

	it('is always live: no "Trying…" label, no aria-disabled, no disabled', () => {
		// Each tap asks ws.ts's retryNow again, which will not open a second
		// socket while an attempt is in flight. "Reconnecting…" already says an
		// attempt is running, so the button never changes.
		const html = strip();
		expect(html).not.toContain('Trying');
		expect(html).not.toContain('aria-disabled');
		expect(html).not.toMatch(/<button[^>]*\sdisabled/);
	});

	it('stands on the raised grey with a 1px line under it, not tinted another way', () => {
		const src = readFileSync(new URL('./ConnectionNotice.svelte', import.meta.url), 'utf8');
		expect(src).toContain('background: var(--color-surface);');
		expect(src).toContain('border-bottom: 1px solid var(--color-border);');
		expect(src).not.toContain('surface-sunken');
	});
});
