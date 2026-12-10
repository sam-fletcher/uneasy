<!-- HandStrip.svelte
  The ANY the active player holds during the prologue ranking declare step, as ONE COUNT to spend
  on the live track: "Spend ANY on Power", a −/+ control, what is left, and what would come back.

  ANY ARE EQUAL. A heart's ANY and a no-asset ANY are the same thing here (the owner, 2026-12-10:
  the distinction belongs to a tile slot, which shows what it brings, not to a player who holds or
  spends it). With no card weights, no ANY is unique either, so none is drawn as a piece of its own
  and nobody taps one button per ANY. The control is the app's shared Stepper (plans/shared),
  which owns the 44px targets and does not clamp: the caps are passed in here.

  WHICH ANY THE CLIENT SENDS is not the player's to see, so it is chosen deterministically: a "+"
  places the first unplaced ANY in a fixed order (hearts by id, then no-asset ones by id), a "−"
  takes back the last placed one. The commit route is unchanged; it still receives ids. At
  resolution the server keeps the placed ANY that count and returns the rest (refund.ts and
  game/prologue_refund.go grey the no-asset ones first); the player sees that only as a count,
  "1 would come back".

  Spent on an earlier track, an ANY can't come back: those are listed as "POW 2", the code and
  the count after it (the owner's rule for a count in a label; in a sentence the count goes before
  the code, "2 ANY").

  NO HEADING OF ITS OWN. The play area's step heading ("Spend ANY on Power", drawn by the table
  page) is the one heading on the screen, so this panel is a sentence, the control and a line of
  counts. The sentence is the rule that makes the step safe ("any you don't need come back"),
  directly above the control: the reason a new player hesitates over the first tap is the fear of
  wasting one, and this answers it, once.
-->
<script lang="ts">
	import Stepper from '#lib/components/plans/shared/Stepper.svelte';
	import '#lib/components/shared/trackCode.css';
	import type { CommittedHeart, PlayerCardRow, PrologueSlotAnyRow, PrologueTrack } from '#lib/api/index.js';
	import { rankKey } from '#lib/prologue/refund.js';
	import { keyToPlace, keyToTakeBack, spendOrder } from '#lib/prologue/spendAny.js';
	import { ANY_CODE, codeForTrack, labelForTrack } from '#lib/prologue/choosing.js';

	interface Props {
		myCards: PlayerCardRow[];
		/** The ANY that came with no asset, the viewer's own. */
		mySlotAnys: PrologueSlotAnyRow[];
		committed: CommittedHeart[];
		activeTrack: PrologueTrack;
		/** Keys (refund.ts rankKey) of the placed ANY that are doing work. */
		brightSet: Set<number>;
		resolvedTracks: Set<PrologueTrack>;
		onCommit: (key: number) => void;
		onRetract: (key: number) => void;
	}

	let { myCards, mySlotAnys, committed, activeTrack, brightSet, resolvedTracks, onCommit, onRetract }: Props = $props();

	/** Every ANY the viewer holds, whichever kind, in the fixed order the control spends them in. */
	const myAnys = $derived(spendOrder(myCards, mySlotAnys));

	function committedFor(key: number): CommittedHeart | undefined {
		return committed.find((h) => rankKey(h) === key);
	}

	/** Spent on a track that has already resolved: it can't come back. */
	function lockedOn(key: number): PrologueTrack | null {
		const c = committedFor(key);
		return c && c.track !== activeTrack && resolvedTracks.has(c.track) ? c.track : null;
	}

	const lockedKeys = $derived(myAnys.filter((k) => lockedOn(k) != null));
	const free = $derived(myAnys.filter((k) => lockedOn(k) == null));
	const placedKeys = $derived(free.filter((k) => committedFor(k)?.track === activeTrack));
	const unplacedKeys = $derived(free.filter((k) => committedFor(k)?.track !== activeTrack));
	/** Placed here but not changing the ranking: they come back at resolution. */
	const wouldComeBack = $derived(placedKeys.filter((k) => !brightSet.has(k)).length);

	/** Already spent on earlier tracks, as code + count, in track order. */
	const spentEarlier = $derived.by(() => {
		const out: { track: PrologueTrack; code: string; n: number }[] = [];
		for (const k of myAnys) {
			const t = lockedOn(k);
			if (!t) continue;
			const seen = out.find((s) => s.track === t);
			if (seen) seen.n++;
			else out.push({ track: t, code: codeForTrack(t), n: 1 });
		}
		return out;
	});

	const trackName = $derived(labelForTrack(activeTrack));

	function step(delta: 1 | -1) {
		if (delta === 1) {
			const next = keyToPlace(myAnys, new Set(placedKeys), new Set(lockedKeys));
			if (next !== undefined) onCommit(next);
		} else {
			const last = keyToTakeBack(myAnys, new Set(placedKeys));
			if (last !== undefined) onRetract(last);
		}
	}

	/** Every ANY is already gone into an earlier track. Distinct from holding none at all: the
	 *  empty-state sentence keys off `myAnys.length`, which is still > 0 here. It is a guaranteed
	 *  state by Esteem for anyone who spent early. */
	const allSpent = $derived(myAnys.length > 0 && free.length === 0);
</script>

<div class="hand-strip">
	<p class="hand-hint">
		{#if myAnys.length === 0}
			<!-- The server stops waiting on a player with nothing to spend, so the sentence says that:
			     the reassurance a player needs when a screen has no control on it is that nobody is
			     stuck behind them. -->
			Nothing to spend on this track — it resolves without waiting on you.
		{:else if allSpent}
			Everything you could spend is locked into an earlier track — this one resolves without waiting on you.
		{:else}
			<span class="track-code">{ANY_CODE}</span> you don't end up needing come back to you.
		{/if}
	</p>
	{#if free.length > 0}
		<Stepper
			count={placedKeys.length}
			label={`${ANY_CODE} on ${trackName}`}
			onstep={step}
			decDisabled={placedKeys.length === 0}
			incDisabled={unplacedKeys.length === 0}
		>
			<span class="spend-words"><span class="track-code">{ANY_CODE}</span> on {trackName}</span>
		</Stepper>
		<p class="hand-left">
			{unplacedKeys.length}
			<span class="track-code">{ANY_CODE}</span> left{#if wouldComeBack > 0}
				· {wouldComeBack} would come back{/if}
		</p>
	{/if}
	{#if spentEarlier.length > 0}
		<p class="hand-left">
			Already spent:
			{#each spentEarlier as s, i (s.code)}
				{#if i > 0}<span class="dot-sep" aria-hidden="true">·</span>{/if}
				<span class="track-code">{s.code}</span>
				{s.n}
			{/each}
		</p>
	{/if}
</div>

<style>
	.hand-strip {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.hand-hint {
		margin: 0;
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.5;
	}
	/* The Stepper's row is small secondary text; the words beside the count are the control's
	   label, so they read at body size in the main ink. */
	.spend-words {
		color: var(--color-text);
		font-size: var(--text-body);
	}
	.hand-left {
		margin: 0;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.4;
	}
	.dot-sep {
		margin: 0 var(--space-1);
	}
</style>
