// chatEditState.svelte.ts — the one message being edited in place: what is typed, the saved copy of
// it, and Save and Cancel. It is kept here so that it outlives the message's row, which a fold
// draws again. chat/MessageEdit draws the field.

import { tick } from 'svelte';
import { editPlayerPost, type Asset, type ChatPost, type Player } from '#lib/api/index.js';
import {
	editBaseOf,
	editChanged,
	editPicks,
	editWire,
	latestOwnID,
	messageRights,
	namesForEdit,
	type EditBase,
} from '#lib/chatEdit.js';
import { replacePost, type ChatFeedContext } from '#lib/chatFeed.js';
import { asVoice, composeAffix, savedEdit, type PickedMention, type Voice } from '#lib/chatMentions.js';
import { assetName } from '#lib/chatText.js';
import { readJson, readSaved, savedKey, useSavedTextOwner, writeSaved } from '#lib/savedText.svelte.js';

interface Sources {
	feed: () => ChatFeedContext;
	/** The list: only a message in it can be edited. */
	posts: () => ChatPost[];
	gameID: () => string | number;
	currentPlayerID: () => number | null;
	chatWindow: () => number;
	players: () => Player[];
	assets: () => Asset[];
	/** An edit has opened: the message's sheet shuts. */
	onStart: () => void;
	/** The field is drawn and focused: the panel brings the whole edit into view. */
	showField: () => void;
}

/** Call during component setup: it declares effects and reads the signed-in account. */
export function useChatEdit({
	feed,
	posts,
	gameID,
	currentPlayerID,
	chatWindow,
	players,
	assets,
	onStart,
	showField,
}: Sources) {
	// ── Editing a message ─────────────────────────────────────────────────────
	// Ruled 2026-12-05 and 2026-12-23 ("Editing a chat message"): your own message
	// until the next row begins, and always your latest one; no persona change;
	// "(edited)" afterwards. It happens ON the message,
	// with Cancel and Save, not in the message box below (Discord's way was rejected).
	// The field is the message box's own (ComposerField), so the list and the grey
	// frame of a peer's Says / Does work in it the same way; a peer's voice may
	// change, who spoke may not, so no persona is shown as a choice.
	//
	// Only a LIVE window is sure to hold your newest message (a history slice can stop
	// short of it), so the latest-message rule is offered there only. The server
	// decides in the end: a 409 (the row has moved) comes back to the field as its
	// words, with what was typed still there.
	const latestID = $derived(feed().mode === 'live' ? latestOwnID(posts(), currentPlayerID()) : null);
	const rightsOf = (post: ChatPost) => messageRights(post, currentPlayerID(), chatWindow(), latestID);

	interface EditState {
		postID: number;
		/** The words as the field shows them: each token as its plain name. */
		body: string;
		picks: PickedMention[];
		/** A peer's post with a voice: the toggle and the grey frame. An old post
		 *  without one has neither, and an edit leaves its voice alone. */
		hasVoice: boolean;
		voice: Voice;
		/** As the edit began: a Save that changes neither the words nor what they
		 *  send is a Cancel (no "(edited)"). See `editChanged`. */
		base: EditBase;
		origVoice: Voice;
		saving: boolean;
		error: string;
	}
	let editing = $state<EditState | null>(null);
	let editField = $state<{ focus(toEnd?: boolean): void } | null>(null);

	const editPeerName = $derived.by(() => {
		if (!editing) return null;
		const post = posts().find((p) => p.id === editing!.postID);
		return post?.speaking_as_asset_id != null ? assetName(assets(), post.speaking_as_asset_id) : null;
	});
	const editAffix = $derived(
		editing && editing.hasVoice ? composeAffix(editing.voice, editPeerName, editing.body) : null,
	);

	function startEdit(postID: number) {
		const post = posts().find((p) => p.id === postID);
		if (!post || !rightsOf(post).canEdit) return;
		// ↑ again, or the sheet's Edit, while this post is already being edited: leave
		// the field as it is (reopening would drop what was typed).
		if (editing?.postID === postID) return;
		const { text, picks: names } = namesForEdit(post.body, players(), assets());
		const v = post.speaking_as_asset_id != null ? asVoice(post.voice) : null;
		// What was typed the last time this message was being edited, if it was left unsaved.
		const saved = readJson(readSaved(editKey(postID), text.trim()), savedEdit);
		editing = {
			postID,
			body: saved?.body ?? text,
			picks: saved?.picks ?? names,
			hasVoice: v != null,
			voice: v ?? 'says',
			base: editBaseOf(post.body, text, names),
			origVoice: v ?? 'says',
			saving: false,
			error: '',
		};
		onStart();
		// Focus the field, then bring the whole edit (field and its buttons) into view: a
		// latest message sits at the foot of the feed, and a phone's keyboard and message
		// box leave little room, so the focus alone can leave Save below the fold.
		void tick().then(() => {
			editField?.focus(true);
			showField();
		});
	}

	const textOwner = useSavedTextOwner();
	const editKey = (postID: number) => savedKey(textOwner(), `game:chatedit:${postID}`);
	$effect(() => {
		if (!editing) return;
		const { postID, body, picks: names, base } = editing;
		// Kept when the edit would change what is sent, not only the words: a name
		// picked from the list is a change the words alone do not show.
		const unsaved = editChanged({ body, picks: names }, base) ? JSON.stringify({ body, picks: names }) : null;
		writeSaved(editKey(postID), unsaved, base.words);
	});

	function cancelEdit() {
		if (editing) writeSaved(editKey(editing.postID), null);
		editing = null;
	}

	async function saveEdit() {
		const ed = editing;
		if (!ed || ed.saving) return;
		const { words: body } = editPicks({ body: ed.body, picks: ed.picks }, ed.base);
		if (!body) return;
		// Nothing changed: leave as a Cancel would. Saving it would stamp "(edited)" on
		// words, or names, that are the same.
		const changed = editChanged({ body: ed.body, picks: ed.picks }, ed.base);
		if (!changed && (!ed.hasVoice || ed.voice === ed.origVoice)) {
			if (editing?.postID === ed.postID) editing = null;
			return;
		}
		// Guarded: a second tap or Enter while the request is out does nothing.
		ed.saving = true;
		ed.error = '';
		const key = editKey(ed.postID);
		try {
			// The names go back to tokens exactly as a send does it.
			// Only the voice changed: the stored body goes back as it is, so no name is rebuilt.
			const wire = changed ? editWire({ body: ed.body, picks: ed.picks }, ed.base) : ed.base.stored;
			const { post } = await editPlayerPost(gameID(), ed.postID, wire, {
				voice: ed.hasVoice ? ed.voice : null,
			});
			// The socket carries it to everyone, this tab included; replacing here too
			// shows it without waiting for it, and is the same post twice.
			replacePost(feed(), post);
			writeSaved(key, null);
			if (editing?.postID === ed.postID) editing = null;
		} catch (e) {
			// A 409 here means the message was deleted, or its row has passed and it is
			// no longer your latest: the server's words, the field kept with what was
			// typed, and Cancel to leave.
			ed.error = e instanceof Error ? e.message : 'Could not save.';
		} finally {
			ed.saving = false;
		}
	}

	function onEditKey(e: KeyboardEvent) {
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			void saveEdit();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			cancelEdit();
		}
	}

	// The post being edited leaving the window (a "Return to now" swap) ends the edit,
	// and so does its deletion (from another tab), which also drops the saved words.
	$effect(() => {
		if (!editing) return;
		const post = posts().find((p) => p.id === editing!.postID);
		if (post?.deleted_at) writeSaved(editKey(post.id), null);
		if (!post || post.deleted_at) editing = null;
	});

	return {
		get editing() {
			return editing;
		},
		/** Your latest message, where it can be told (a live window), else null. */
		get latestID() {
			return latestID;
		},
		/** The grey the app adds around the words of a peer's Says or Does. */
		get affix() {
			return editAffix;
		},
		rightsOf,
		start: startEdit,
		cancel: cancelEdit,
		save: saveEdit,
		onKey: onEditKey,
		/** The field on screen, for the focus as an edit opens: MessageEdit binds it here, and
		 *  the getter is what lets the bind clear it when the field goes. */
		getField: () => editField,
		setField: (field: { focus(toEnd?: boolean): void } | null) => {
			editField = field;
		},
		/** Drops what was kept of a message's unsaved edit. */
		forgetSaved: (postID: number) => writeSaved(editKey(postID), null),
	};
}

export type ChatEdit = ReturnType<typeof useChatEdit>;
