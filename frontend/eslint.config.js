// ESLint, tuned for the bugs agents make (docs/development/testing.md, "Linting the frontend"):
// catch what breaks silently, keep false positives rare. svelte-check does the
// type checking; this adds the rules it has no opinion on.
//
// Pinned exactly in package.json. typescript-eslint supports TypeScript <6.1,
// so a move to TypeScript 7 means revisiting the type-aware block below
// (next/deps-typescript-7.md).
import js from '@eslint/js';
import comments from '@eslint-community/eslint-plugin-eslint-comments';
import prettier from 'eslint-config-prettier';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';

// Selector pieces for the e2e regex rule below.
const RAW_TEXT_READERS = '/^(getByText|getByLabel|toHaveText|toContainText)$/';
const RAW_TEXT_FILTERS = '/^has(Not)?Text$/';
// A space, or an escape that means one (a pattern holding \x20 or \u0020 is still a space).
const SPACE = String.raw`/ |\\x20|\\u0020|\\u\{20\}|\\040/i`;
// A pattern the test's own code uses (str.replace(/a b/, ''), /a b/.test(x)) never reaches
// Playwright, so a space in it is fine.
const OWN_USE =
	':not(:matches(MemberExpression > .object, CallExpression[callee.property.name=/^(replace|replaceAll|match|matchAll|split|search|test|exec)$/] > .arguments))';
const REGEX_LITERAL = `Literal[regex.pattern=${SPACE}]${OWN_USE}`;
const REGEXP_CALL = `:matches(NewExpression, CallExpression)[callee.name="RegExp"]${OWN_USE}`;

export default ts.config(
	// Generated or vendored output: none of it is ours to lint.
	{
		ignores: ['build/', '.svelte-kit/', 'test-results/', 'playwright-report/', 'node_modules/'],
	},

	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,

	{
		languageOptions: {
			globals: { ...globals.browser, ...globals.node },
		},
		rules: {
			// A parameter that is deliberately unused starts with an underscore.
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
			],
			// Mutating a plain Map or Set and expecting the screen to follow is the
			// commonest Svelte 5 agent bug. Where a plain one is right, say why.
			'svelte/prefer-svelte-reactivity': 'error',
			// resolve() makes a link to a renamed route a compile error (typed routes).
			'svelte/no-navigation-without-resolve': 'error',
			// Cosmetic: mostly {' '} spacers.
			'svelte/no-useless-mustaches': 'off',
			// Its hits are deliberate `cond ? a() : b()` statements.
			'@typescript-eslint/no-unused-expressions': 'off',
			'no-unused-expressions': 'off',
		},
	},

	// Svelte files are parsed by svelte-eslint-parser; the <script lang="ts">
	// blocks go to the TypeScript parser.
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: { parser: ts.parser },
		},
	},

	// Three type-aware rules only. The full strictTypeChecked set gave ~4,100
	// findings, mostly no-unsafe-* from untyped res.json() in specs.
	{
		files: ['**/*.ts', '**/*.svelte', '**/*.svelte.ts'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
				extraFileExtensions: ['.svelte'],
			},
		},
		rules: {
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/no-misused-promises': 'error',
			'@typescript-eslint/await-thenable': 'error',
		},
	},

	// Tests and Playwright helpers cast around the types on purpose: untyped
	// res.json() bodies, and Component<any> to take any plan panel.
	{
		files: ['**/*.test.ts', 'tests/**/*.ts'],
		rules: { '@typescript-eslint/no-explicit-any': 'off' },
	},

	// Playwright matches a regex against the raw DOM text, where Svelte keeps a
	// template's line breaks. A literal space then misses text the screen shows,
	// and a toHaveCount(0) passes for nothing (and a not.toContainText too). Write
	// \s+, or pass a string, which has its whitespace normalised.
	//
	// A "reader" is a call or filter that matches a regex against raw text:
	// getByText, getByLabel, toHaveText, toContainText (also through a quoted
	// ['name']), and the hasText and hasNotText filters (also with a quoted key).
	// A spaced pattern anywhere inside a reader fails: a regex literal, or a
	// RegExp(...) with or without `new`, whose first argument holds a space in a
	// string, a template or a concatenation, in an array or a ternary.
	//
	// NOT covered: a pattern held in a variable and passed by name, and a regex
	// built from another regex's .source.
	{
		files: ['tests/e2e/**/*.ts'],
		rules: {
			'no-restricted-syntax': [
				'error',
				...[
					`CallExpression:matches([callee.property.name=${RAW_TEXT_READERS}], [callee.property.value=${RAW_TEXT_READERS}])`,
					`Property:matches([key.name=${RAW_TEXT_FILTERS}], [key.value=${RAW_TEXT_FILTERS}])`,
				]
					.flatMap((reader) => [
						`${reader} ${REGEX_LITERAL}`,
						`${reader} ${REGEXP_CALL} > Literal.arguments:first-child[value=${SPACE}]`,
						`${reader} ${REGEXP_CALL} > .arguments:first-child :matches(Literal[value=${SPACE}], TemplateElement[value.raw=${SPACE}])`,
					])
					.map((selector) => ({
						selector,
						message: 'A regex reads the raw DOM text, line breaks included: write \\s+ for a space.',
					})),
			],
		},
	},

	// The *Probe.svelte stand-ins take the props of the component they replace,
	// whether or not they draw them, so the real component's callers type-check.
	{
		files: ['**/*Probe.svelte'],
		rules: { 'svelte/no-unused-props': 'off' },
	},

	// Every disable comment says why, so the next agent knows whether the
	// suppression still holds.
	{
		plugins: { '@eslint-community/eslint-comments': comments },
		rules: {
			'@eslint-community/eslint-comments/require-description': 'error',
			// Off because reportUnusedDisableDirectives below already reports a stale
			// disable, and with the better message.
			'@eslint-community/eslint-comments/no-unused-disable': 'off',
		},
		linterOptions: { reportUnusedDisableDirectives: 'error' },
	},

	// Last, so nothing above can switch a formatting rule back on: Prettier owns
	// layout, ESLint owns bugs. These turn off the core, typescript-eslint and
	// eslint-plugin-svelte rules that fight it.
	prettier,
	...svelte.configs.prettier,

	// eslint-config-prettier turns this off, but lists it as safe to turn back on,
	// and it is a bug rule, not a layout rule: a line starting with `(` or `[` or a
	// template literal after a line with no semicolon is parsed as a call or an index
	// into the line above (automatic semicolon insertion). Prettier never writes that,
	// so this only fires on code that was not formatted.
	{ rules: { 'no-unexpected-multiline': 'error' } },
);
