<!--
	PostSheet.svelte — the sheet of the message you pressed, and what its buttons do: Edit, Copy text,
	Unread from here and Delete. chat/MessageSheet draws it. `open` shows it for a message.
-->
<script lang="ts">
	import type { Asset, ChatPost, Player } from '#lib/api/index.js';
	import type { ChatEdit } from '#lib/chat/chatEditState.svelte.js';
	import { deleteOwnPost, type ChatFeedContext } from '#lib/chat/chatFeed.js';
	import { fmtTime, shownText as shownTextOf, speakerName as speakerNameOf } from '#lib/chat/chatText.js';
	import MessageSheet from '#lib/components/chat/MessageSheet.svelte';

	interface Props {
		feed: ChatFeedContext;
		/** The list: a message leaving it, or being deleted, shuts its sheet. */
		posts: ChatPost[];
		currentPlayerID: number | null;
		players: Player[];
		assets: Asset[];
		edit: ChatEdit;
		/** A message this sheet deleted. */
		onDeleted: (post: ChatPost) => void;
		/** "Unread from here": the panel holds its read reports, so it moves the marker. */
		onUnread: (postID: number) => void;
		onError: (message: string) => void;
	}

	const { feed, posts, currentPlayerID, players, assets, edit, onDeleted, onUnread, onError }: Props = $props();

	// A long-press on a phone, the "⋯" for a mouse and a keyboard: the same sheet.
	// It holds the post's ID, not a copy, so a message edited while it is open (by
	// its author, in another tab) shows its new words here at once, and the row
	// moving on takes Delete away; it closes if the post leaves the window or is
	// deleted.
	let sheetPostID = $state<number | null>(null);
	const sheetPost = $derived(sheetPostID == null ? null : (posts.find((p) => p.id === sheetPostID) ?? null));
	const sheetRights = $derived(sheetPost ? edit.rightsOf(sheetPost) : null);
	$effect(() => {
		if (sheetPostID != null && (sheetPost == null || sheetPost.deleted_at)) sheetPostID = null;
	});
	let deletingID = $state<number | null>(null);
	let deleteError = $state('');

	export function open(postID: number) {
		if (edit.editing?.postID === postID) return;
		deleteError = '';
		sheetPostID = postID;
	}
	export function close() {
		sheetPostID = null;
	}

	async function deleteMessage() {
		const post = sheetPost;
		if (!post) return;
		deleteError = '';
		deletingID = post.id;
		try {
			// A second tap while the request is out sends nothing (lib/chat/chatFeed).
			if (!(await deleteOwnPost(feed, post.id))) return;
			edit.forgetSaved(post.id);
			onDeleted(post);
			if (sheetPostID === post.id) close();
		} catch (e) {
			if (sheetPostID === post.id) deleteError = e instanceof Error ? e.message : 'Could not delete.';
		}
		deletingID = null;
	}

	const speakerName = (post: ChatPost) => speakerNameOf(post, players, assets);
	const shownText = (post: ChatPost) => shownTextOf(post, players, assets);
	const sheetHeading = $derived(
		sheetPost
			? `${sheetPost.author_id === currentPlayerID ? 'Your message' : speakerName(sheetPost)} · ${fmtTime(sheetPost.created_at)}`
			: '',
	);
	async function copyText() {
		const post = sheetPost;
		close();
		if (!post) return;
		try {
			await navigator.clipboard.writeText(shownText(post));
		} catch {
			onError('Could not copy the text.');
		}
	}

	function unreadFromHere() {
		const post = sheetPost;
		close();
		if (post) onUnread(post.id);
	}
</script>

<MessageSheet
	open={sheetPost != null}
	onClose={close}
	heading={sheetHeading}
	text={sheetPost ? shownText(sheetPost) : ''}
	canEdit={sheetRights?.canEdit ?? false}
	canDelete={sheetRights?.canDelete ?? false}
	why={sheetRights?.why ?? null}
	deleting={deletingID != null && deletingID === sheetPostID}
	error={deleteError}
	onEdit={() => sheetPost && edit.start(sheetPost.id)}
	onCopy={copyText}
	onUnread={unreadFromHere}
	onDelete={deleteMessage}
/>
