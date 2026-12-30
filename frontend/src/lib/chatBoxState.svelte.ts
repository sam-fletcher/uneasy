// chatBoxState.svelte.ts — what is in the message box and who says it: the words and the names picked
// in them, kept on this device, and the speaker. There is one for the panel, made in its setup:
// chat/Composer and chat/SpeakerPicker draw it, and whatever else changes the box's words (a send, an
// unsent message put back, a deleted one) does it here.

import {
	claimScenePeer,
	type Asset,
	type ChatPost,
	type Player,
	type Scene,
	type ScenePeerView,
} from '#lib/api/index.js';
import { pickedSpeaker, speakerFor, speakerMemory, startedWords } from '#lib/chatSpeaker.js';
import {
	applyPickedMentions,
	composeAffix,
	pickList,
	shiftPicks,
	trimmedWords,
	type PickedMention,
	type Voice,
} from '#lib/chatMentions.js';
import type { OutboxMessage } from '#lib/chatOutbox.js';
import type { ChatOutboxState } from '#lib/chatOutboxState.svelte.js';
import { playerName } from '#lib/chatText.js';
import { claimablePeers, controlledPeers } from '#lib/controlledPeers.js';
import { SavedJson, useSavedText } from '#lib/savedText.svelte.js';

export type Persona =
	{ kind: 'self'; label: string } | { kind: 'asset'; assetID: number; ownerID: number; label: string };

/** A message's words as they went: what comes back to the box if it was never posted. */
interface SentWords {
	words: string;
	picks: PickedMention[];
	speakingAsAssetID: number | null;
	voice: Voice | null;
}

interface Sources {
	gameID: () => string | number;
	currentPlayerID: () => number | null;
	players: () => Player[];
	assets: () => Asset[];
	activeScene: () => Scene | null;
	activeScenePeers: () => ScenePeerView[];
	/** The list and your own posts it doesn't have yet. */
	allPosts: () => ChatPost[];
	outbox: () => ChatOutboxState;
	/** A span you folded opens for your own send (lib/chatFoldState). */
	showSent: (requestID: string) => void;
	/** The chat's error line. */
	onError: (message: string) => void;
}

/** Call during component setup: it reads the signed-in account. */
export function useChatBox(sources: Sources) {
	const { allPosts, outbox, showSent, onError } = sources;
	// The panel's props, by their own names.
	const gameID = $derived(sources.gameID());
	const currentPlayerID = $derived(sources.currentPlayerID());
	const players = $derived(sources.players());
	const assets = $derived(sources.assets());
	const activeScene = $derived(sources.activeScene());
	const activeScenePeers = $derived(sources.activeScenePeers());

	// ── Persona picker ────────────────────────────────────────────────────────
	// Per the rules, players speak as characters only during a Scene. The set
	// of personae the current player may speak as right now:
	//   - Outside a scene: none — they simply speak as themselves.
	//   - During a scene: any peer in the scene whose controller_player_id ==
	//     self, plus their own main character when they are the focus player
	//     (the focus player's MC is implicitly present and never recorded as a
	//     scene_peer).
	// Plus a constant "self" option (posts with no character attribution),
	// labelled with the player's own name.

	const selfName = $derived(playerName(players, currentPlayerID) || 'You');

	// Only the focus player's main character is implicitly present in a
	// turn-scene; everyone else's MC appears in activeScenePeers if the focus
	// player added it. A plan-scene has no implicit-MC shortcut — the
	// preparer's main character is an explicit scene_peers row like every
	// other participant's (see PlanSceneStager in the backend), so it already
	// surfaces via myControlledPeers below without this clause.
	const isFocusPlayer = $derived(
		activeScene != null &&
			activeScene.kind === 'turn' &&
			currentPlayerID != null &&
			activeScene.focus_player_id === currentPlayerID,
	);

	const ownMainCharacter = $derived(
		currentPlayerID == null
			? null
			: (assets.find((a) => a.is_main_character && a.owner_id === currentPlayerID && !a.is_destroyed) ?? null),
	);

	const myControlledPeers = $derived(controlledPeers(activeScene, activeScenePeers, assets, currentPlayerID));

	// The peers this player may claim by speaking as them (CLAIM AND SPEAK AS in the list).
	const claimable = $derived(claimablePeers(activeScene, activeScenePeers, assets, currentPlayerID));

	// A claim this tab just won, kept until the scene's peer list catches up: the server's
	// answer arrives before the refetched list does, and without this the picker would see a
	// persona the list doesn't hold yet and show another until it did.
	let claimedHere = $state<{ sceneID: number; assetID: number }[]>([]);

	const personae = $derived.by<Persona[]>(() => {
		const list: Persona[] = [];
		// Character personae are available only while a scene is active.
		if (activeScene != null) {
			if (isFocusPlayer && ownMainCharacter) {
				list.push({
					kind: 'asset',
					assetID: ownMainCharacter.id,
					ownerID: ownMainCharacter.owner_id,
					label: ownMainCharacter.name,
				});
			}
			for (const peer of myControlledPeers) {
				// Don't list a character twice. Only the focus player's own MC is
				// pushed above, so a non-focus player whose MC the focus player
				// added to the scene reaches it here and must keep it.
				if (list.some((p) => p.kind === 'asset' && p.assetID === peer.id)) continue;
				list.push({ kind: 'asset', assetID: peer.id, ownerID: peer.owner_id, label: peer.name });
			}
			for (const c of claimedHere) {
				if (c.sceneID !== activeScene.id || list.some((p) => p.kind === 'asset' && p.assetID === c.assetID)) continue;
				const peer = assets.find((a) => a.id === c.assetID);
				if (peer && !peer.is_destroyed) {
					list.push({ kind: 'asset', assetID: peer.id, ownerID: peer.owner_id, label: peer.name });
				}
			}
		}
		list.push({ kind: 'self', label: selfName });
		return list;
	});

	// Both kept on this device (lib/savedText): the words in the box, and who speaks them.
	// lib/chatSpeaker says who that is, from the words, the player's pick and the list.
	const newBody = useSavedText(() => 'game:chat');
	const savedSpeaker = new SavedJson(
		useSavedText(() => 'game:chat:speaker'),
		speakerMemory,
		null,
	);
	const sceneID = $derived(activeScene?.id ?? null);
	const peerIDs = $derived(personae.flatMap((p) => (p.kind === 'asset' ? [p.assetID] : [])));
	const speaker = $derived(speakerFor(savedSpeaker.value, sceneID, newBody.value !== '', peerIDs));
	const selectedPersonaID = $derived(speaker.speaker);

	const selectedPersona = $derived(
		personae.find(
			(p) =>
				(p.kind === 'self' && selectedPersonaID === 'self') || (p.kind === 'asset' && p.assetID === selectedPersonaID),
		) ?? personae[personae.length - 1],
	);

	// Who the box speaks as, as an asset id: null as yourself. A peer's post says or
	// does (owner, 2026-12-05): the toggle shows only while you speak as a peer,
	// starts on Says, and stays as chosen for the rest of the scene.
	const speakingAsAssetID = $derived(
		selectedPersona && selectedPersona.kind === 'asset' ? selectedPersona.assetID : null,
	);
	const voice = $derived(speaker.voice);

	// Who speaks, or how, as the PLAYER changed it (the picker, claim and speak, Says / Does). A send's
	// key is for the message as it was sent, persona and voice included: a player who changes either
	// before sending again means a different message, which a repeated key would answer with the first
	// (the line staying under the wrong speaker). The app's own choice of speaker (a scene starting or
	// ending) is not a change of the player's and doesn't count.
	function playerChangedPersona() {
		newBody.forgetSendKey();
	}
	function setVoice(next: Voice) {
		if (next === voice) return;
		playerChangedPersona();
		savedSpeaker.value = pickedSpeaker(sceneID, { speaker: selectedPersonaID, voice: next });
	}
	/** A choice in the speaker list. */
	function pick(picked: number | 'self') {
		if (selectedPersonaID !== picked) playerChangedPersona();
		savedSpeaker.value = pickedSpeaker(sceneID, { speaker: picked, voice });
	}

	/** Every way words get into the box by hand comes through here: as they start, they take the
	 *  speaker shown, and keep it until the box is empty. */
	function setWords(next: string) {
		if (newBody.value === '' && next !== '') {
			savedSpeaker.value = startedWords(savedSpeaker.value, sceneID, speaker);
		}
		newBody.value = next;
	}

	/** For an empty box taking a message's words back: it speaks as the message did. False, and
	 *  nothing changes, if that character can no longer speak. */
	function speakAsSent(message: { speakingAsAssetID: number | null; voice: Voice | null }): boolean {
		const was = message.speakingAsAssetID ?? 'self';
		if (was !== 'self' && !peerIDs.includes(was)) return false;
		savedSpeaker.value = startedWords(savedSpeaker.value, sceneID, { speaker: was, voice: message.voice ?? voice });
		return true;
	}

	// Picking a peer from CLAIM AND SPEAK AS claims them at once, and the box then speaks as
	// them. Nothing about the box changes until the server says yes: if another player got
	// there first, the refusal shows as the chat's plain error line and the box stays as it
	// was. There is no unclaim; a mis-pick only changes who speaks for that peer in this scene.
	let claimingID = $state<number | null>(null);
	/** `done` runs when the server has answered, either way. */
	async function claimAndSpeak(peer: Asset, done: () => void) {
		if (claimingID != null || activeScene == null) return;
		const claimedIn = activeScene.id;
		claimingID = peer.id;
		onError('');
		try {
			await claimScenePeer(gameID, claimedIn, peer.id);
			claimedHere = [...claimedHere, { sceneID: claimedIn, assetID: peer.id }];
			savedSpeaker.value = pickedSpeaker(claimedIn, { speaker: peer.id, voice });
			playerChangedPersona();
		} catch (e) {
			onError(e instanceof Error ? e.message : 'Could not claim them.');
		} finally {
			claimingID = null;
			done();
		}
	}

	// Saved on this device beside the words (`newBody`, above): the names picked in them, without
	// which a restored "@name" would ping nobody.
	const savedPicks = new SavedJson(
		useSavedText(() => 'game:chat:picks'),
		pickList,
		[],
	);
	// The names picked from the list that are still in the box.
	const picks = $derived(savedPicks.value);
	const setPicks = (next: PickedMention[]) => (savedPicks.value = next);
	/** The box's words as they would be sent, each picked name as its token. */
	const wireWords = () => {
		const typed = trimmedWords(newBody.value, picks);
		return applyPickedMentions(typed.words, typed.picks);
	};

	// What the app adds around the words, in grey (null as yourself).
	const affix = $derived(
		composeAffix(
			speakingAsAssetID != null ? voice : null,
			selectedPersona?.kind === 'asset' ? selectedPersona.label : null,
			newBody.value,
		),
	);

	// The tap puts the message in the queue, which draws it, stores it and sends it (lib/chatOutbox);
	// then the box is empty and ready for the next. In that order: the queue has the words before the
	// box lets them go. False if nothing was taken.
	function send(): boolean {
		const { words: body, picks: sentPicks } = trimmedWords(newBody.value, picks);
		if (!body) return false;
		onError('');
		// What is sent is what is in the box, with each name picked from the list
		// that is still there, word for word, turned into its id token. A name the
		// player has edited since stays plain text and pings nobody.
		let wire: string;
		try {
			// An engine without regex lookbehind throws here: the text stays.
			wire = applyPickedMentions(body, sentPicks);
		} catch (e) {
			onError(e instanceof Error ? e.message : 'Could not send.');
			return false;
		}
		// The box's own send key, so words that came back from an earlier try keep their id. Not that
		// of a message since deleted, which would answer with the empty line: these go as a new one.
		let id = newBody.sendKey();
		if (allPosts().some((p) => p.request_id === id && p.deleted_at)) {
			newBody.forgetSendKey();
			id = newBody.sendKey();
		}
		const taken = outbox().send({
			id,
			maybeSaved: newBody.sendMaybeSaved,
			words: body,
			wire,
			picks: sentPicks,
			speakingAsAssetID,
			// The client always sends a voice with a peer post; the server accepts a
			// peer post without one only so the deploy can't break peer speech.
			voice: speakingAsAssetID != null ? voice : null,
		});
		if (!taken) return false;
		// Words put back may have a post already: the queue is told now, not at the list's next change.
		outbox().seen(allPosts());
		showSent(id);
		newBody.value = '';
		setPicks([]);
		newBody.forgetSendKey();
		return true;
	}

	// A repeated try can be answered with a message since deleted (from another tab, say): nothing
	// was posted, so the words go back, to be sent as a new message.
	function wordsBack(sent: SentWords) {
		let error = 'That message was deleted.';
		if (newBody.value) {
			onError(`${error} Unsent message: ${sent.words}`);
			return;
		}
		error += ' Send again to post these words.';
		onError(error);
		if (speakAsSent(sent)) newBody.value = sent.words;
		else setWords(sent.words);
		setPicks(sent.picks);
	}

	/** An unsent message back into the box. With words already there, the two are one new message, the
	 *  unsent first. Into an empty box it is the same message again: its speaker, its voice and, if
	 *  that speaker can still speak, its id, so an unchanged resend can't post twice. */
	function putBack(message: OutboxMessage) {
		if (newBody.value.trim()) {
			newBody.value = `${message.words}\n${newBody.value}`;
			setPicks([...message.picks, ...shiftPicks(picks, message.words.length + 1)]);
		} else if (speakAsSent(message)) {
			newBody.restoreSent(message.words, message.id, message.maybeSaved);
			setPicks(message.picks);
		} else {
			setWords(message.words);
			setPicks(message.picks);
		}
	}

	/** A post of yours was deleted. A Send whose answer was lost left its key on the words in the box.
	 *  If it made this message, that key would now answer with the empty line. Any other words keep
	 *  theirs: without it, a send that landed would post twice. */
	function forgetKeyIfMade(body: string) {
		if (wireWords() === body) newBody.forgetSendKey();
	}

	return {
		/** The words in the box. */
		get words() {
			return newBody.value;
		},
		get picks() {
			return picks;
		},
		setPicks,
		setWords,
		/** Everyone this player may speak as now; yourself is last. */
		get personae() {
			return personae;
		},
		get claimable() {
			return claimable;
		},
		get claimingID() {
			return claimingID;
		},
		get selfName() {
			return selfName;
		},
		get selectedPersona() {
			return selectedPersona;
		},
		get selectedPersonaID() {
			return selectedPersonaID;
		},
		get speakingAsAssetID() {
			return speakingAsAssetID;
		},
		get voice() {
			return voice;
		},
		get affix() {
			return affix;
		},
		setVoice,
		pick,
		claimAndSpeak,
		send,
		wordsBack,
		putBack,
		forgetKeyIfMade,
	};
}

export type ChatBox = ReturnType<typeof useChatBox>;
