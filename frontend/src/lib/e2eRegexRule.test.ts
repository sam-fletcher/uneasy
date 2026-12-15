import { beforeAll, describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint, Linter } from 'eslint';
import ts from 'typescript-eslint';

/*
 * eslint.config.js fails a regex with a literal space in an e2e spec's getByText,
 * getByLabel, toHaveText, toContainText, hasText or hasNotText. A config block whose `files` glob stops matching (the specs move,
 * a pattern is mistyped) says nothing at all, so this asks ESLint which rules
 * each file under tests/e2e really gets, and runs them on made-up lines.
 */
const FRONTEND = join(__dirname, '../..');
const E2E = join(FRONTEND, 'tests/e2e');
const FILES = readdirSync(E2E, { recursive: true, encoding: 'utf8' })
	.filter((f) => f.endsWith('.ts'))
	.map((f) => join(E2E, f));

const eslint = new ESLint({ cwd: FRONTEND });
const ruleFor = async (file: string): Promise<Linter.RuleEntry | undefined> =>
	(await eslint.calculateConfigForFile(file))?.rules?.['no-restricted-syntax'];

describe('the e2e regex rule', () => {
	it('is on for every file under tests/e2e', async () => {
		expect(FILES.length).toBeGreaterThan(0);
		const without: string[] = [];
		for (const file of FILES) {
			const entry = await ruleFor(file);
			// ESLint hands back the severity as a number: 2 is "error".
			if (!Array.isArray(entry) || entry[0] !== 2) without.push(file);
		}
		expect(without).toEqual([]);
	});

	describe('on made-up lines', () => {
		let rule: Linter.RuleEntry;
		beforeAll(async () => {
			rule = (await ruleFor(FILES[0]))!;
		});
		const caught = (code: string) =>
			new Linter().verify(
				code,
				[
					{
						files: ['**/*.ts'],
						languageOptions: { parser: ts.parser as Linter.Parser },
						rules: { 'no-restricted-syntax': rule },
					},
				],
				{ filename: 'a.ts' },
			).length;

		it('passes nothing at all', () => {
			expect(caught('')).toBe(0);
		});

		// Every reader, with a spaced pattern written each way a spec might write it.
		const readers: [string, (pattern: string) => string][] = [
			['getByText', (p) => `page.getByText(${p})`],
			['getByLabel', (p) => `page.getByLabel(${p})`],
			['a quoted getByText', (p) => `page['getByText'](${p})`],
			['expectHeading', (p) => `await expectHeading(page, ${p})`],
			['toHaveText', (p) => `await expect(loc).toHaveText(${p})`],
			['toHaveText with options', (p) => `await expect(loc).toHaveText(${p}, { timeout: 1 })`],
			['toContainText', (p) => `await expect(loc).toContainText(${p})`],
			['not.toContainText', (p) => `await expect(loc).not.toContainText(${p})`],
			['not.toHaveText', (p) => `await expect(loc).not.toHaveText(${p})`],
			['an array of patterns', (p) => `await expect(loc).toHaveText([${p}, /c/])`],
			['hasText', (p) => `page.locator('p').filter({ hasText: ${p} })`],
			['hasNotText', (p) => `page.locator('p', { hasNotText: ${p} })`],
			['a quoted hasText key', (p) => `page.locator('p', { 'hasText': ${p} })`],
			['a quoted hasNotText key', (p) => `page.locator('p').filter({ "hasNotText": ${p} })`],
		];
		const spaced = [
			'/a b/',
			'/a b/i',
			'/a\\x20b/',
			'/a\\u0020b/',
			'/a[ ]b/',
			"new RegExp('a\\\\x20b')",
			"new RegExp('a b')",
			"RegExp('a b')",
			"new RegExp('a b', 'i')",
			'new RegExp(`a ${name}`)',
			'new RegExp(`a${name} b`, "i")',
			"new RegExp('a ' + name)",
			"new RegExp(name + ' b')",
			"new RegExp(prefix + ('a b'))",
			"new RegExp(['a', 'b'].join(' '))",
			'flag ? /a b/ : /c/',
			'flag ? /c/ : /a b/',
			"flag ? new RegExp('a b') : /c/",
			'(flag ? /c/ : /a b/)',
			'name || /a b/',
		];
		for (const [name, write] of readers) {
			for (const pattern of spaced) {
				it(`fails ${pattern} in ${name}`, () => {
					expect(caught(write(pattern))).toBeGreaterThan(0);
				});
			}
		}

		const fine = [
			'/a\\s+b/',
			'/a\\sb/',
			"'a b'",
			'`a ${name}`',
			"new RegExp('a', 'i')",
			"new RegExp('a\\\\s+b')",
			"RegExp('a\\\\s+b', 'i')",
			'new RegExp(name)',
			"new RegExp(name, 'a b')", // a flags string is not a pattern
			"x.replace(/^(a|b) /, '')", // the spec's own string handling, never sent to Playwright
			"new RegExp(name.replace(' ', '\\\\s+'))", // the space is what is looked for, not the pattern
			"new RegExp(name.split(' ').join('\\\\s+'))",
			"x.replace(new RegExp('a b'), '')",
			"/a b/.test(x) ? 'a' : 'b'",
		];
		for (const [name, write] of readers) {
			for (const pattern of fine) {
				it(`passes ${pattern} in ${name}`, () => {
					expect(caught(write(pattern))).toBe(0);
				});
			}
		}

		// Before the call is not the call's pattern: a role name is normalised by Playwright.
		it('does not look at what comes before the reader', () => {
			expect(caught("await expect(page.getByRole('button', { name: /Pay now/ })).toHaveText('Pay now')")).toBe(0);
			expect(caught("await expect(page.getByRole('button', { name: /Pay now/ })).toContainText(/Pay\\s+now/)")).toBe(0);
			expect(caught("page.getByRole('button', { name: /Pay now/ }).getByText('Pay now')")).toBe(0);
			expect(caught("page.getByRole('button', { name: new RegExp('Pay now') }).getByText(/pay/)")).toBe(0);
			expect(caught("page.getByRole('row', { name: /Pay now/ }).filter({ hasText: 'x' })")).toBe(0);
			expect(caught("page.getByRole('row', { name: /Pay now/ }).getByLabel('x')")).toBe(0);
			// ...but the same call with a spaced pattern of its own is caught.
			expect(caught("await expect(page.getByRole('button', { name: /Pay now/ })).toHaveText(/Pay now/)")).toBe(1);
			expect(caught("page.getByRole('button', { name: /Pay now/ }).getByText(/Pay now/)")).toBe(1);
		});

		it('leaves a spaced regex outside a reader alone', () => {
			expect(caught('const re = /a b/; expect(re.test(x)).toBe(true)')).toBe(0);
			expect(caught("page.getByRole('button', { name: 'a b' })")).toBe(0);
		});

		it('does not cover a pattern held in a variable (the rule says so)', () => {
			expect(caught('const re = /a b/; page.getByText(re)')).toBe(0);
		});

		// Opening a table: visitTable and reloadTable wait until it has drawn, a plain goto or reload does not.
		describe('opening a table', () => {
			// Every way a spec might write the address of a table. Each is one violation.
			const tableGotos: [string, string][] = [
				['a template', 'await page.goto(`/table/${id}`)'],
				['a template, after a base', 'await page.goto(`${base}/table/${id}`)'],
				['a template, after the base URL and more', 'await page.goto(`${E2E}/table/${id}`)'],
				['a string', "await page.goto('/table/12')"],
				['a double-quoted string', 'await page.goto("/table/12")'],
				['a concatenation', "await page.goto('/table/' + id)"],
				['a concatenation, ahead of the id', "await page.goto(prefix + '/table/' + id)"],
				['a variable', 'const url = `/table/${id}`; await page.goto(url)'],
				['a property', 'await page.goto(game.url)'],
				['a call', 'await page.goto(tableUrl(id))'],
				["the page's own address", 'await bobPage.goto(page.url())'],
				['a condition', "await page.goto(ok ? '/' : other)"],
				['a cast', 'await page.goto(url as string)'],
				['a template that is only a variable', 'await page.goto(`${url}`)'],
				['a quoted method name', "await page['goto'](`/table/${id}`)"],
				['with options', 'await page.goto(`/table/${id}`, { waitUntil: "commit" })'],
				['on another seat', 'await seats.bob.page.goto(`/table/${id}`)'],
				['in a Promise.all', 'await Promise.all([a.goto(`/table/${id}`), b.goto(`/table/${id}`)])'],
			];
			for (const [name, code] of tableGotos) {
				it(`fails goto to ${name}`, () => {
					expect(caught(code)).toBeGreaterThan(0);
				});
			}
			it('fails a reload of the page', () => {
				expect(caught('await page.reload()')).toBe(1);
				expect(caught("await page.reload({ waitUntil: 'commit' })")).toBe(1);
				expect(caught('await bob.page.reload()')).toBe(1);
			});

			it('passes nothing at all', () => {
				expect(caught('')).toBe(0);
			});
			it('passes the pages that are not a table', () => {
				expect(caught("await page.goto('/')")).toBe(0);
				expect(caught("await page.goto('/profile')")).toBe(0);
				expect(caught('await page.goto(`/join/${code}`)')).toBe(0);
				expect(caught('await page.goto(`${E2E}/?mode=signup`)')).toBe(0);
				expect(caught('await page.goto(`${E2E}/`)')).toBe(0);
			});
			it('passes the helpers, and a reload inside the page', () => {
				expect(caught('await visitTable(page, id)')).toBe(0);
				expect(caught('await reloadTable(page)')).toBe(0);
				expect(caught('await page.evaluate(() => window.location.reload())')).toBe(0);
				expect(caught('await page.evaluate(() => location.reload())')).toBe(0);
			});
		});
	});
});
