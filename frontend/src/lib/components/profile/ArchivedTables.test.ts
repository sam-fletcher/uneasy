import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import ArchivedTables from './ArchivedTables.svelte';
import type { MyTable } from '#lib/api/index.js';

/*
 * The Archived group: a disclosure row that is shut until asked for. Rendered
 * through svelte/server (no jsdom), so the tap itself, and staying open while
 * the list refetches, are tests/e2e/profile_tables.spec.ts's to check.
 */

function table(id: number): MyTable {
	return {
		game_id: id,
		join_code: `CODE${id}`,
		is_facilitator: false,
		joined_at: '2026-08-01T00:00:00Z',
		phase: 'main_event',
		current_row: id,
		plan_type: null,
		prologue_ranking_step: null,
		ending_vote_open: false,
		shake_up_category: null,
		player_id: 10,
		players: [{ id: 10, display_name: 'ash', token_color: null, seat_order: 1, online: false }],
		waiting_on_player_ids: [10],
		unread_count: 0,
		reminder_muted_until: null,
		reminder_exhausted: false,
		archived: true,
	};
}

const html = (defaultOpen?: boolean) =>
	render(ArchivedTables, { props: { heading: 'Archived', tables: [table(3), table(8)], defaultOpen } }).body;

describe('ArchivedTables', () => {
	it('starts shut: it says how many tables it holds and draws none of them', () => {
		const body = html();
		expect(body).toContain('Archived · 2');
		expect(body).toContain('aria-expanded="false"');
		expect(body).toContain('data-kind="caret"');
		expect(body).not.toContain('href="/table/');
		expect(body).not.toMatch(/\bhas-body\b/);
	});

	it('opened, lists its tables under their own titles, with no turn shown', () => {
		const body = html(true);
		expect(body).toContain('aria-expanded="true"');
		expect(body).toMatch(/\bhas-body\b/);
		expect(body).toContain('href="/table/3"');
		expect(body).toContain('href="/table/8"');
		expect(body).toContain('Row 3');
		expect(body).not.toContain('clock-mark');
		expect(body).not.toMatch(/class="bell[ "]/);
	});

	it('is the shared disclosure row, a heading like the other groups', () => {
		const body = html();
		expect(body).toMatch(/<h3 class="[^"]*\bdisclosure\b/);
		expect(body).toMatch(/<button type="button" class="tap-row[ "]/);
	});
});
