// savedText.svelte.ts
// Typed text that survives a closed sheet, a refresh, a redeploy reload and phone Back.
//
// A text field binds to a `SavedText` instead of a plain `$state('')`. It is kept in
// localStorage, so it is still there when the tab is reopened the next day (this is play by
// post). It never leaves the device: nothing here talks to the server.
//
// The key is `uneasy:text:<game>:<player>:<scope>`, and the SCOPE names the exact step the
// text belongs to, so it can't turn up in another step, plan, round or game. A scope
// starts with one of these, which is also what `pruneSaved` reads to drop it once its step
// is over:
//
//   row:<row>:…      something owed on one row (preparation, scene setup, the record line)
//   plan:<planID>:…  a step of one plan
//   prologue:…       the Prologue
//   shakeup:…        the Shake-Up
//   game:…           not tied to a step (chat, a retinue, the tones); only age drops it
//
// A scope of `null` means "don't save this": the text lives in memory only, as before. That is
// the answer for a watcher's copy of someone else's screen (their fields must never show the
// viewer's own words, and the mirrored text is not the viewer's to keep).
//
// Clearing follows the submit, not the tap: `const sent = field.sending()` before the request,
// `sent()` after it succeeds. A refused request keeps the text. `sending` fixes the key at
// the moment of sending, because the server's echo often moves the table on (a new row, a new
// round) before the request's own reply arrives.

import { getContext, setContext, untrack } from 'svelte';
import type { GamePhase, Plan } from '#lib/api/index.js';

export const SAVED_PREFIX = 'uneasy:text:';
export const SAVED_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/** The seat saved text belongs to: the viewer's player id at one table. */
export interface SavedTextOwner {
	gameID: number;
	playerID: number;
}

export function savedKey(owner: SavedTextOwner | null, scope: string | null): string | null {
	if (owner == null || scope == null) return null;
	return `${SAVED_PREFIX}${owner.gameID}:${owner.playerID}:${scope}`;
}

// ── Storage ─────────────────────────────────────────────────────────────────
// Every access is guarded: a private window or a full quota must cost the player
// nothing but the saving.

function store(): Storage | null {
	try {
		// Through `window`: Node has a `localStorage` global of its own, which warns when read.
		return typeof window === 'undefined' ? null : window.localStorage;
	} catch {
		return null;
	}
}

interface Saved {
	/** The text. */
	v: string;
	/** What the field showed before it was edited, when that wasn't blank. */
	b?: string;
	/** When it was last written, epoch ms. */
	t: number;
}

function parseSaved(raw: string | null): Saved | null {
	if (raw == null) return null;
	try {
		const s = JSON.parse(raw) as Partial<Saved>;
		if (typeof s.v !== 'string' || typeof s.t !== 'number') return null;
		return { v: s.v, t: s.t, b: typeof s.b === 'string' ? s.b : '' };
	} catch {
		return null;
	}
}

/** The entry under `key`, unless there is none, it can't be read or it is too old to offer. */
function entry(key: string): Saved | null {
	try {
		const saved = parseSaved(store()?.getItem(key) ?? null);
		return saved && Date.now() - saved.t <= SAVED_MAX_AGE_MS ? saved : null;
	} catch {
		return null;
	}
}

/**
 * The saved text, or null when there is none to offer. `base` is what the field shows now
 * before any typing: text that was edited from something else (a law amended since) is not
 * offered, because saving it would silently undo the change. It is passed over rather than
 * deleted, since a table still loading shows blank where the law is about to be.
 */
export function readSaved(key: string | null, base = ''): string | null {
	const saved = key == null ? null : entry(key);
	return saved && saved.b === base ? saved.v : null;
}

/** Saves `text`, edited from `base`; null removes what was saved. */
export function writeSaved(key: string | null, text: string | null, base = ''): void {
	if (key == null) return;
	try {
		if (text == null) store()?.removeItem(key);
		else store()?.setItem(key, JSON.stringify({ v: text, b: base || undefined, t: Date.now() } satisfies Saved));
	} catch {
		// Storage refused: the field still holds the text for as long as it is on screen.
	}
}

function allSavedKeys(): string[] {
	try {
		const s = store();
		if (!s) return [];
		const out: string[] = [];
		for (let i = 0; i < s.length; i++) {
			const key = s.key(i);
			if (key?.startsWith(SAVED_PREFIX)) out.push(key);
		}
		return out;
	} catch {
		return [];
	}
}

/** Sign-out: all the saved text on this device, whoever's. */
export function clearAllSaved(): void {
	for (const key of allSavedKeys()) writeSaved(key, null);
}

/** How far a table has got, for dropping the text saved for steps it has left behind. */
export interface TableProgress {
	owner: SavedTextOwner;
	phase: GamePhase;
	currentRow: number;
	plans: Pick<Plan, 'id' | 'status' | 'plan_type'>[];
}

/** Whether the table has moved past the step a scope names. Only ever says so on evidence
 *  (a row left, a plan finished, a phase over), never because something is merely absent:
 *  a half-loaded table must not cost anyone their words. */
function isPast(scope: string, table: TableProgress): boolean {
	const [kind, id] = scope.split(':');
	const { phase, currentRow, plans } = table;
	switch (kind) {
		case 'row':
			return phase === 'shake_up' || phase === 'ended' || currentRow > Number(id);
		case 'plan': {
			const plan = plans.find((p) => p.id === Number(id));
			if (!plan) return false;
			if (plan.status === 'cancelled') return true;
			// A war goes on after its plan resolves: battle costs, and the peace terms
			// offered with them, are still typed on later rows.
			return plan.status === 'resolved' && plan.plan_type !== 'make_war';
		}
		case 'prologue':
			return phase === 'main_event' || phase === 'shake_up' || phase === 'ended';
		case 'shakeup':
			return phase === 'ended';
		default:
			return false;
	}
}

/** Drops all saved text older than the limit and, given a table, what this seat saved for steps
 *  that table has left behind. */
export function pruneSaved(table?: TableProgress): void {
	const mine = table ? savedKey(table.owner, '') : null;
	for (const key of allSavedKeys()) {
		if (!entry(key)) writeSaved(key, null);
		else if (table && mine && key.startsWith(mine) && isPast(key.slice(mine.length), table)) {
			writeSaved(key, null);
		}
	}
}

// ── The bound string ────────────────────────────────────────────────────────

export interface SavedTextOptions {
	/** Offer the saved words whatever the initial text is by then. The default drops them once the
	 *  text they were edited from has changed, because saving them would silently undo that change
	 *  (a law amended meanwhile). A field whose initial text is only a starting point the player
	 *  rewrites (the Shake-Up's marginalia for a claimed title, opened with another's words and the
	 *  title) keeps them: they are the player's, and nothing is undone, since the field is
	 *  rewritten whole. An untouched field still follows the initial text. */
	keepWords?: boolean;
}

export class SavedText {
	readonly #key: () => string | null;
	readonly #initial: () => string;
	readonly #keepWords: boolean;
	/** What this holder last set, and under which key. A null text means "nothing of the
	 *  player's own": the field shows `initial`. `base` is what the text was edited from. */
	#held = $state.raw<{ key: string | null; text: string | null; base: string } | null>(null);

	/**
	 * @param key     Read on every access, so a holder that outlives its step moves to the
	 *                next step's text with it. Null: memory only.
	 * @param initial What the field shows before the player has typed (a current name to
	 *                rename, a law to amend). Text equal to it is not saved.
	 */
	constructor(key: () => string | null, initial: () => string = () => '', opts: SavedTextOptions = {}) {
		this.#key = key;
		this.#initial = initial;
		this.#keepWords = opts.keepWords ?? false;
	}

	get value(): string {
		const key = this.#key();
		const held = this.#held;
		// Words being typed stay in their field if the text changes underneath. What is saved
		// is offered again only against the text it was written from (readSaved).
		if (held && held.key === key) return held.text ?? this.#initial();
		const initial = this.#initial();
		return readSaved(key, this.#keepWords ? '' : initial) ?? initial;
	}

	set value(next: string) {
		const key = this.#key();
		// Untracked: a watcher's copy mirrors the actor's text into a field from an effect, and
		// an effect that reads what it writes never settles.
		const held = untrack(() => this.#held);
		const initial = this.#initial();
		const base = this.#keepWords ? '' : held && held.key === key && held.text != null ? held.base : initial;
		const text = next === initial ? null : next;
		this.#held = { key, text, base };
		writeSaved(key, text, base);
	}

	/** Call as the text is sent; call what it returns once the server has taken it. */
	sending(): () => void {
		const key = this.#key();
		return () => this.#drop(key);
	}

	/** The player threw it away (Cancel). */
	clear(): void {
		this.#drop(this.#key());
	}

	/** Forget what is held in memory, leaving what is saved: for an editor being opened
	 *  afresh, and for a holder that lives on while its key moves to another plan, where
	 *  memory-only text must not come with it. */
	reset(): void {
		this.#held = null;
	}

	#drop(key: string | null): void {
		writeSaved(key, null);
		// Always a new object, so the field redraws: text restored from storage and sent
		// without being retyped was never held, and nothing else would tell it to empty.
		const held = this.#held;
		this.#held = held && held.key !== key ? { ...held } : { key, text: null, base: '' };
	}
}

/** `sending` for a form whose fields go in one request. */
export function sendingAll(...fields: { sending(): () => void }[]): () => void {
	const all = fields.map((f) => f.sending());
	return () => {
		for (const sent of all) sent();
	};
}

// ── Several things in one entry ─────────────────────────────────────────────
// A stored value outlives the code that wrote it, so it is never trusted to be the shape
// this code saves: one that isn't opens as empty. Trusted, a `{}` left by an older build
// would throw on every open of its screen for as long as it lasted.

/** What `shape` makes of the JSON in `raw`; null when there is none, it isn't JSON, or
 *  `shape` turns it down. */
export function readJson<T>(raw: string | null, shape: (data: unknown) => T | null): T | null {
	if (!raw) return null;
	try {
		return shape(JSON.parse(raw));
	} catch {
		return null;
	}
}

export function stringList(data: unknown): string[] | null {
	return Array.isArray(data) && data.every((d) => typeof d === 'string') ? data : null;
}

export function stringRecord(data: unknown): Record<string, string> | null {
	if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
	return Object.values(data).every((d) => typeof d === 'string') ? (data as Record<string, string>) : null;
}

/** A SavedText holding JSON of one shape. Setting it to `empty` saves nothing. */
export class SavedJson<T> {
	readonly #text: SavedText;
	readonly #shape: (data: unknown) => T | null;
	readonly #empty: T;

	constructor(text: SavedText, shape: (data: unknown) => T | null, empty: T) {
		this.#text = text;
		this.#shape = shape;
		this.#empty = empty;
	}

	get value(): T {
		return readJson(this.#text.value, this.#shape) ?? this.#empty;
	}

	set value(next: T) {
		const raw = JSON.stringify(next);
		this.#text.value = raw === JSON.stringify(this.#empty) ? '' : raw;
	}

	sending(): () => void {
		return this.#text.sending();
	}
}

/** A short stand-in for a piece of text in a scope, so a key doesn't carry the text. */
export function scopeHash(text: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
	return (hash >>> 0).toString(36);
}

// ── Whose text ──────────────────────────────────────────────────────────────
// The table page says once who is sitting here; fields only name their step. With no table
// above (a unit test, the style guide) nothing is saved.

/** The context key; exported so a component test can seat a viewer. */
export const SAVED_OWNER_KEY = Symbol('savedTextOwner');

export function provideSavedTextOwner(get: () => SavedTextOwner | null): void {
	setContext(SAVED_OWNER_KEY, get);
}

/** The getter provideSavedTextOwner set; call during component setup. */
export function useSavedTextOwner(): () => SavedTextOwner | null {
	return getContext<(() => SavedTextOwner | null) | undefined>(SAVED_OWNER_KEY) ?? (() => null);
}

/** A field's saved text. Call during component setup. */
export function useSavedText(scope: () => string | null, initial?: () => string, opts?: SavedTextOptions): SavedText {
	const owner = useSavedTextOwner();
	return new SavedText(() => savedKey(owner(), scope()), initial, opts);
}

/** A preparation form's box: this row's, this plan's. Not saved on a watcher's copy, whose
 *  box mirrors the preparer's. `ctx` is a getter so each access reads the live context. */
export function useSavedPrepText(ctx: () => { readOnly: boolean; currentRow: number }, field: string): SavedText {
	return useSavedText(() => (ctx().readOnly ? null : `row:${ctx().currentRow}:prep:${field}`));
}

/** A field on a step of a resolving plan. `at` names the step after `plan:` (the plan's id
 *  first); null, or a watcher's copy, saves nothing. */
export function useSavedPlanText(
	ctx: () => { copy?: boolean },
	at: () => string | null,
	initial?: () => string,
): SavedText {
	return useSavedText(() => {
		const step = at();
		return ctx().copy || step == null ? null : `plan:${step}`;
	}, initial);
}
