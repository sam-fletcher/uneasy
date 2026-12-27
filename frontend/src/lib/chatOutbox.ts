// chatOutbox.ts — your chat messages, from the tap until the server has them (DECISIONS "Your own
// chat message, from the tap"). Not the server's per-table outbox of ADR-010: this is the page's.
//
// A tap queues a message with a request id of its own (the draft's send key, savedText's sendKey).
// Messages are sent one at a time, in the order written, and one leaves the queue when the server is
// known to have it: by the answer to its own request, or by any post carrying its id (the live
// message, or a list read after a reconnect or a reload).
//
//   waiting  queued, or being tried (for about 20 seconds); drawn quiet, no row
//   stuck    could not get through: goes again with a tap. One from this visit goes with the next
//            Send; one from an earlier visit (a reload, or the page hidden over an hour) only by
//            its own Send again
//   refused  the game said no; it is not tried again
//
// `maybeSaved` says a try went unanswered (or is out), so nobody can tell whether the server has the
// message: the page must not say "Not sent." of it. A failed try is "answered" when our own server
// refused it (a 4xx with its {error}); any 5xx, ours included, can follow a commit whose result was
// lost. A refusal also settles the doubt about earlier tries, unless it is about the login or the
// seat: the server looks the request id up before it reads the board, so had an earlier try been
// saved, this one would have been answered with it.
//
// Each message is one entry in storage, so closing the page loses nothing and two tabs don't write
// over each other. Everything from outside (the request, storage, the page's visibility and
// connection) comes in through `OutboxDeps`, so the races are unit tested (chatOutbox.test.ts).

import { createPlayerPost } from '#lib/api/chat.js';
import { ApiError } from '#lib/api/client.js';
import type { ChatPost } from '#lib/api/types.js';
import { pickList, type PickedMention, type Voice } from '#lib/chatMentions.js';
import {
	readJson,
	readSaved,
	savedKey,
	savedKeysUnder,
	writeSaved,
	type SavedTextOwner,
} from '#lib/savedText.svelte.js';

/** How long one try is waited for. A dead connection otherwise never answers. */
export const SEND_TRY_MS = 8_000;
/** How long the app tries by itself: no try starts later than this after the first. */
export const SEND_GIVE_UP_MS = 20_000;
/** How long after the tap a message still on its way is said to be ("Sending…"). */
export const SEND_SLOW_MS = 3_000;
/** A page hidden longer than this has ended its visit (the hour that "used the table" means). */
export const VISIT_HIDDEN_MS = 60 * 60 * 1000;
/** How long an unsent message is kept from its tap. */
export const UNSENT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const RETRY_GAPS_MS = [1_000, 2_000, 4_000];

/** A message as it was tapped. */
export interface OutboxDraft {
	/** The request id: the Idempotency-Key every try carries. */
	id: string;
	/** As typed, for putting back in the box; `picks` are the names picked in them. */
	words: string;
	/** What is sent: the words with each picked name as its token. */
	wire: string;
	picks: PickedMention[];
	speakingAsAssetID: number | null;
	voice: Voice | null;
	/** Put back in the box from a message the server may have, and sent again unchanged: it may still
	 *  be saved under this id, even if no try gets made this time, as when the phone is offline
	 *  (savedText's sendMaybeSaved). */
	maybeSaved?: boolean;
}

export type OutboxState = 'waiting' | 'stuck' | 'refused';

export interface OutboxMessage extends OutboxDraft {
	/** When it was tapped, epoch ms: the queue's order. */
	at: number;
	state: OutboxState;
	maybeSaved: boolean;
	/** Stuck only: left from an earlier visit. */
	earlier: boolean;
	/** The server's words: on a refused message, and on one stuck by its login or seat until the page
	 *  is reloaded or hidden over an hour. */
	reason: string;
	/** Refused only: putting it back in the box could help. Not when there is no seat to send from. */
	editable: boolean;
}

export interface OutboxStore {
	ids(): string[];
	/** Null when there is none. */
	read(id: string): string | null;
	/** May fail without saying so; the queue reads it back. */
	write(id: string, value: string): void;
	remove(id: string): void;
}

export interface OutboxPage {
	hidden(): boolean;
	online(): boolean;
	/** `stored` is called when another tab writes or removes a message's entry. */
	listen(on: { visibility(): void; online(): void; stored(id: string): void }): () => void;
}

export interface OutboxDeps {
	/** Whose messages these are: only their own posts settle one. */
	playerID: number;
	/** One try. Rejects with `ApiError`; status 0 is no answer. */
	post(draft: OutboxDraft, signal: AbortSignal): Promise<ChatPost>;
	store: OutboxStore;
	page: OutboxPage;
}

interface Entry extends Omit<OutboxDraft, 'maybeSaved'> {
	at: number;
	state: OutboxState;
	/** Some try got no answer of ours, and no refusal since has settled it. */
	unanswered: boolean;
	/** A try is out. */
	out: boolean;
	earlier: boolean;
	reason: string;
	editable: boolean;
	/** What this queue last wrote to its entry; null if it is not in storage. Gone from there, another
	 *  tab removed it; changed, another tab wrote it. */
	written: string | null;
	/** Waiting: since the tap that set it going. */
	waitingSince: number;
	/** When this round of tries began; null before its first. */
	roundStart: number | null;
	tries: number;
}

interface Attempt {
	/** The message as sent. */
	draft: OutboxDraft;
	abort: AbortController;
}

/** `answered` is the message as sent, when the post answers this page's own try for a message still
 *  queued; null when a live message or a list brought it, or it had left the queue before the answer. */
export type SentListener = (post: ChatPost, answered: OutboxDraft | null) => void;

export class ChatOutbox {
	readonly #deps: OutboxDeps;
	#entries: Entry[] = [];
	/** The one try that is out. */
	#sending: Attempt | null = null;
	#retry: ReturnType<typeof setTimeout> | undefined;
	/** The message the pending retry is for. */
	#retryFor: string | null = null;
	#slowTimer: ReturnType<typeof setTimeout> | undefined;
	#hiddenAt: number | null;
	#stopped = false;
	#changed = new Set<() => void>();
	#sent = new Set<SentListener>();
	readonly #unlisten: () => void;

	constructor(deps: OutboxDeps) {
		this.#deps = deps;
		this.#load();
		this.#hiddenAt = deps.page.hidden() ? Date.now() : null;
		this.#unlisten = deps.page.listen({
			visibility: () => this.#visibility(),
			online: () => this.#wake(),
			stored: (id) => this.#storedElsewhere(id),
		});
		this.#slowLater();
	}

	/** The unsent messages, oldest first. */
	get messages(): OutboxMessage[] {
		return this.#entries.map((e) => ({
			...draftOf(e),
			at: e.at,
			state: e.state,
			maybeSaved: e.unanswered || e.out,
			earlier: e.earlier,
			reason: e.reason,
			editable: e.editable,
		}));
	}

	/** Whether a message has been on its way long enough to say so. */
	get slow(): boolean {
		const now = Date.now();
		return this.#entries.some((e) => e.state === 'waiting' && now - e.waitingSince >= SEND_SLOW_MS);
	}

	/** Called after any change to `messages` or `slow`. */
	onChange(fn: () => void): () => void {
		this.#changed.add(fn);
		return () => this.#changed.delete(fn);
	}

	/** Called with the server's post of a message: as it leaves the queue, and with every answer to a
	 *  try, so a listener can be told of one post twice. */
	onSent(fn: SentListener): () => void {
		this.#sent.add(fn);
		return () => this.#sent.delete(fn);
	}

	/** Queues a message, behind whatever from this visit got stuck. It is in storage when this
	 *  returns (unless storage refused), so the box can be emptied: false if the queue has stopped
	 *  and did not take it. */
	send(draft: OutboxDraft): boolean {
		if (this.#stopped) return false;
		this.#noteHidden();
		for (const e of this.#thisVisitStuck()) this.#requeue(e);
		const had = this.#find(draft.id);
		if (had) {
			// The same words under the same id are the same message.
			this.#requeue(had);
		} else {
			const now = Date.now();
			const { maybeSaved = false, ...message } = draft;
			const e: Entry = {
				...message,
				at: now,
				state: 'waiting',
				unanswered: maybeSaved,
				out: false,
				earlier: false,
				reason: '',
				editable: true,
				written: null,
				waitingSince: now,
				roundStart: null,
				tries: 0,
			};
			this.#entries.push(e);
			this.#persist(e);
		}
		this.#pump();
		return true;
	}

	/** "Send again": for one from this visit, all this visit's stuck ones go, in order. One from an
	 *  earlier visit goes alone. */
	sendAgain(id: string): void {
		if (this.#stopped) return;
		this.#noteHidden();
		const e = this.#find(id);
		if (e?.state !== 'stuck') return;
		for (const next of e.earlier ? [e] : this.#thisVisitStuck()) this.#requeue(next);
		this.#pump();
	}

	/** Takes a failed message out of the queue (Delete, Put back, Edit). Null if it is on its way, or
	 *  another tab has already dealt with it. */
	take(id: string): OutboxMessage | null {
		const message = this.messages.find((m) => m.id === id);
		const e = this.#find(id);
		if (!message || !e || e.state === 'waiting') return null;
		const gone = this.#gone(e);
		if (!gone) this.#deps.store.remove(id);
		this.#forget(e);
		this.#pump();
		return gone ? null : message;
	}

	/** Posts the page has been given (live, or in a list): each of this player's settles the message
	 *  that carries its id. */
	seen(posts: readonly ChatPost[]): void {
		if (this.#stopped) return;
		let settled = false;
		for (const post of posts) {
			if (post.author_id !== this.#deps.playerID || !post.request_id) continue;
			const e = this.#find(post.request_id);
			if (e) {
				// Deleted while on its way: left to the answer, which gives the words back.
				if (post.deleted_at && e.state === 'waiting') continue;
				this.#settle(e, post);
				settled = true;
			} else {
				// Stored by another tab, or by an earlier page: the server has it.
				this.#deps.store.remove(post.request_id);
			}
		}
		if (settled) this.#pump();
	}

	/** Sends nothing more and holds nothing: the account has changed. What is in storage stays. */
	stop(): void {
		this.#stopped = true;
		clearTimeout(this.#retry);
		clearTimeout(this.#slowTimer);
		this.#sending?.abort.abort();
		this.#sending = null;
		this.#entries = [];
		this.#unlisten();
		this.#emit();
		this.#changed.clear();
		this.#sent.clear();
	}

	// ── The queue ──────────────────────────────────────────────────────────

	/** Starts the next try, if none is out and no wait for one is running. */
	#pump(): void {
		if (this.#stopped) return;
		this.#noteHidden();
		while (!this.#sending) {
			const head = this.#entries.find((e) => e.state === 'waiting');
			if (!head) break;
			if (this.#gone(head)) {
				this.#forget(head);
				continue;
			}
			if (this.#retryFor === head.id) break;
			this.#clearRetry();
			const now = Date.now();
			head.roundStart ??= now;
			if (now - head.roundStart > SEND_GIVE_UP_MS) {
				this.#stick();
			} else if (!this.#deps.page.online()) {
				// No try while the phone says it is offline, so that one never tried stays surely not
				// sent. Woken by `online`, or when the 20 seconds are up.
				this.#wakeIn(head, head.roundStart + SEND_GIVE_UP_MS - now + 1);
				break;
			} else {
				this.#attempt(head);
			}
		}
		this.#slowLater();
		this.#emit();
	}

	#attempt(e: Entry): void {
		// Stored as maybe saved before the request leaves: a page killed mid-try must not say "Not sent.".
		e.out = true;
		if (!this.#persist(e)) return;
		const attempt: Attempt = { draft: draftOf(e), abort: new AbortController() };
		this.#sending = attempt;
		const limit = setTimeout(() => attempt.abort.abort(), SEND_TRY_MS);
		this.#deps.post(attempt.draft, attempt.abort.signal).then(
			(post) => {
				clearTimeout(limit);
				this.#answered(attempt, post);
			},
			(error: unknown) => {
				clearTimeout(limit);
				this.#failed(attempt, error);
			},
		);
	}

	/** The message a finished try was for; undefined if it has since been settled or removed. */
	#finished(attempt: Attempt): Entry | undefined {
		if (this.#sending === attempt) this.#sending = null;
		const e = this.#find(attempt.draft.id);
		if (e) e.out = false;
		return e;
	}

	#answered(attempt: Attempt, post: ChatPost): void {
		if (this.#stopped) return;
		const e = this.#finished(attempt);
		// Handed on even when the message has gone already (a live message, a list, another tab,
		// Delete): the post is saved, and the page may have no other word of it. Without the message,
		// which is no longer anyone's to give back.
		if (e) this.#settle(e, post, attempt.draft);
		else this.#tell(post, null);
		this.#pump();
	}

	#failed(attempt: Attempt, error: unknown): void {
		if (this.#stopped) return;
		const e = this.#finished(attempt);
		if (e) this.#noteFailure(e, error);
		this.#pump();
	}

	#noteFailure(e: Entry, error: unknown): void {
		const refusal = refusalOf(error);
		// The login and the seat are checked before the request id is read, so a refusal of either
		// says nothing about an earlier try.
		const ofSender = refusal != null && (refusal.status === 401 || refusal.code === 'not_member');
		const settles = refusal != null && !ofSender;
		if (!refusal) e.unanswered = true;
		else if (settles) e.unanswered = false;
		// Stuck while the try was out (the visit ended): only what is now known changes.
		if (e.state !== 'waiting') {
			this.#persist(e, settles);
			return;
		}
		if (!refusal) {
			const now = Date.now();
			const left = (e.roundStart ?? now) + SEND_GIVE_UP_MS - now;
			const gap = RETRY_GAPS_MS[Math.min(e.tries++, RETRY_GAPS_MS.length - 1)];
			if (left <= 0) this.#stick();
			else if (this.#persist(e)) this.#wakeIn(e, Math.min(gap, left));
			return;
		}
		// A 401 stops the queue: the next message would only meet the same answer. With no seat, one
		// that may be saved keeps its Send again; a surely unsent one is refused.
		if (refusal.status === 401 || (ofSender && e.unanswered)) {
			e.reason = refusal.words;
			this.#stick();
			return;
		}
		e.state = 'refused';
		e.reason = refusal.words;
		e.editable = refusal.code !== 'not_member';
		this.#persist(e, settles);
	}

	/** Gives up on everything still waiting: each goes again with a tap. */
	#stick(): void {
		this.#clearRetry();
		for (const e of this.#entries.filter((x) => x.state === 'waiting')) {
			e.state = 'stuck';
			e.roundStart = null;
			this.#persist(e);
		}
	}

	#requeue(e: Entry): void {
		e.state = 'waiting';
		e.earlier = false;
		e.roundStart = null;
		e.tries = 0;
		e.reason = '';
		e.waitingSince = Date.now();
		this.#persist(e);
	}

	#settle(e: Entry, post: ChatPost, answered: OutboxDraft | null = null): void {
		this.#deps.store.remove(e.id);
		this.#forget(e);
		// The server has it, so a try still out no longer holds up the next.
		if (this.#isOut(e)) this.#sending = null;
		this.#tell(post, answered);
	}

	#tell(post: ChatPost, answered: OutboxDraft | null): void {
		for (const fn of this.#sent) fn(post, answered);
	}

	/** Drops a message from memory. A try still out for it holds its place until it ends, so the
	 *  same id is never out twice. */
	#forget(e: Entry): void {
		this.#entries = this.#entries.filter((x) => x !== e);
		if (this.#retryFor === e.id) this.#clearRetry();
	}

	#find(id: string): Entry | undefined {
		return this.#entries.find((e) => e.id === id);
	}

	/** Whether the one try that is out is this message's. */
	#isOut(e: Entry): boolean {
		return this.#sending?.draft.id === e.id;
	}

	#thisVisitStuck(): Entry[] {
		return this.#entries.filter((e) => e.state === 'stuck' && !e.earlier);
	}

	// ── Timers ─────────────────────────────────────────────────────────────

	#wakeIn(e: Entry, ms: number): void {
		this.#clearRetry();
		this.#retryFor = e.id;
		this.#retry = setTimeout(() => this.#wake(), ms);
	}

	#clearRetry(): void {
		clearTimeout(this.#retry);
		this.#retryFor = null;
	}

	#wake(): void {
		this.#clearRetry();
		this.#pump();
	}

	#slowLater(): void {
		clearTimeout(this.#slowTimer);
		if (this.#stopped) return;
		const now = Date.now();
		const due = this.#entries
			.filter((e) => e.state === 'waiting' && e.waitingSince + SEND_SLOW_MS > now)
			.map((e) => e.waitingSince + SEND_SLOW_MS - now);
		if (due.length > 0) {
			this.#slowTimer = setTimeout(
				() => {
					this.#slowLater();
					this.#emit();
				},
				Math.min(...due),
			);
		}
	}

	#emit(): void {
		for (const fn of this.#changed) fn();
	}

	// ── The visit ──────────────────────────────────────────────────────────

	#visibility(): void {
		if (this.#deps.page.hidden()) {
			this.#hiddenAt ??= Date.now();
			return;
		}
		this.#noteHidden();
		this.#hiddenAt = null;
		this.#wake();
	}

	/** Ends the visit if the page has been hidden too long. Asked before every try as well as on the
	 *  way back: on a phone a waiting timer can fire before the page hears it is visible. */
	#noteHidden(): void {
		if (this.#hiddenAt === null || Date.now() - this.#hiddenAt <= VISIT_HIDDEN_MS) return;
		this.#hiddenAt = this.#deps.page.hidden() ? Date.now() : null;
		this.#clearRetry();
		for (const e of [...this.#entries]) {
			if (e.state === 'refused') continue;
			e.state = 'stuck';
			e.earlier = true;
			e.roundStart = null;
			e.reason = '';
			this.#persist(e);
		}
		this.#emit();
	}

	// ── Storage ────────────────────────────────────────────────────────────

	/** Another tab removed it: it was sent, deleted or put back there. */
	#gone(e: Entry): boolean {
		return e.written !== null && this.#deps.store.read(e.id) === null;
	}

	/** Writes the message's entry. False if another tab has removed it: a removed entry is never
	 *  written back, and the message is dropped, unless its try is out. Then it is kept until that
	 *  ends: the other tab may only have heard that it was saved, which this one has yet to show.
	 *  `settles`: the write follows a refusal that answers for every earlier try. */
	#persist(e: Entry, settles = false): boolean {
		if (this.#gone(e)) {
			if (!this.#isOut(e)) this.#forget(e);
			return false;
		}
		// Another tab has written since, and this one may not have heard (a frozen page misses the
		// event): its doubt is not written over.
		const there = this.#deps.store.read(e.id);
		if (!settles && there !== e.written && readJson(there, storedMessage)?.maybeSaved) e.unanswered = true;
		const saved: Stored = {
			...draftOf(e),
			at: e.at,
			state: e.state,
			maybeSaved: e.unanswered || e.out,
			reason: e.reason,
			editable: e.editable,
		};
		this.#deps.store.write(e.id, JSON.stringify(saved));
		e.written = this.#deps.store.read(e.id);
		return true;
	}

	#load(): void {
		for (const id of this.#deps.store.ids()) {
			const written = this.#deps.store.read(id);
			const saved = readJson(written, storedMessage);
			if (!saved || saved.id !== id || Date.now() - saved.at > UNSENT_MAX_AGE_MS) {
				this.#deps.store.remove(id);
				continue;
			}
			const { state, maybeSaved, ...rest } = saved;
			this.#entries.push({
				...rest,
				state: state === 'refused' ? 'refused' : 'stuck',
				// Why a message stuck may no longer hold.
				reason: state === 'refused' ? rest.reason : '',
				// One still on its way when its page went: nobody can tell.
				unanswered: maybeSaved || state === 'waiting',
				out: false,
				earlier: true,
				written,
				waitingSince: 0,
				roundStart: null,
				tries: 0,
			});
		}
		this.#entries.sort((a, b) => a.at - b.at);
	}

	/** Only for messages held here: another tab's new ones are its own to show. */
	#storedElsewhere(id: string): void {
		const e = this.#find(id);
		if (!e || e.written === null) return;
		const raw = this.#deps.store.read(id);
		if (raw === null) {
			if (this.#isOut(e)) return;
			this.#forget(e);
			this.#pump();
			return;
		}
		const theirs = readJson(raw, storedMessage);
		if (!theirs) return;
		e.unanswered ||= theirs.maybeSaved;
		if (theirs.state === 'refused' && e.state !== 'waiting') {
			// Their refusal answers for every earlier try, ours among them.
			e.unanswered = theirs.maybeSaved;
			e.state = 'refused';
			e.reason = theirs.reason;
			e.editable = theirs.editable;
		}
		this.#emit();
	}
}

function draftOf(e: OutboxDraft): OutboxDraft {
	const { id, words, wire, picks, speakingAsAssetID, voice } = e;
	return { id, words, wire, picks, speakingAsAssetID, voice };
}

/** Our own server's no: a 4xx with its {error}. Anything else (no answer, a 5xx, a proxy's page)
 *  is null, and says nothing about whether the message was saved. */
function refusalOf(error: unknown): { status: number; words: string; code: string } | null {
	if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500) return null;
	const body = error.body as { error?: unknown; code?: unknown } | null;
	if (typeof body?.error !== 'string') return null;
	return { status: error.status, words: body.error, code: typeof body.code === 'string' ? body.code : '' };
}

/** A message as it is stored. */
type Stored = OutboxDraft & Pick<OutboxMessage, 'at' | 'state' | 'maybeSaved' | 'reason' | 'editable'>;

/** A stored value outlives the code that wrote it, so its shape is checked. */
function storedMessage(data: unknown): Stored | null {
	const s = data as Partial<Stored> | null;
	const picks = pickList(s?.picks);
	if (!s || !picks) return null;
	const { id, words, wire, speakingAsAssetID, voice, at, state, maybeSaved, reason, editable } = s;
	if (typeof id !== 'string' || typeof words !== 'string' || typeof wire !== 'string') return null;
	if (typeof at !== 'number' || (state !== 'waiting' && state !== 'stuck' && state !== 'refused')) return null;
	return {
		id,
		words,
		wire,
		picks,
		speakingAsAssetID: typeof speakingAsAssetID === 'number' ? speakingAsAssetID : null,
		voice: voice === 'says' || voice === 'does' ? voice : null,
		at,
		state,
		maybeSaved: maybeSaved === true,
		reason: typeof reason === 'string' ? reason : '',
		editable: editable !== false,
	};
}

// ── In the browser ─────────────────────────────────────────────────────────

/** The saved-text scope of one message: under `game:`, so only age and sign-out drop it. */
const UNSENT_SCOPE = 'game:outbox:';

function savedStore(owner: SavedTextOwner): OutboxStore {
	const key = (id: string) => savedKey(owner, UNSENT_SCOPE + id)!;
	const prefix = key('');
	return {
		ids: () => savedKeysUnder(prefix).map((k) => k.slice(prefix.length)),
		read: (id) => readSaved(key(id)),
		write: (id, value) => writeSaved(key(id), value),
		remove: (id) => writeSaved(key(id), null),
	};
}

function browserPage(owner: SavedTextOwner): OutboxPage {
	const prefix = savedKey(owner, UNSENT_SCOPE)!;
	return {
		hidden: () => document.visibilityState === 'hidden',
		online: () => navigator.onLine !== false,
		listen: (on) => {
			const stored = (e: StorageEvent) => {
				if (e.key?.startsWith(prefix)) on.stored(e.key.slice(prefix.length));
			};
			document.addEventListener('visibilitychange', on.visibility);
			window.addEventListener('online', on.online);
			window.addEventListener('storage', stored);
			return () => {
				document.removeEventListener('visibilitychange', on.visibility);
				window.removeEventListener('online', on.online);
				window.removeEventListener('storage', stored);
			};
		},
	};
}

const outboxes = new Map<string, ChatOutbox>();

/** The queue for one seat, made on first use and kept while the page lives, so it goes on sending
 *  when the player leaves the table. */
export function chatOutboxFor(owner: SavedTextOwner): ChatOutbox {
	const seat = `${owner.gameID}:${owner.playerID}`;
	let outbox = outboxes.get(seat);
	if (!outbox) {
		outbox = new ChatOutbox({
			playerID: owner.playerID,
			post: async (draft, signal) => {
				const answer = await createPlayerPost(owner.gameID, draft.wire, {
					speakingAsAssetID: draft.speakingAsAssetID,
					voice: draft.voice,
					key: draft.id,
					playerID: owner.playerID,
					signal,
				});
				// A 200 that isn't ours (a captive portal) is no answer.
				if (!answer?.post) throw new ApiError('No answer from the server.', 0);
				return answer.post;
			},
			store: savedStore(owner),
			page: browserPage(owner),
		});
		outboxes.set(seat, outbox);
	}
	return outbox;
}

/** A post heard live: if it is one of yours, its message has arrived. Only a queue already made. */
export function chatOutboxSeen(gameID: string | number, post: ChatPost): void {
	outboxes.get(`${gameID}:${post.author_id}`)?.seen([post]);
}

/** Whoever is signed in is changing: nothing queued may be sent as somebody else. */
export function stopChatOutboxes(): void {
	for (const outbox of outboxes.values()) outbox.stop();
	outboxes.clear();
}
