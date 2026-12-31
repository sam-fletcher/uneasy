<!--
  MentionedText.svelte — a chat message's words, with its tokens drawn as the
  CURRENT name (owner, 2026-12-05, "Pings"; 2026-12-27, "Naming an asset in
  chat").

  The server stores `<@p:ID>` (a player), `<@a:ID>` (a peer) and `#<@a:ID>` (an
  asset only named) in the body and never rewrites it, so a renamed asset reads
  right everywhere:
      player   "@name" in the player's colour (PlayerName)
      peer     "@Peer" in italics (AssetName) in its OWNER's full colour
      named    the asset's name alone, italic (AssetName) in the text's own
               colour: no "@", no "#", so it never looks like a ping
      unknown  "@unknown" (a named one "unknown"), faint: an id this client has
               no name for (a player who left, an asset not loaded). Never a
               guess, and never the token.
  Any other `<@…>` text, and every other character, is plain text.

  Nothing here is ever HTML: the body is split into text and token segments, and
  Svelte writes each text segment as text. That is the rule logMarkup.ts states
  for player words (never `{@html}`), so `<@p:1><script>` shows as typed.

  The elements sit on one line of markup with no space between them: the parent
  is `white-space: pre-wrap`, so any whitespace written here would show.
-->
<script lang="ts">
	import '#lib/components/shared/inlineText.css';
	import type { Asset, Player } from '#lib/api/index.js';
	import { parseMentionSegments } from '#lib/chat/chatMentions.js';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import AssetName from '#lib/components/shared/AssetName.svelte';
	import PlayerName from '#lib/components/shared/PlayerName.svelte';

	interface Props {
		body: string;
		players: Player[];
		assets: Asset[];
	}

	const { body, players, assets }: Props = $props();

	const segments = $derived(parseMentionSegments(body));
	const assetByID = (id: number) => assets.find((a) => a.id === id);
</script>

{#each segments as seg, i (i)}{#if seg.kind === 'text'}{seg.text}{:else if seg.kind === 'player'}{const who = $derived(
			players.find((p) => p.id === seg.id),
		)}{#if who}<PlayerName player={who} name={`@${who.display_name}`} />{:else}<span class="mention-unknown">
				@unknown
			</span>{/if}{:else if seg.kind === 'named'}{const asset = $derived(assetByID(seg.id))}{#if asset}<AssetName
				name={asset.name}
				id={asset.id}
			/>{:else}<span class="mention-unknown"> unknown </span>{/if}{:else}{const peer = $derived(
			assetByID(seg.id),
		)}{#if peer}<span class="mention-peer" style:color={playerColorByID(peer.owner_id, players)}>
				<AssetName name={`@${peer.name}`} id={peer.id} />
			</span>{:else}<span class="mention-unknown">@unknown</span>{/if}{/if}{/each}

<style>
	/* An id nobody here can name: faint, upright, and plainly not a person. */
	.mention-unknown {
		color: var(--color-text-faint);
	}
</style>
