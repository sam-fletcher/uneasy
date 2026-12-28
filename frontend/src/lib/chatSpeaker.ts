// Who the chat box speaks as (DECISIONS, "Who the chat box speaks as").
//
// The app never writes a speaker down as the player's. It works out who to show from what the
// player did, so a scene, its peers or the assets arriving late only change what is shown, and
// can't leave "yourself" behind as if it had been chosen. Two things are kept, for one scene:
//
//   picked  who the player chose, in the list or with Says / Does;
//   words   who the box spoke as when the words in it were started, so that nothing changes who
//           speaks under someone's typing.

import type { Voice } from '#lib/chatMentions.js';

/** A character's asset id, or yourself. */
export type Speaker = number | 'self';

export interface Voiced {
	speaker: Speaker;
	voice: Voice;
}

/** What is kept on the device. It counts only in the scene it was made in. */
export interface SpeakerMemory {
	sceneID: number | null;
	picked: Voiced | null;
	words: Voiced | null;
}

/**
 * Who the box speaks as, and how.
 *
 * An empty box: the player's pick for this scene, else the first character they can speak as (owner,
 * 2026-12-27: so that new players learn that a peer Says and Does), with Says, else yourself.
 * With words in it: whoever they were started as, else yourself. Words from another scene, or from
 * before this one started, are yourself: a line sent in character by mistake passes the turn.
 *
 * `peerIDs` are the characters this player can speak as now, in the list's order. A kept speaker
 * that isn't among them (the scene ended, the peer was destroyed, or nothing has loaded yet) gives
 * way to the first of them, else yourself, and is not forgotten.
 */
export function speakerFor(
	memory: SpeakerMemory | null,
	sceneID: number | null,
	hasWords: boolean,
	peerIDs: number[],
): Voiced {
	const here = memory?.sceneID === sceneID ? memory : null;
	const first: Speaker = peerIDs[0] ?? 'self';
	const kept: Voiced = hasWords
		? (here?.words ?? { speaker: 'self', voice: 'says' })
		: (here?.picked ?? { speaker: first, voice: 'says' });
	if (kept.speaker === 'self' || peerIDs.includes(kept.speaker)) return kept;
	return { speaker: first, voice: kept.voice };
}

/** The player chose who speaks: that stands for the rest of this scene, words in the box included. */
export function pickedSpeaker(sceneID: number | null, chosen: Voiced): SpeakerMemory {
	return { sceneID, picked: chosen, words: chosen };
}

/** Words went into an empty box (typed, or put back): they are this speaker's until it is empty again.
 *  With no scene on the page, what is kept stays filed under the scene it was made in: that one may
 *  only not have loaded yet, and its pick must still be there when it does. */
export function startedWords(memory: SpeakerMemory | null, sceneID: number | null, speaker: Voiced): SpeakerMemory {
	const filed = sceneID ?? memory?.sceneID ?? null;
	return { sceneID: filed, picked: memory?.sceneID === filed ? memory.picked : null, words: speaker };
}

const isID = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);

function voiced(data: unknown): Voiced | null {
	const v = data as Partial<Voiced> | null;
	if (!v || (v.speaker !== 'self' && !isID(v.speaker)) || (v.voice !== 'says' && v.voice !== 'does')) return null;
	return { speaker: v.speaker, voice: v.voice };
}

/** The saved memory, or null for anything this code didn't write (lib/savedText, `SavedJson`). */
export function speakerMemory(data: unknown): SpeakerMemory | null {
	const m = data as Partial<SpeakerMemory> | null;
	if (!m || (m.sceneID !== null && !isID(m.sceneID))) return null;
	return { sceneID: m.sceneID, picked: voiced(m.picked), words: voiced(m.words) };
}
