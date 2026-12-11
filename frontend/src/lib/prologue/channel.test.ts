import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrologueChannel, isPrologueEvent } from './channel';

afterEach(() => vi.useRealTimers());

describe('PrologueChannel', () => {
	it('hands a subscriber the typed payload', () => {
		const channel = new PrologueChannel();
		const seen: Array<{ player_id: number; ready: boolean }> = [];
		// `d` is typed by the event name: reading `d.ready` compiles only because the map says so.
		channel.on('prologue.closing_ready_changed', (d) => seen.push({ player_id: d.player_id, ready: d.ready }));
		channel.emit('prologue.closing_ready_changed', { player_id: 2, ready: true });
		expect(seen).toEqual([{ player_id: 2, ready: true }]);
	});

	it('delivers an event only to the subscribers of that event', () => {
		const channel = new PrologueChannel();
		const done = vi.fn();
		const ready = vi.fn();
		channel.on('prologue.extra_peer_created', done);
		channel.on('prologue.closing_ready_changed', ready);
		channel.emit('prologue.closing_ready_changed', { player_id: 1, ready: true });
		expect(done).not.toHaveBeenCalled();
		expect(ready).toHaveBeenCalledWith({ player_id: 1, ready: true });
	});

	it('stops delivering once the subscriber has been released', () => {
		const channel = new PrologueChannel();
		const handler = vi.fn();
		const off = channel.on('prologue.ranking_step_changed', handler);
		expect(channel.listenerCount('prologue.ranking_step_changed')).toBe(1);
		off();
		expect(channel.listenerCount('prologue.ranking_step_changed')).toBe(0);
		channel.emit('prologue.ranking_step_changed', { step: 'power' });
		expect(handler).not.toHaveBeenCalled();
	});

	it('keeps one table out of another', () => {
		const a = new PrologueChannel();
		const b = new PrologueChannel();
		const handler = vi.fn();
		a.on('prologue.ranking_step_changed', handler);
		b.emit('prologue.ranking_step_changed', { step: 'power' });
		expect(handler).not.toHaveBeenCalled();
	});

	it('lets a subscriber release itself while the event is being delivered', () => {
		const channel = new PrologueChannel();
		const second = vi.fn();
		const off = channel.on('prologue.extra_peer_created', () => off());
		channel.on('prologue.extra_peer_created', second);
		channel.emit('prologue.extra_peer_created', { player_id: 1, tile_id: 'x', asset_id: 1 });
		expect(second).toHaveBeenCalledTimes(1);
	});

	it('does not let one subscriber that throws stop the others', () => {
		vi.useFakeTimers();
		const channel = new PrologueChannel();
		const after = vi.fn();
		channel.on('prologue.extra_peer_created', () => {
			throw new Error('boom');
		});
		channel.on('prologue.extra_peer_created', after);
		channel.emit('prologue.extra_peer_created', { player_id: 1, tile_id: 'x', asset_id: 1 });
		expect(after).toHaveBeenCalledTimes(1);
		// the error is rethrown outside the delivery, so it still reaches the console
		expect(() => vi.runAllTimers()).toThrow('boom');
	});

	describe('resync (the page re-read the table after a reconnect)', () => {
		it('reaches every subscriber, and stops once one is released', () => {
			const channel = new PrologueChannel();
			const a = vi.fn();
			const b = vi.fn();
			const offA = channel.onResync(a);
			channel.onResync(b);
			channel.resync();
			offA();
			channel.resync();
			expect(a).toHaveBeenCalledTimes(1);
			expect(b).toHaveBeenCalledTimes(2);
		});

		it('is not something the socket can send', () => {
			const channel = new PrologueChannel();
			const handler = vi.fn();
			channel.onResync(handler);
			expect(channel.relay('prologue.resync', {})).toBe(false);
			expect(handler).not.toHaveBeenCalled();
		});
	});

	describe('relay (a message off the socket)', () => {
		it('delivers each of the six prologue events', () => {
			const channel = new PrologueChannel();
			const names = [
				'prologue.choice_claimed',
				'prologue.turn_advanced',
				'prologue.ranking_step_changed',
				'prologue.track_ranked',
				'prologue.extra_peer_created',
				'prologue.closing_ready_changed',
			] as const;
			for (const name of names) {
				const handler = vi.fn();
				channel.on(name, handler);
				const payload = { marker: name };
				expect(channel.relay(name, payload)).toBe(true);
				expect(handler).toHaveBeenCalledWith(payload);
			}
		});

		it('refuses a type the channel does not carry', () => {
			const channel = new PrologueChannel();
			expect(channel.relay('shake_up.step_changed', {})).toBe(false);
			expect(channel.relay('toString', {})).toBe(false);
			expect(isPrologueEvent('prologue.closing_ready_changed')).toBe(true);
			expect(isPrologueEvent('prologue.done_changed'), 'declaring is gone').toBe(false);
			expect(isPrologueEvent('prologue.nope')).toBe(false);
		});
	});
});

// A source guard, since a component test needs a DOM this project doesn't have: the Prologue's events
// went over `window` once, and a listener put back there would bypass the typed channel (and the
// release on unmount) without anything failing.
describe('the Prologue does not go back to window events', () => {
	const read = (...parts: string[]) => readFileSync(join(__dirname, '..', '..', ...parts), 'utf8');

	it('PrologueView subscribes through the channel', () => {
		const view = read('lib', 'components', 'phases', 'PrologueView.svelte');
		expect(view).toContain('prologue.events');
		expect(view).not.toMatch(/window\.(add|remove)EventListener/);
		expect(view).not.toContain('CustomEvent');
		// released on unmount, and the sheets read and the claim reply go through the tested helpers
		expect(view).toMatch(/for \(const off of unsubscribe\) off\(\)/);
		expect(view).toContain('takeSheetsRead(prologue.rounds, claims.length, s)');
		expect(view).toContain('takeClaimReply(prologue.rounds, d)');
	});

	// A reconnect's loadGameState moves only the round store; the view's claims, hands and slot ANYs
	// are its own, and a phone that slept while others claimed showed its tiles unclaimed until a
	// reload. The page says so after a resync that follows a load, and the view reads again on it.
	it('a reconnect makes the view read its claims again', () => {
		const page = read('routes', 'table', '[id]', '+page.svelte');
		expect(page).toMatch(/if \(wasLoaded && data\.game\.phase === 'prologue'\) prologue\.events\.resync\(\)/);
		const view = read('lib', 'components', 'phases', 'PrologueView.svelte');
		expect(view).toMatch(/ev\.onResync\(\(\) => \{\s*if \(!snapshot\) void reload\(\)/);
	});

	it("the table's socket handler relays the Prologue's events on the channel", () => {
		const handlers = read('routes', 'table', '[id]', 'ws-handlers.ts');
		const prologueCases = handlers.slice(handlers.indexOf('case EventTypes.PrologueTurnAdvanced'));
		expect(prologueCases).toContain('ctx.prologue.events.relay(');
		expect(handlers).not.toMatch(/EventTypes\.Prologue[\s\S]{0,900}window\.dispatchEvent/);
	});
});
