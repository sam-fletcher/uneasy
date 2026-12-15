import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint, Linter } from 'eslint';
import ts from 'typescript-eslint';

/*
 * eslint.config.js fails a regex with a literal space in an e2e spec's getByText,
 * hasText or hasNotText. A config block whose `files` glob stops matching (the specs move,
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

	it('catches a literal space and passes the two ways round it', async () => {
		const rule = (await ruleFor(FILES[0]))!;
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

		expect(caught('page.getByText(/a b/)')).toBe(1);
		expect(caught("page.getByText(new RegExp('a b'))")).toBe(1);
		expect(caught('page.getByText(new RegExp(`a ${name}`, "i"))')).toBe(1);
		expect(caught('page.locator("p").filter({ hasText: /a b/ })')).toBe(1);
		expect(caught('page.locator("p", { hasNotText: /a b/ })')).toBe(1);
		expect(caught("page.locator('p').filter({ hasText: new RegExp('a b') })")).toBe(1);
		expect(caught('page.locator("p", { hasNotText: new RegExp(`a ${name}`) })')).toBe(1);

		expect(caught('page.getByText(/a\\s+b/)')).toBe(0);
		expect(caught("page.getByText('a b')")).toBe(0);
		expect(caught("page.getByText(new RegExp('a', 'i'))")).toBe(0);
	});
});
