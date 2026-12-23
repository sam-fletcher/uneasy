import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanType } from '#lib/api/index.js';
import { DECREE_BUFFET, DUEL_BUFFET, LIAISE_BUFFET } from '#lib/plans/buffets.js';
import { MAKE_OPTIONS, MAR_OPTIONS } from '../shared';
import { MAKE_OPTS, MAR_OPTS } from '../festivity/options';
import { MI_MAR_OPTIONS } from '../introductions/shared';
import { OPTIONS as HISTORIES_OPTIONS } from '../histories/shared';
import { OPTIONS as SEEK_OPTIONS } from '../seek/shared';
import { rumorOptions } from '../rumors/shared';
import { ASSET_GAINS, givesPreparerAsset, type AssetGainKey } from './assetGains';

// The table of which picks give the preparer an asset (assetGains.ts) against the places the app
// offers those picks. Two drifts it stops: a plan that has a list of picks gains one the table doesn't
// classify (or the table keeps one the plan no longer offers), and a hand drawn for a key the table
// says gives nothing, or a gives:true entry nobody draws a hand for. The `step/` entries, and Decree's
// and the Duel's, have no pick list to be compared with: a new way for those to give an asset has to be
// added by hand (only a change to the lists Help shows for them is noticed). The server's side of the same facts is
// handler/demand_asset_gains_integration_test.go.

const keysOf = (plan: PlanType, prefix: string): string[] =>
	Object.keys(ASSET_GAINS[plan])
		.filter((k) => k.startsWith(`${prefix}/`))
		.map((k) => k.slice(prefix.length + 1))
		.toSorted();
const names = (list: readonly { key: string }[] | undefined) => (list ?? []).map((o) => o.key).toSorted();

describe('every pick on a plan’s list of picks is classified', () => {
	it.each([
		['exchange_courtiers', names(MAKE_OPTIONS.exchange_courtiers), names(MAR_OPTIONS.exchange_courtiers)],
		['make_introductions', names(MAKE_OPTIONS.make_introductions), names(MI_MAR_OPTIONS)],
		['spread_propaganda', names(MAKE_OPTIONS.spread_propaganda), names(MAR_OPTIONS.spread_propaganda)],
		[
			'spread_rumors',
			names(rumorOptions(false, { mc: 'm', preparer: 'p', targetOwner: 't', shelter: 's' })),
			names(rumorOptions(true, { mc: 'm', preparer: 'p', targetOwner: 't', shelter: 's' })),
		],
		['host_festivity', names(MAKE_OPTS), names(MAR_OPTS)],
		['seek_answers', names(SEEK_OPTIONS), []],
		['chronicle_histories', names(HISTORIES_OPTIONS), []],
	] as [PlanType, string[], string[]][])('%s: the make and mar lists match the table', (plan, make, mar) => {
		expect(keysOf(plan, 'make')).toEqual(make);
		expect(keysOf(plan, 'mar')).toEqual(mar);
	});

	it('clandestinely_liaise: the Things We Share list matches the table', () => {
		const share = LIAISE_BUFFET.find((t) => t.key === 'share')?.opts ?? [];
		expect(keysOf('clandestinely_liaise', 'share')).toEqual(names(share));
	});

	// Neither plan has a list of picks: their entries are steps. What Help lists for each is what those
	// entries were decided against, so a new line there has to be looked at.
	it.each([
		[
			'propose_decree',
			DECREE_BUFFET,
			['make/addendum', 'make/law', 'make/resource', 'mar/addendum', 'mar/amend', 'mar/resource'],
		],
		['propose_duel', DUEL_BUFFET, ['make/leverage', 'mar/leverage']],
	] as const)('%s: Help lists what the step entries were decided against', (_plan, buffet, expected) => {
		const listed = buffet.flatMap((t) => (t.opts ?? []).map((o) => `${t.key}/${o.key}`));
		expect(listed.toSorted()).toEqual(expected);
	});

	it('the plans that cannot be demanded against have nothing in it', () => {
		expect(Object.keys(ASSET_GAINS.make_war)).toEqual([]);
		expect(Object.keys(ASSET_GAINS.make_demands)).toEqual([]);
	});

	it('Seek Answers and Chronicle Histories award no asset, so never carry a hand', () => {
		for (const plan of ['seek_answers', 'chronicle_histories'] as const) {
			expect(Object.keys(ASSET_GAINS[plan]).some((k) => givesPreparerAsset(plan, k))).toBe(false);
		}
	});
});

describe('the table says what the server redirects', () => {
	// The server redirects only the preparer's own incoming asset, on a make or (the fair trade and two of
	// the newcomer fates) on a mar.
	const GIVES: AssetGainKey[] = [
		'exchange_courtiers/step/make',
		'exchange_courtiers/step/fair_trade_accept',
		'exchange_courtiers/mar/fair_trade',
		'make_introductions/make/peers_arrive',
		'make_introductions/mar/broken_arrival',
		'make_introductions/mar/broken_journey',
		'spread_propaganda/make/create_artifact',
		'spread_rumors/make/take_asset',
		'spread_rumors/step/take_consent',
		'propose_decree/step/enact',
		'propose_duel/step/claim',
		'host_festivity/make/introduce_peer',
		'host_festivity/make/take_center_peer',
		'clandestinely_liaise/share/take_gift',
	];

	it('gives exactly these', () => {
		const given = (Object.keys(ASSET_GAINS) as PlanType[]).flatMap((plan) =>
			Object.keys(ASSET_GAINS[plan])
				.filter((k) => givesPreparerAsset(plan, k))
				.map((k) => `${plan}/${k}`),
		);
		expect(given.toSorted()).toEqual([...GIVES].toSorted());
	});

	it('does not give for the picks a reader might expect to', () => {
		// An exchange's outgoing side and the target's takes; a mar's take; a look; a rumor; a duel at the event.
		expect(givesPreparerAsset('exchange_courtiers', 'mar/riposte')).toBe(false);
		expect(givesPreparerAsset('exchange_courtiers', 'mar/forfeit')).toBe(false);
		expect(givesPreparerAsset('spread_rumors', 'mar/take_asset')).toBe(false);
		expect(givesPreparerAsset('spread_rumors', 'make/hide_source')).toBe(false);
		expect(givesPreparerAsset('clandestinely_liaise', 'share/look_at_secret')).toBe(false);
		expect(givesPreparerAsset('host_festivity', 'make/challenge_duel')).toBe(false);
		expect(givesPreparerAsset('make_introductions', 'mar/delayed')).toBe(false);
		expect(givesPreparerAsset('make_introductions', 'mar/other_retinue')).toBe(false);
	});

	it('names the server function behind each gain', () => {
		for (const plan of Object.keys(ASSET_GAINS) as PlanType[]) {
			for (const [key, entry] of Object.entries<{ gives: boolean; by: string }>(ASSET_GAINS[plan])) {
				expect(entry.by !== '', `${plan}/${key}`).toBe(entry.gives);
			}
		}
	});
});

describe('a hand is drawn where the table says, and only there', () => {
	const COMPONENTS = join(__dirname, '..', '..');
	const walk = (dir: string): string[] =>
		readdirSync(dir).flatMap((n) => {
			const full = join(dir, n);
			return statSync(full).isDirectory() ? walk(full) : n.endsWith('.svelte') ? [full] : [];
		});
	// Every `plan/make/key`, `plan/mar/key`, `plan/step/key` or `plan/share/key` written in a component.
	const KEY = /['"]([a-z_]+\/(?:make|mar|step|share)\/[a-z_]+)['"]/g;
	const used = new Map<string, string[]>();
	for (const file of walk(COMPONENTS)) {
		const src = readFileSync(file, 'utf8');
		for (const [, key] of src.matchAll(KEY)) used.set(key, [...(used.get(key) ?? []), file]);
	}

	it('the scan sees the hands', () => {
		expect(used.size).toBeGreaterThan(10);
	});

	it('every gives:true entry has a hand drawn for it somewhere', () => {
		const missing = (Object.keys(ASSET_GAINS) as PlanType[]).flatMap((plan) =>
			Object.keys(ASSET_GAINS[plan])
				.filter((k) => givesPreparerAsset(plan, k) && !used.has(`${plan}/${k}`))
				.map((k) => `${plan}/${k}`),
		);
		expect(missing).toEqual([]);
	});

	it('no hand is drawn for a key that gives nothing, or is not in the table', () => {
		const bad = [...used.keys()].filter((key) => {
			const [planType, ...rest] = key.split('/');
			return !givesPreparerAsset(planType as PlanType, rest.join('/'));
		});
		expect(bad).toEqual([]);
	});
});
