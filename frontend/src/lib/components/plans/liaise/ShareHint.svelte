<!-- Liaise/ShareHint.svelte
  The line under a Things We Share option: what the pick does, and for whom. Three of them
  name who gets the pick's benefit (the one who learns a secret, banks the die, receives the
  gift). The server keys all three on the SEAT the pick is made for (`choice.PlayerID`), not on
  who is typing, so a stand-in filling the preparer's seat is not who benefits: the preparer
  learns and banks, and a keep_assets winner receives the gift (applyTakeGift). Both ids come
  from `liaiseSeats`; "you" is said only to the player they name, and in a watcher's copy to
  nobody (design principle 10).
-->
<script lang="ts">
	import PlayerName from '#lib/components/shared/PlayerName.svelte';
	import { useReader } from '#lib/plans/screenPlayerContext.js';
	import type { Player } from '#lib/api/index.js';

	let {
		optionKey,
		base,
		players,
		seatID,
		giftRecipientID,
	}: {
		optionKey: string;
		/** The option's own sentence, without the benefit. */
		base: string;
		players: Player[];
		/** The seat the pick is made for (`seats.activeShareSeat`). */
		seatID: number | null;
		/** Who receives a take_gift (`seats.giftRecipientID`). */
		giftRecipientID: number | null;
	} = $props();

	const readerID = useReader();
</script>

<p class="choices-note muted">
	{base}{#if optionKey === 'take_gift'}{' '}— it transfers to
		<PlayerName {players} id={giftRecipientID} reader />.{:else if optionKey === 'look_at_secret'}{' '}—
		{#if seatID === readerID()}you'll learn{:else}<PlayerName {players} id={seatID} /> will learn{/if} its secrets.{:else if optionKey === 'leverage_partner'};
		{#if seatID === readerID()}you bank{:else}<PlayerName {players} id={seatID} /> banks{/if} a die for a future roll.{/if}
</p>
