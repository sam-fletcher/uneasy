import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	SavedJson,
	SavedText,
	stringList,
	stringRecord,
	SAVED_MAX_AGE_MS,
	clearAllSaved,
	savedKey,
	pruneSaved,
	readSaved,
	writeSaved,
	newRequestID,
	SENDKEY_PREFIX,
	type TableProgress,
} from './savedText.svelte';
import { logout } from './api/accounts';

/** localStorage, as much of it as the module uses. */
class FakeStorage {
	map = new Map<string, string>();
	get length() {
		return this.map.size;
	}
	key(i: number) {
		return [...this.map.keys()][i] ?? null;
	}
	getItem(k: string) {
		return this.map.get(k) ?? null;
	}
	setItem(k: string, v: string) {
		this.map.set(k, v);
	}
	removeItem(k: string) {
		this.map.delete(k);
	}
}

let storage: FakeStorage;
beforeEach(() => {
	storage = new FakeStorage();
	vi.stubGlobal('window', { localStorage: storage });
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

const ME = { gameID: 4, playerID: 9 };
const keyFor = (scope: string) => savedKey(ME, scope)!;

/** Saved text whose step the test can move, as a component's props would. */
function movable(scope: string | null, initial?: () => string) {
	const at = { scope };
	return { at, field: new SavedText(() => savedKey(ME, at.scope), initial) };
}

describe('savedKey', () => {
	it('names the game, the seat and the step', () => {
		expect(savedKey(ME, 'plan:3:counter')).toBe('uneasy:text:4:9:plan:3:counter');
	});

	it('is null without a seat or a step', () => {
		expect(savedKey(null, 'game:chat')).toBeNull();
		expect(savedKey(ME, null)).toBeNull();
	});
});

describe('SavedText', () => {
	it('keeps what was typed for the next field on the same step', () => {
		movable('plan:3:counter').field.value = 'half a rumo';
		expect(movable('plan:3:counter').field.value).toBe('half a rumo');
	});

	it('never shows one step, plan, game or seat the words of another', () => {
		movable('plan:3:counter').field.value = 'mine alone';
		expect(movable('plan:4:counter').field.value).toBe('');
		expect(movable('plan:3:truth').field.value).toBe('');
		expect(new SavedText(() => savedKey({ gameID: 5, playerID: 9 }, 'plan:3:counter')).value).toBe('');
		expect(new SavedText(() => savedKey({ gameID: 4, playerID: 10 }, 'plan:3:counter')).value).toBe('');
	});

	it('follows its step when the holder outlives it', () => {
		const { at, field } = movable('row:2:prep');
		field.value = 'row two';
		at.scope = 'row:3:prep';
		expect(field.value).toBe('');
		field.value = 'row three';
		at.scope = 'row:2:prep';
		expect(field.value).toBe('row two');
	});

	it('saves nothing with no step, and does not carry that text onto one', () => {
		const { at, field } = movable(null);
		field.value = "bob's text, mirrored";
		expect(field.value).toBe("bob's text, mirrored");
		expect(storage.length).toBe(0);
		at.scope = 'row:2:prep';
		expect(field.value).toBe('');
	});

	it('shows the initial text until the player has their own, and saves only that', () => {
		let law = 'No hats indoors.';
		const { field } = movable('plan:3:amend', () => law);
		expect(field.value).toBe('No hats indoors.');
		law = 'No hats at all.';
		expect(field.value).toBe('No hats at all.');
		field.value = '';
		// An emptied field stays empty, rather than springing back to the initial text.
		expect(movable('plan:3:amend', () => law).field.value).toBe('');
		field.value = law;
		expect(storage.length).toBe(0);
	});

	it('is forgotten once sent, at the step it was sent from', () => {
		const { at, field } = movable('row:2:prep');
		field.value = 'sent words';
		const sent = field.sending();
		// The server's echo moves the table on before the reply arrives.
		at.scope = 'row:3:prep';
		field.value = 'already typing the next';
		sent();
		expect(readSaved(keyFor('row:2:prep'))).toBeNull();
		expect(readSaved(keyFor('row:3:prep'))).toBe('already typing the next');
		expect(field.value).toBe('already typing the next');
	});

	// `sendingUnlessEdited`, for a form still open while its request is out. All it needs is read at the
	// send: the step the box is on may have moved by the time the move is taken.
	describe('sent, to be dropped unless edited', () => {
		const sent = () => {
			const { at, field } = movable('plan:3:truth');
			field.value = 'sent words';
			return { at, field, drop: field.sendingUnlessEdited() };
		};

		it('is dropped while it reads as sent', () => {
			const { field, drop } = sent();
			expect(drop()).toBe(true);
			expect(field.value).toBe('');
			expect(storage.length).toBe(0);
		});

		it('is kept once the words have changed', () => {
			const { field, drop } = sent();
			field.value = 'the next words';
			expect(drop()).toBe(false);
			expect(readSaved(keyFor('plan:3:truth'))).toBe('the next words');
		});

		it('drops what was sent once the box is on another step, leaving that one', () => {
			const { at, field, drop } = sent();
			at.scope = 'plan:3:answer';
			field.value = 'an answer';
			expect(drop()).toBe(true);
			expect(readSaved(keyFor('plan:3:truth'))).toBeNull();
			expect(field.value).toBe('an answer');
		});

		it('keeps words typed since though the box now saves nothing, as on a copy', () => {
			const { at, field, drop } = sent();
			field.value = 'the next words';
			at.scope = null;
			expect(drop()).toBe(false);
			expect(readSaved(keyFor('plan:3:truth'))).toBe('the next words');
		});

		it('never reads its step again, so a box gone with its plan still drops what was sent', () => {
			let gone = false;
			const field = new SavedText(() => {
				if (gone) throw new Error('no plan');
				return keyFor('plan:3:make');
			});
			field.value = 'sent words';
			const drop = field.sendingUnlessEdited();
			gone = true;
			expect(drop()).toBe(true);
			expect(storage.length).toBe(0);
		});
	});

	it('empties the field it was sent from', () => {
		const { field } = movable('row:2:prep');
		field.value = 'sent words';
		field.sending()();
		expect(field.value).toBe('');
		expect(storage.length).toBe(0);
	});

	it('keeps a refused text: nothing is dropped until told', () => {
		const { field } = movable('row:2:prep');
		field.value = 'refused words';
		field.sending();
		expect(movable('row:2:prep').field.value).toBe('refused words');
	});

	it('survives storage that refuses', () => {
		storage.setItem = () => {
			throw new Error('QuotaExceededError');
		};
		const { field } = movable('game:chat');
		field.value = 'still on screen';
		expect(field.value).toBe('still on screen');
	});
});

describe('clearAllSaved', () => {
	it('drops all saved text and leaves everything else', () => {
		writeSaved(keyFor('game:chat'), 'a');
		writeSaved(savedKey({ gameID: 8, playerID: 1 }, 'row:1:prep'), 'b');
		storage.setItem('uneasy.chat.hideEdits', 'false');
		clearAllSaved();
		expect([...storage.map.keys()]).toEqual(['uneasy.chat.hideEdits']);
	});
});

describe('sign-out', () => {
	const answer = (status: number) =>
		vi.stubGlobal('fetch', async () => new Response(status === 204 ? null : '{"error":"no"}', { status }));

	it('clears it once the server has signed the account out', async () => {
		writeSaved(keyFor('game:chat'), 'unsent');
		answer(204);
		await logout();
		expect(storage.map.size).toBe(0);
	});

	it('keeps them when signing out fails', async () => {
		writeSaved(keyFor('game:chat'), 'unsent');
		answer(500);
		await expect(logout()).rejects.toThrow();
		expect(readSaved(keyFor('game:chat'))).toBe('unsent');
	});
});

describe('pruneSaved', () => {
	it('drops text older than the limit, and never offers them before that', () => {
		vi.useFakeTimers();
		vi.setSystemTime(0);
		writeSaved(keyFor('game:chat'), 'old');
		vi.setSystemTime(SAVED_MAX_AGE_MS + 1);
		writeSaved(keyFor('game:tone'), 'new');
		expect(readSaved(keyFor('game:chat'))).toBeNull();
		pruneSaved();
		expect([...storage.map.keys()]).toEqual([keyFor('game:tone')]);
	});

	const table: TableProgress = {
		owner: ME,
		phase: 'main_event',
		currentRow: 5,
		plans: [
			{ id: 1, status: 'resolved', plan_type: 'seek_answers' },
			{ id: 2, status: 'resolving', plan_type: 'seek_answers' },
			{ id: 3, status: 'resolved', plan_type: 'make_war' },
			{ id: 4, status: 'cancelled', plan_type: 'make_war' },
		],
	};

	/** Writes each scope, prunes against `t`, and says which are left. */
	function left(scopes: string[], t: TableProgress): string[] {
		for (const s of scopes) writeSaved(keyFor(s), 'words');
		pruneSaved(t);
		return scopes.filter((s) => readSaved(keyFor(s)) != null);
	}

	it('drops the steps the table has left, and only those', () => {
		const scopes = [
			'row:4:prep',
			'row:5:prep',
			'plan:1:truth',
			'plan:2:truth',
			'plan:3:peace',
			'plan:4:peace',
			'plan:99:truth',
			'prologue:r1:claim',
			'shakeup:title',
			'game:chat',
		];
		expect(left(scopes, table)).toEqual([
			'row:5:prep',
			'plan:2:truth',
			'plan:3:peace',
			'plan:99:truth',
			'shakeup:title',
			'game:chat',
		]);
	});

	it('keeps the Prologue text while the Prologue runs', () => {
		const t: TableProgress = { ...table, phase: 'prologue', currentRow: 0, plans: [] };
		expect(left(['prologue:r1:claim'], t)).toEqual(['prologue:r1:claim']);
	});

	it('leaves another seat and another game alone', () => {
		const theirs = savedKey({ gameID: 4, playerID: 10 }, 'row:1:prep')!;
		const elsewhere = savedKey({ gameID: 41, playerID: 9 }, 'row:1:prep')!;
		writeSaved(theirs, 'a');
		writeSaved(elsewhere, 'b');
		pruneSaved(table);
		expect(readSaved(theirs)).toBe('a');
		expect(readSaved(elsewhere)).toBe('b');
	});
});

// A field can open on text that others may change: a law, a note, a name. What was saved
// was written against one wording of it, and saving it over a newer one would undo the change.
describe('text edited from something that has changed since', () => {
	let law: string;
	beforeEach(() => (law = 'No hats indoors.'));
	const open = () => movable('game:law:3:text', () => law).field;

	it('is not offered again', () => {
		open().value = 'No hats indoors, ever.';
		law = 'No hats indoors, save for the crown.';
		expect(open().value).toBe('No hats indoors, save for the crown.');
	});

	it('is offered while the wording is the one it was written from', () => {
		open().value = 'No hats indoors, ever.';
		expect(open().value).toBe('No hats indoors, ever.');
	});

	it('stays in a field being typed in, and is still tied to the old wording', () => {
		const field = open();
		field.value = 'No hats indoors, ev';
		law = 'No hats indoors, save for the crown.';
		expect(field.value).toBe('No hats indoors, ev');
		field.value = 'No hats indoors, ever.';
		expect(open().value).toBe('No hats indoors, save for the crown.');
	});

	it('is dropped by an editor opened afresh', () => {
		const field = open();
		field.value = 'No hats indoors, ever.';
		law = 'No hats indoors, save for the crown.';
		field.reset();
		expect(field.value).toBe('No hats indoors, save for the crown.');
	});

	it('outlives the age-and-step sweep like any other', () => {
		open().value = 'No hats indoors, ever.';
		pruneSaved();
		expect(open().value).toBe('No hats indoors, ever.');
	});
});

describe('text kept whatever it was edited from (keepWords)', () => {
	let base: string;
	beforeEach(() => (base = 'a fourth — The Spymaster'));
	const open = (scope = 'shakeup:titlenote:50:7') =>
		new SavedText(
			() => savedKey(ME, scope),
			() => base,
			{ keepWords: true },
		);

	it('offers the typed words after the starting words changed and the field was opened afresh', () => {
		open().value = 'Ears in every wall — The Spymaster';
		base = 'a fourth, reworded — The Spymaster';
		expect(open().value).toBe('Ears in every wall — The Spymaster');
	});

	it('still follows the starting words while nothing has been typed', () => {
		const field = open();
		expect(field.value).toBe('a fourth — The Spymaster');
		base = 'a fourth, reworded — The Spymaster';
		expect(field.value).toBe('a fourth, reworded — The Spymaster');
	});

	it('keeps the words when the player switches to another field and back', () => {
		const first = new SavedText(
			() => savedKey(ME, 'shakeup:titlenote:50:7'),
			() => base,
			{ keepWords: true },
		);
		const at = { scope: 'shakeup:titlenote:50:7' };
		const field = new SavedText(
			() => savedKey(ME, at.scope),
			() => base,
			{ keepWords: true },
		);
		field.value = 'my words';
		at.scope = 'shakeup:titlenote:50:8';
		expect(field.value).toBe('a fourth — The Spymaster');
		at.scope = 'shakeup:titlenote:50:7';
		base = 'edited in the retinue — The Spymaster';
		expect(field.value).toBe('my words');
		expect(first.value).toBe('my words');
	});

	it("never opens one spend's field with another's words", () => {
		open('shakeup:titlenote:50:7').value = 'the first claim’s words';
		expect(open('shakeup:titlenote:51:7').value).toBe('a fourth — The Spymaster');
	});

	it('the default drops them, as before, once the words they came from changed', () => {
		const plain = () =>
			new SavedText(
				() => savedKey(ME, 'shakeup:titlenote:50:7'),
				() => base,
			);
		plain().value = 'my words';
		base = 'edited in the retinue — The Spymaster';
		expect(plain().value).toBe('edited in the retinue — The Spymaster');
	});
});

describe('SavedJson', () => {
	const list = () => new SavedJson(movable('plan:3:peers').field, stringList, []);

	it('keeps a value of its shape, and saves nothing for the empty one', () => {
		list().value = ['Lady Vane'];
		expect(list().value).toEqual(['Lady Vane']);
		list().value = [];
		expect(readSaved(keyFor('plan:3:peers'))).toBeNull();
	});

	// The shape can change between builds, and browsers hold what the older one wrote.
	it.each(['{}', 'null', '7', '[1]', '"Lady Vane"', 'not json'])('reads a stored %s as empty', (stored) => {
		writeSaved(keyFor('plan:3:peers'), stored);
		expect(list().value).toEqual([]);
	});

	it.each(['null', '[]', '"x"', '{"narration":5}'])('turns %s down as a record of strings', (stored) => {
		expect(stringRecord(JSON.parse(stored))).toBeNull();
	});
});

// ── The send key: a second tap after a lost answer is the same request ───────────────────────────
// The key belongs to one unsent draft. It survives what the page does to the box and what a reload
// does to the page; any edit by the player ends it, the box emptied included.

describe('the send key', () => {
	const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

	it('is a uuid, and the same one for every send of the same unsent draft', () => {
		const { field } = movable('game:addnote:7');
		field.value = 'A scar';
		const first = field.sendKey();
		expect(first).toMatch(UUID);
		expect(field.sendKey()).toBe(first);
	});

	it('survives a reload: a new holder of the same saved draft has the same key', () => {
		const a = movable('game:addnote:7').field;
		a.value = 'A scar';
		const key = a.sendKey();

		const afterReload = movable('game:addnote:7').field;

		expect(afterReload.value).toBe('A scar');
		expect(afterReload.sendKey()).toBe(key);
	});

	it('is dropped by any edit, even back to the same words', () => {
		const { field } = movable('game:addnote:7');
		field.value = 'A scar';
		const key = field.sendKey();

		field.value = 'A scar'; // the player types and deletes one letter
		expect(field.sendKey()).not.toBe(key);
	});

	it('is dropped by emptying the box and typing the same words again', () => {
		const { field } = movable('game:addnote:7');
		field.value = 'ha';
		const key = field.sendKey();

		field.value = '';
		field.value = 'ha';

		expect(field.sendKey()).not.toBe(key);
		// and a reload sees the new one, not the old
		expect(movable('game:addnote:7').field.sendKey()).toBe(field.sendKey());
	});

	it('is dropped once the server took the draft, so the same words sent on purpose land again', () => {
		const { field } = movable('game:chat');
		field.value = 'ha';
		const key = field.sendKey();
		const sent = field.sending();

		sent();
		field.value = 'ha';

		expect(field.sendKey()).not.toBe(key);
	});

	it('is dropped by Cancel', () => {
		const { field } = movable('game:secret:7');
		field.value = 'The king is dead';
		const key = field.sendKey();
		field.clear();
		expect(field.sendKey()).not.toBe(key);
	});

	it('is kept for each draft apart', () => {
		const a = movable('game:addnote:7').field;
		const b = movable('game:addnote:8').field;
		a.value = 'x';
		b.value = 'x';
		expect(a.sendKey()).not.toBe(b.sendKey());
	});

	describe('chat, which empties the box as it sends and puts the words back', () => {
		/** What the box's send (lib/chat/chatBoxState) does up to the answer. */
		function send(field: SavedText) {
			const key = field.sendKey();
			field.value = '';
			return key;
		}

		it('survives emptying the box and putting the words back after a failure', () => {
			const { field } = movable('game:chat');
			field.value = 'ha';
			const key = send(field);

			field.restoreSent('ha', key);

			expect(field.value).toBe('ha');
			expect(field.sendKey()).toBe(key);
		});

		it('survives a reload while the answer is lost and the words are back', () => {
			const { field } = movable('game:chat');
			field.value = 'ha';
			const key = send(field);
			field.restoreSent('ha', key);

			expect(movable('game:chat').field.sendKey()).toBe(key);
		});

		it('gives a message typed while the first is out a key of its own, even if the first then fails', () => {
			const { field } = movable('game:chat');
			field.value = 'first';
			const key = send(field);

			field.value = 'second'; // the player types on, the box is never disabled
			// the first fails; the box is not empty, so its words are not put back (lib/chat/chatBoxState)
			expect(field.sendKey()).not.toBe(key);
		});

		it('puts the words back with the key of that send when the player typed and erased meanwhile', () => {
			const { field } = movable('game:chat');
			field.value = 'first';
			const key = send(field);

			field.value = 'x';
			field.value = ''; // the box is empty again, so the failure puts the first back
			field.restoreSent('first', key);

			expect(field.sendKey()).toBe(key);
		});

		it('keeps with the key that the server may have these words, through a reload', () => {
			const { field } = movable('game:chat');
			field.restoreSent('ha', 'the-id', true);
			expect(field.sendKey()).toBe('the-id');
			expect(field.sendMaybeSaved).toBe(true);

			const reloaded = movable('game:chat').field;
			expect(reloaded.sendKey()).toBe('the-id');
			expect(reloaded.sendMaybeSaved).toBe(true);
		});

		it('drops that with the key, once the words change', () => {
			const { field } = movable('game:chat');
			field.restoreSent('ha', 'the-id', true);
			field.value = 'ha ha';
			expect(field.sendMaybeSaved).toBe(false);
			field.value = 'ha';
			expect(field.sendMaybeSaved).toBe(false);
		});

		it('is gone when the send succeeded', () => {
			const { field } = movable('game:chat');
			field.value = 'first';
			const key = send(field);

			field.forgetSendKey();
			field.value = 'first';

			expect(field.sendKey()).not.toBe(key);
		});
	});

	describe('a key is only for the words it was made for', () => {
		it('is not reused by a different message when a send that was out writes its key back late', () => {
			// Alice sends "the first", leaves the table while it is out and comes back, and types "the
			// second". The first send then fails, and the panel she left puts its key back.
			const oldPanel = movable('game:chat').field;
			oldPanel.value = 'the first';
			const firstKey = oldPanel.sendKey();
			oldPanel.value = '';
			const newPanel = movable('game:chat').field;
			newPanel.value = 'the second';

			oldPanel.restoreSent('the first', firstKey);

			expect(newPanel.sendKey()).not.toBe(firstKey);
		});

		it('is not reused for another draft of the same field in a second tab, and each tab keeps its own', () => {
			const a = movable('game:addnote:7').field;
			const b = movable('game:addnote:7').field;
			a.value = 'a scar';
			b.value = 'a debt'; // the second tab, before the first sends: a different draft in the same field
			const keyB = b.sendKey();

			const keyA = a.sendKey();

			expect(keyA).not.toBe(keyB);
			expect(a.sendKey()).toBe(keyA);
			expect(b.sendKey()).toBe(keyB);
		});

		it('is not reused when the draft was rewritten in another tab after this one was reloaded and sent', () => {
			// Reload, send "note one" and lose the answer; in a second tab the draft becomes a longer note
			// (and the tab is closed); the first tab sends again. It never saw the edit.
			const first = movable('game:addnote:7').field;
			first.value = 'note one';
			const key = first.sendKey();
			const reloaded = movable('game:addnote:7').field;
			expect(reloaded.sendKey()).toBe(key); // restored from storage, held in memory now

			const second = movable('game:addnote:7').field;
			second.value = 'note one, and much more';

			expect(reloaded.value).toBe('note one, and much more');
			expect(reloaded.sendKey()).not.toBe(key);
		});

		it('ignores a stored key that records no words (an older build)', () => {
			writeSaved(keyFor('game:chat'), 'ha');
			storage.map.set(SENDKEY_PREFIX + '4:9:game:chat', JSON.stringify({ id: 'old-id', t: Date.now() }));
			expect(movable('game:chat').field.sendKey()).not.toBe('old-id');
		});
	});

	it('is kept in memory for a draft that is not saved', () => {
		const { field } = movable(null);
		field.value = 'a watcher';
		expect(field.sendKey()).toBe(field.sendKey());
		expect([...storage.map.keys()].filter((k) => k.startsWith(SENDKEY_PREFIX))).toEqual([]);
	});

	it('is cleared with the rest at sign-out, and old ones are pruned', () => {
		const { field } = movable('game:addnote:7');
		field.value = 'x';
		field.sendKey();
		expect([...storage.map.keys()].some((k) => k.startsWith(SENDKEY_PREFIX))).toBe(true);

		vi.useFakeTimers();
		vi.setSystemTime(Date.now() + SAVED_MAX_AGE_MS + 1000);
		pruneSaved();
		expect([...storage.map.keys()].some((k) => k.startsWith(SENDKEY_PREFIX))).toBe(false);

		vi.useRealTimers();
		const again = movable('game:addnote:7').field;
		again.value = 'x';
		again.sendKey();
		clearAllSaved();
		expect(storage.map.size).toBe(0);
	});

	it('makes a v4 uuid without randomUUID (a page over plain http)', () => {
		vi.stubGlobal('crypto', { getRandomValues: (b: Uint8Array) => b.fill(7) });
		expect(newRequestID()).toMatch(UUID);
	});
});
