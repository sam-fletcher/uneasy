// festivityDraft.svelte.ts
// What the Host Festivity host (or a Make Demands stand-in driving the host's
// steps) has picked and typed in the Make picker and the pending-Mar card but not
// yet sent: the option, the rumor's words, the new peer's name, the asset or
// duel target chosen. Nothing is sent until the button is pressed, so until then
// the picks live only here.
//
// They are kept OUT of HostChoosing and HostPendingMar on purpose. Both are
// unmounted whenever a duel is pending: a guest's make can be a challenge, which
// takes the controls off the page until the target answers, and an accepted
// challenge becomes a nested Propose Duel that takes the whole festivity panel
// off the page until it ends. A component's own state does not survive that; this
// does, because it is keyed by the plan. (The same shape as lib/rollDraft.svelte.ts,
// and the "state moved into a child an {#if} can unmount" entry in the decisions
// file's recurring bug shapes.)
//
// The typed words are also saved on this device (lib/savedText), so they survive a refresh or a
// closed tab. The picks stay in memory.
//
// One draft of each at a time is enough: a tab shows one table, and a game has
// at most one resolving Host Festivity. A different plan starts fresh, and a
// successful send clears it.
//
// The busy states of the host's Makes and a guest's Roll and Insist are here too, with the line of an answer
// that never came (plans/moveStatus): those cards can be rebuilt while their move is still owed.

import { SavedText, savedKey, type SavedTextOwner } from './savedText.svelte.js';
import { UnansweredMove } from './plans/unansweredMove.svelte.js';
import { MoveStatus } from './plans/moveStatus.svelte.js';

class HostMakeDraft {
	planId = $state(-1);
	/** Whose words these are; null saves nothing. */
	#owner = $state.raw<SavedTextOwner | null>(null);
	#text(field: string): SavedText {
		return new SavedText(() => savedKey(this.#owner, this.planId < 0 ? null : `plan:${this.planId}:hostmake:${field}`));
	}
	#rumor = this.#text('rumor');
	#peerName = this.#text('name');
	#peerMarginalia = this.#text('marginalia');
	#duelPlace = this.#text('duelplace');
	picked = $state<string | null>(null);
	get rumor() {
		return this.#rumor.value;
	}
	set rumor(text: string) {
		this.#rumor.value = text;
	}
	get peerName() {
		return this.#peerName.value;
	}
	set peerName(text: string) {
		this.#peerName.value = text;
	}
	get peerMarginalia() {
		return this.#peerMarginalia.value;
	}
	set peerMarginalia(text: string) {
		this.#peerMarginalia.value = text;
	}
	assetID = $state<number | null>(null);
	duelTargetID = $state<number | null>(null);
	/** The duel's terms, named by a challenger as Propose Duel's preparation does. */
	duelType = $state<'arms' | 'wits'>('arms');
	get duelPlace() {
		return this.#duelPlace.value;
	}
	set duelPlace(text: string) {
		this.#duelPlace.value = text;
	}

	/** The make sent and not answered, if any. Kept here with the draft, since the card can be gone by the
	 *  time the count of makes taken moves (#lib/plans/unansweredMove). */
	readonly unanswered = new UnansweredMove();

	/** The box a make's step is saved beside (lib/plans/unansweredMove): the first it types in. Taking a
	 *  centered peer types nothing. */
	wordsOf(choice: string): SavedText | undefined {
		if (choice === 'spread_rumor') return this.#rumor;
		if (choice === 'introduce_peer') return this.#peerName;
		if (choice === 'challenge_duel') return this.#duelPlace;
		return undefined;
	}

	/** Start (or keep) the draft for this plan. The same plan keeps what was picked. */
	begin(planId: number, owner: SavedTextOwner | null): void {
		this.#owner = owner;
		if (this.planId === planId) return;
		this.planId = planId;
		this.unanswered.reset();
		for (const d of this.#texts()) d.reset();
		this.#clearPicks();
	}

	/** Call as the make is sent; call what it returns once the make is seen to be taken. It drops only what
	 *  still reads as sent, and the picks only if no words changed either: the host may be on the next make
	 *  by then. A pick gone null counts as unchanged, since the card drops one that is no longer on offer. */
	sendingUnlessEdited(): () => void {
		const { planId, picked, assetID, duelTargetID, duelType } = this;
		const texts = this.#texts().map((t) => t.sendingUnlessEdited());
		return () => {
			// Every one of them: `every` on the calls themselves would stop at the first edited field. And
			// even after another plan's draft has begun: the sent words are still saved under this one.
			const dropped = texts.map((drop) => drop());
			if (this.planId !== planId) return;
			const asSent = (now: number | null, then: number | null) => now === then || now == null;
			const picksStand =
				this.picked === picked &&
				this.duelType === duelType &&
				asSent(this.assetID, assetID) &&
				asSent(this.duelTargetID, duelTargetID);
			if (dropped.every(Boolean) && picksStand) {
				this.#clearPicks();
			}
		};
	}

	#texts(): SavedText[] {
		return [this.#rumor, this.#peerName, this.#peerMarginalia, this.#duelPlace];
	}

	#clearPicks(): void {
		this.picked = null;
		this.assetID = null;
		this.duelTargetID = null;
		this.duelType = 'arms';
	}
}

class HostMarDraft {
	planId = $state(-1);
	/** The guest whose insistence the draft answers: the oldest still unanswered. */
	insisterID = $state<number | null>(null);
	picked = $state<string | null>(null);
	#owner = $state.raw<SavedTextOwner | null>(null);
	#rumor = new SavedText(() =>
		savedKey(this.#owner, this.planId < 0 ? null : `plan:${this.planId}:hostmar:${this.insisterID}`),
	);
	get rumor() {
		return this.#rumor.value;
	}
	set rumor(text: string) {
		this.#rumor.value = text;
	}
	marginaliaID = $state<number | null>(null);
	assetID = $state<number | null>(null);

	/** Start (or keep) the draft for this plan and this insistence. Answering the
	 *  next guest's insistence is a fresh question, so it starts clean. */
	begin(planId: number, insisterID: number | null, owner: SavedTextOwner | null): void {
		this.#owner = owner;
		if (this.planId === planId && this.insisterID === insisterID) return;
		this.planId = planId;
		this.insisterID = insisterID;
		this.#rumor.reset();
		this.#clearPicks();
	}

	/** Call as the mar is settled; call what it returns once the server has taken it. Fixed to
	 *  this insistence: the table's echo can put the next guest's up before the reply is in. */
	sending(): () => void {
		const { planId, insisterID } = this;
		const sent = this.#rumor.sending();
		return () => {
			sent();
			if (this.planId === planId && this.insisterID === insisterID) this.#clearPicks();
		};
	}

	#clearPicks(): void {
		this.picked = null;
		this.marginaliaID = null;
		this.assetID = null;
	}
}

export const hostMakeDraft = new HostMakeDraft();
export const hostMarDraft = new HostMarDraft();

export const hostMakeStatus = new MoveStatus();
/** A guest's Roll or Opt out. */
export const turnRollStatus = new MoveStatus();
/** A guest's Insist. */
export const insistStatus = new MoveStatus();
