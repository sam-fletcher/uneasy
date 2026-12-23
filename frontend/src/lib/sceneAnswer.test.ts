import { describe, expect, it } from 'vitest';
import { createScenePresser } from './sceneAnswer';

describe('createScenePresser', () => {
	it('sends one request however often it is tapped before the reply, even as the echo redraws the button', async () => {
		const sent: boolean[] = [];
		let reply = () => {};
		let pressed = false;
		const press = createScenePresser((_answer, on) => {
			sent.push(on);
			return new Promise<void>((done) => (reply = done));
		});

		const first = press('nothing_to_add', pressed);
		pressed = true; // the server's echo lands before the reply
		expect(await press('nothing_to_add', pressed)).toBe(false);
		reply();
		expect(await first).toBe(true);
		expect(sent).toEqual([true]);

		const undo = press('nothing_to_add', pressed);
		reply();
		await undo;
		expect(sent).toEqual([true, false]);
	});

	it('takes a new press after a refusal', async () => {
		let calls = 0;
		const press = createScenePresser(() => (++calls === 1 ? Promise.reject(new Error('no')) : Promise.resolve()));
		await expect(press('sit_out', false)).rejects.toThrow('no');
		expect(await press('sit_out', false)).toBe(true);
	});
});
