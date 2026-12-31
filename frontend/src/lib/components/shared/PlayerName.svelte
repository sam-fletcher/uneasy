<!--
  PlayerName.svelte — a player's name in text. The one component that owns how
  a name looks (the look itself is inlineText.css; the table of exceptions is
  in the style guide under "Inline text").

  In their colour wherever it sits: sentences, finished lines, headings, faint
  notes. No shape inside a sentence: the words around it say who it is. Pass
  `label` only where the name stands alone as a label (a byline, the who-line,
  a chip, the player row): then the player's shape comes first, drawn by the
  same <PlayerShape> as everywhere else.

  Inside a control the control's text colour wins, by inheritance (see
  inlineText.css), so a caller never passes anything to say so. `fixed` is for
  the two exceptions: a player chip, whose name keeps the colour because the
  chip is the player, and a name alone on its own line in a choice card (owner,
  2026-12-31).

  Three ways to say who:
      <PlayerName player={p} />               a Player in hand
      <PlayerName {players} id={someID} />    an id, looked up
      <PlayerName player={null} name="Unknown" />  nobody you can see: grey,
                                              upright, never a shape

  `name` overrides the text (a stand-in's label, "Unknown").

  A fact about whose something is (design principle 10) opts in with `reader`:
  the name then reads "you" to the player it names, in the plain text colour,
  never their own. `possessive` adds the 's (outside the colour), or reads
  "your"; `start` capitalises "You" or "Your" at the start of a sentence. Who
  reads "you" is screenPlayerContext.ts's `useReader`: the screen's own player,
  and nobody in a watcher's copy, where every fact draws the name (owner,
  2026-12-24). With no plan root above, the name is drawn plain too. Records,
  chips, the who-line, chat and the log don't opt in, so they never say "you". Write the sentence so no verb changes with the
  name: "{name} insists {name} take a Mar", not "takes".
-->
<script lang="ts">
	import '#lib/components/shared/inlineText.css';
	import type { Player } from '#lib/api/index.js';
	import { playerColor } from '#lib/players/playerColor.js';
	import PlayerShape from '#lib/components/shared/PlayerShape.svelte';
	import { useReader } from '#lib/plans/screenPlayerContext.js';

	type Who = Pick<Player, 'id' | 'display_name' | 'token_color' | 'seat_order'>;

	interface Props {
		player?: Who | null;
		/** With `id`: the roster to find the player in. */
		players?: Who[];
		id?: number | null;
		/** Text to show instead of the player's display name. */
		name?: string;
		/** The name stands alone as a label: the shape goes first. */
		label?: boolean;
		/** Keeps the player's colour inside a control: a player chip, or a name alone on
		 *  its own line in a choice card. */
		fixed?: boolean;
		/** Shape size, when labelled. */
		size?: number;
		/** This name is a fact: it reads "you" to the player it names. */
		reader?: boolean;
		/** "ravi's", or "your". */
		possessive?: boolean;
		/** Sentence start: "You", "Your". A name is drawn as typed. */
		start?: boolean;
	}

	const {
		player,
		players,
		id,
		name,
		label = false,
		fixed = false,
		size = 12,
		reader = false,
		possessive = false,
		start = false,
	}: Props = $props();

	const readerID = useReader();

	const who = $derived<Who | null>(
		player !== undefined ? player : id != null && players ? (players.find((p) => p.id === id) ?? null) : null,
	);
	const text = $derived(name ?? who?.display_name ?? '?');
	// Only a resolved player has a colour; anyone else falls to the CSS grey.
	const color = $derived(who ? playerColor(who) : undefined);
	const you = $derived(reader && who != null && who.id === readerID());
	const youWord = $derived(possessive ? (start ? 'Your' : 'your') : start ? 'You' : 'you');
</script>

{#if you}{youWord}{:else}<span
		class={['player-name', label && who && 'labelled', fixed && 'fixed', !who && 'unknown']}
		style:--player-name-color={color}
	>
		{#if label && who}<PlayerShape player={who} {size} /><span class="player-name-text">{text}</span>{:else}{text}{/if}
	</span>{possessive ? "'s" : ''}{/if}
