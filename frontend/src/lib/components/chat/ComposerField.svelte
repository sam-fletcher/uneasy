<!--
	ComposerField.svelte — the text field of the message box, and of an edit in place.

	One component so the two can't drift: the box that grows with its text, the grey
	frame the app draws around a peer's words (Says' quotes, Does' name), the @ button
	and the list it opens ("@" to ping, "#" to name an asset). The message box and the
	edit field are this with different callbacks; what they send differs, how they
	look and behave while you type doesn't.

	What the parent keeps: the words (`value`), the names picked from the list
	(`picks`, which become id tokens when the words are sent), who the words are
	spoken as, and what Enter and Escape do (`onkey`, for the keys the list did not
	take). Focus: the textarea is never `disabled`, since disabling a focused element
	blurs it and closes a phone's soft keyboard; and the @ button swallows mousedown,
	so tapping it never moves the focus off the field.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import type { Asset, Player, Scene, ScenePeerView } from '#lib/api/index.js';
	import {
		closeUpAfterPick,
		dismissalFor,
		findMentionTrigger,
		insertPick,
		isSettled,
		mentionLayer,
		mentionOptionID,
		movePicks,
		pickedMention,
		symbolOfTab,
		type ComposeAffix,
		type MentionOption,
		type MentionTab,
		type PickedMention,
	} from '#lib/chat/chatMentions.js';
	import { TEXT_LIMITS } from '#lib/textLimits.js';
	import AtGlyph from '#lib/components/AtGlyph.svelte';
	import MentionMenu from '#lib/components/chat/MentionMenu.svelte';

	interface Props {
		value: string;
		picks: PickedMention[];
		/** The grey the app adds around a peer's words; null as yourself. */
		affix: ComposeAffix | null;
		/** Who the words are spoken as (an asset id), null as yourself: it scopes the pings. */
		speakingAsAssetID: number | null;
		currentPlayerID: number | null;
		players: Player[];
		assets: Asset[];
		scene: Scene | null;
		scenePeers: ScenePeerView[];
		/** Assets named with "#" lately, newest first (lib/chat/chatMentions `recentlyNamed`). */
		recentIDs: number[];
		/** The list's DOM id: two fields can be on screen at once. */
		menuID?: string;
		placeholder?: string;
		label?: string;
		/** Typing: called after the field's own bookkeeping. */
		oninput?: () => void;
		/** Every key the list did not take (Enter, Escape with no list, ↑ …). */
		onkey?: (e: KeyboardEvent) => void;
	}

	let {
		value = $bindable(),
		picks = $bindable(),
		affix,
		speakingAsAssetID,
		currentPlayerID,
		players,
		assets,
		scene,
		scenePeers,
		recentIDs,
		menuID = 'mention-menu',
		placeholder = 'Write a message…',
		label = 'Message',
		oninput,
		onkey,
	}: Props = $props();

	// The box is one line tall and grows with what is typed, up to this many lines,
	// then scrolls inside. CSS can't size a textarea to its content, so fitBox does it.
	const COMPOSE_MAX_LINES = 5;
	let el = $state<HTMLTextAreaElement | null>(null);

	/** Put the focus in the field (the caret at the end of the words when `toEnd`). */
	export function focus(toEnd = false) {
		const t = el;
		if (!t) return;
		t.focus();
		if (toEnd) {
			t.setSelectionRange(t.value.length, t.value.length);
			caret = t.value.length;
			// A message that ends in an @name is not asking for the list: starting an
			// edit there must not open it.
			mentionDismissedAt = findMentionTrigger(t.value, caret)?.start ?? null;
		}
	}

	/** A send starts the next message over: an Escape on the last one's "@" must
	 *  not keep the list shut for this one's. */
	export function resetMentions() {
		mentionDismissedAt = null;
		pickSpace = null;
	}

	// ── The list ──────────────────────────────────────────────────────────────
	// Typing "@" or "#" at the start or after a space opens the list, and what
	// follows the symbol filters it: "@" is who you can ping (as a peer the scene's
	// other peers, as yourself the other players), "#" every asset at the table
	// (lib/chat/chatMentions `mentionLayer`). A pick puts the plain name in the box; each
	// picked name still there on send becomes the server's id token. The list is a
	// layer over the feed, a listbox the field points at (aria-activedescendant), so
	// the field keeps the focus and the phone's keyboard stays up.
	let caret = $state(0);
	let focused = $state(false);
	let mentionActive = $state(0);
	// Escape closes the list for the symbol it was open on. It lasts only while that
	// one is being typed at: a send, the symbol going away or the caret moving to
	// another one forgets it (dismissalFor), so the next opens the list again, even
	// at the same index.
	let mentionDismissedAt = $state<number | null>(null);

	const trigger = $derived(findMentionTrigger(value, caret));
	// "Named lately" is held from when the focused box has a "@" or "#" at the caret
	// until it has none, so a message arriving can't reorder the rows under the marked
	// one, and Enter pick another. A pick doesn't let go: the caret is still at that
	// symbol (up to 50 characters past it, on its line), so a list opened by typing
	// straight on shows the group as it was before.
	const listing = $derived(focused && trigger != null);
	let heldRecent = $state.raw<number[] | null>(null);
	$effect.pre(() => {
		heldRecent = listing ? untrack(() => recentIDs) : null;
	});
	// A picked name still standing is settled: the list stays shut on it, so Enter
	// sends, though a longer name beginning with it would still match.
	const layer = $derived(
		trigger != null && mentionDismissedAt !== trigger.start && !isSettled(value, trigger, picks)
			? mentionLayer({
					trigger,
					speakingAsAssetID,
					currentPlayerID,
					players,
					assets,
					scene,
					scenePeers,
					recentIDs: heldRecent ?? recentIDs,
				})
			: null,
	);
	const mentionOpen = $derived(focused && layer != null);
	$effect(() => {
		const kept = dismissalFor(mentionDismissedAt, trigger);
		if (kept !== mentionDismissedAt) mentionDismissedAt = kept;
	});
	// Back to the first row when the filter or tab changes, or the list itself
	// shrinks or grows (a peer leaving the scene, an asset made or destroyed): the
	// active row must exist. Primitives, so a message arriving doesn't move it.
	const filterKey = $derived(trigger ? `${trigger.symbol}${trigger.query}` : '');
	const optionCount = $derived(layer?.options.length ?? 0);
	$effect(() => {
		void filterKey;
		void optionCount;
		mentionActive = 0;
	});

	function syncCaret() {
		caret = el?.selectionStart ?? value.length;
	}

	// The box before the change now being made, to keep each pick with its name.
	let before: string | null = null;
	// The space the last pick added, until something is typed: punctuation typed
	// right behind it takes it away (closeUpAfterPick). `base` is the box as the pick
	// left it.
	let pickSpace: { base: string; at: number } | null = null;

	function onBeforeInput() {
		before = el?.value ?? null;
	}

	/** Takes away the pick's space if what was just typed closes up to the name. Not
	 *  while the keyboard is still composing the characters: changing the box then
	 *  can make it type them twice. */
	function closeUp(t: HTMLTextAreaElement, names: PickedMention[], composing: boolean): PickedMention[] {
		if (pickSpace == null || composing) return names;
		const { base, at } = pickSpace;
		pickSpace = null;
		const fixed = closeUpAfterPick(base, at, t.value);
		if (!fixed) return names;
		const moved = movePicks(t.value, fixed.text, fixed.caret, names);
		t.value = fixed.text;
		value = fixed.text;
		t.setSelectionRange(fixed.caret, fixed.caret);
		caret = fixed.caret;
		return moved;
	}

	/** Keeps the picks true to the box after a change: each still with its own name,
	 *  and one since edited gone, so it is just text again. */
	function keepPicks(names: PickedMention[], text: string) {
		picks = names.filter((p) => text.includes(p.text));
	}

	function onInput(e: Event) {
		syncCaret();
		const t = el;
		if (!t) return;
		let names = before == null ? picks : movePicks(before, t.value, caret, picks);
		before = null;
		names = closeUp(t, names, (e as InputEvent).isComposing);
		keepPicks(names, t.value);
		oninput?.();
	}

	function onCompositionEnd() {
		if (el && pickSpace) keepPicks(closeUp(el, picks, false), el.value);
	}

	/** Changes the box's words from here (a pick, the @ button, a tab): the picks
	 *  move with them and the caret goes to `at`. */
	function setText(next: string, at: number) {
		const t = el;
		if (!t) return;
		pickSpace = null;
		keepPicks(movePicks(value, next, at, picks), next);
		value = next;
		void tick().then(() => {
			t.setSelectionRange(at, at);
			caret = at;
		});
	}

	function pickMention(option: MentionOption) {
		const t = el;
		const trig = trigger;
		if (!t || !trig || !option || option.disabled) return;
		const pick = { ...pickedMention(option), at: trig.start };
		const next = insertPick(value, trig, caret, pick, TEXT_LIMITS.LONG_TEXT);
		if (!next) return;
		t.focus();
		const others = movePicks(value, next.text, next.caret, picks).filter((p) => p.at !== pick.at);
		setText(next.text, next.caret);
		picks = [...others.filter((p) => next.text.includes(p.text)), pick];
		pickSpace = { base: next.text, at: pick.at + pick.text.length };
	}

	// A tab swaps the symbol being typed at, keeping the letters after it.
	function switchTab(tab: MentionTab) {
		const t = el;
		const trig = trigger;
		if (!t || !trig) return;
		t.focus();
		const symbol = symbolOfTab[tab];
		if (symbol === trig.symbol) return;
		setText(value.slice(0, trig.start) + symbol + value.slice(trig.start + 1), caret);
	}

	// While the list is open it takes the arrows, Enter, Tab and Escape; every other
	// key goes to the parent (Enter sends or saves, Escape cancels an edit). Enter on
	// a greyed-out row, or on a tab with nothing in it, does nothing (and does not
	// send: the list is still open, and the "@…" would go out as typed).
	function onKeydown(e: KeyboardEvent) {
		if (mentionOpen && layer) {
			const n = layer.options.length;
			if (e.key === 'ArrowDown' && n > 0) {
				e.preventDefault();
				mentionActive = (mentionActive + 1) % n;
				return;
			}
			if (e.key === 'ArrowUp' && n > 0) {
				e.preventDefault();
				mentionActive = (mentionActive - 1 + n) % n;
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				mentionDismissedAt = trigger?.start ?? null;
				return;
			}
			if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
				if (n > 0) {
					e.preventDefault();
					pickMention(layer.options[Math.min(mentionActive, n - 1)]);
					return;
				}
				if (e.key === 'Enter') {
					e.preventDefault();
					return;
				}
			}
		}
		onkey?.(e);
	}

	// ── The grey frame around a peer's words ──────────────────────────────────
	// What the app adds is grey, what you type is yours (ruling, page p3). The box
	// is a transparent textarea over a "ghost" with the same font, padding and
	// wrapping, which holds the grey words and, in transparent ink, your own, so a
	// closing quote lands right after your last word however it wraps. The first
	// line starts after the opening mark by the textarea's text-indent, measured
	// from the ghost's own prefix. The ghost follows the textarea's scroll.
	let prefixEl = $state<HTMLElement | null>(null);
	let prefixWidth = $state(0);
	let ghostScroll = $state(0);
	let scrollbarWidth = $state(0);
	$effect(() => {
		void affix?.prefix;
		void speakingAsAssetID;
		prefixWidth = prefixEl ? prefixEl.getBoundingClientRect().width : 0;
	});

	// Size the box to its text: one line at least (min-height in the CSS), growing
	// to COMPOSE_MAX_LINES, then scrolling. Measured fresh each time: the height is
	// set to auto first so a shrinking text shrinks the box too. The border is
	// counted from the difference between offset and client height, which is the
	// border alone.
	function fitBox(t: HTMLTextAreaElement) {
		const style = getComputedStyle(t);
		const borders = t.offsetHeight - t.clientHeight;
		const maxHeight =
			parseFloat(style.lineHeight) * COMPOSE_MAX_LINES +
			parseFloat(style.paddingTop) +
			parseFloat(style.paddingBottom) +
			borders;
		t.style.height = 'auto';
		const wanted = t.scrollHeight + borders;
		t.style.height = `${Math.min(wanted, maxHeight)}px`;
		t.style.overflowY = wanted > maxHeight ? 'auto' : 'hidden';
		// A classic scrollbar narrows the text; the ghost must wrap at the same width.
		scrollbarWidth = Math.max(
			0,
			t.offsetWidth - t.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth),
		);
		ghostScroll = t.scrollTop;
	}

	// Every change to the text refits the box: typing, a send clearing it, a failed
	// send putting it back, and the frame around it changing (the indent moves the
	// first line's wrapping).
	$effect(() => {
		void value;
		void prefixWidth;
		void affix?.prefix;
		if (el) fitBox(el);
	});

	// The @ button: the "@" goes in at the caret (after a space, if the caret
	// follows a word, so it opens the list) and the list opens on its "Ping" tab.
	// The box has the focus back.
	function insertAt() {
		const t = el;
		if (!t) return;
		const start = t.selectionStart ?? value.length;
		const end = t.selectionEnd ?? start;
		const head = value.slice(0, start);
		const lead = head !== '' && !/\s$/.test(head) ? ' ' : '';
		const inserted = `${lead}@`;
		if (value.length - (end - start) + inserted.length > TEXT_LIMITS.LONG_TEXT) return;
		// Focus first: the focus handler reads the caret from the box, whose text isn't
		// updated until the tick below, and would otherwise move it back.
		t.focus();
		mentionDismissedAt = null;
		setText(head + inserted + value.slice(end), start + inserted.length);
	}
</script>

<!-- One line, the height of Send, growing with its text (fitBox). The @ sits inside
     its right edge, so the field is what it is placed in. -->
<div class="compose-field">
	{#if mentionOpen && layer && trigger}
		<MentionMenu
			id={menuID}
			{layer}
			query={trigger.query}
			activeIndex={mentionActive}
			{players}
			onPick={pickMention}
			onTab={switchTab}
		/>
	{/if}
	{#if affix}
		<!-- The grey frame (see "The grey frame around a peer's words" in the script):
		     same font, padding and wrapping as the box, behind it. Hidden from a
		     screen reader, which reads the box. The markup is on one line because the
		     ghost keeps its white space, as the box does. -->
		<div class="ghost" aria-hidden="true" style:--ghost-scrollbar={`${scrollbarWidth}px`}>
			<div class="ghost-inner" style:transform={`translateY(${-ghostScroll}px)`}>
				<span class="ghost-affix ghost-prefix" bind:this={prefixEl}>{affix.prefix}</span>{#if value === ''}<span
						class="ghost-affix"
					>
						{affix.empty}{affix.suffix}
					</span>{:else}<span class="ghost-words">{value}</span><span class="ghost-affix">{affix.suffix}</span>{/if}
			</div>
		</div>
	{/if}
	<textarea
		{placeholder}
		aria-label={label}
		aria-controls={mentionOpen ? menuID : undefined}
		aria-autocomplete="list"
		aria-activedescendant={mentionOpen && optionCount > 0 ? mentionOptionID(menuID, mentionActive) : undefined}
		bind:value
		bind:this={el}
		onbeforeinput={onBeforeInput}
		oninput={onInput}
		oncompositionend={onCompositionEnd}
		onkeydown={onKeydown}
		onkeyup={syncCaret}
		onclick={syncCaret}
		onselect={syncCaret}
		onfocus={() => {
			focused = true;
			syncCaret();
		}}
		onblur={() => {
			focused = false;
		}}
		onscroll={() => {
			ghostScroll = el?.scrollTop ?? 0;
		}}
		style:text-indent={affix && prefixWidth > 0 ? `${prefixWidth}px` : undefined}
		class={{ framed: affix != null }}
		rows={1}
		maxlength={TEXT_LIMITS.LONG_TEXT}></textarea>
	<!-- Tapping @ puts an "@" at the caret and opens the list. It swallows
	     mousedown, so the box keeps its focus and the keyboard stays up. -->
	<button
		type="button"
		class="at-btn"
		aria-label="Ping someone or name an asset"
		onmousedown={(e) => e.preventDefault()}
		onclick={insertAt}
	>
		<AtGlyph size={20} />
	</button>
</div>

<style>
	/* The field is the box's positioning context: the @ sits in its bottom right,
	   and the list opens over its top edge. It holds the box's own fill, so the
	   grey frame behind a peer's words (see .ghost) shows through the textarea. */
	.compose-field {
		position: relative;
		flex: 1;
		min-width: 0;
		background: var(--color-surface);
		border-radius: var(--radius-control);
	}

	/* One line, the height of Send (44px, the touch minimum). A line is 1.5 × 16px,
	   so the padding is one step either side; min-height holds the single line at
	   44px. Growing past one line is fitBox's job, in the script. The right padding
	   keeps the text clear of the @ button. */
	textarea {
		display: block;
		width: 100%;
		min-height: var(--size-tap);
		box-sizing: border-box;
		padding: var(--space-2) calc(var(--size-tap) + var(--space-2)) var(--space-2) var(--space-3);
		border-radius: var(--radius-control);
		border: 1px solid var(--color-border-control);
		background: var(--color-surface);
		color: var(--color-text);
		font-family: inherit;
		/* 16px, like every input: iPhone Safari zooms the page for anything less. */
		font-size: var(--text-body);
		line-height: 1.5;
		resize: none;
		overflow-y: hidden;
	}
	textarea::placeholder {
		color: var(--color-text-faint);
	}
	/* Over the grey frame: no fill of its own, and above it. The placeholder stays in
	   the markup (it names the box) but is not drawn: the frame says "“…”" or "Name …"
	   in its place. */
	textarea.framed {
		position: relative;
		z-index: 1;
		background: transparent;
	}
	textarea.framed::placeholder {
		color: transparent;
	}

	/* The grey frame (Says' quotes, Does' name): a layer behind the box with the
	   box's own font, padding, border and wrapping, so what the app adds sits where
	   your words will. Its copy of your words is transparent: the textarea draws
	   those, and this only makes room for the closing mark right after them. It is
	   cut off at the box and follows its scroll (ghostScroll). */
	.ghost {
		position: absolute;
		inset: 0;
		box-sizing: border-box;
		border: 1px solid transparent;
		border-radius: var(--radius-control);
		overflow: hidden;
		pointer-events: none;
		padding: var(--space-2) calc(var(--size-tap) + var(--space-2) + var(--ghost-scrollbar, 0px)) var(--space-2)
			var(--space-3);
		font-family: inherit;
		font-size: var(--text-body);
		line-height: 1.5;
		white-space: pre-wrap;
		overflow-wrap: break-word;
		word-break: normal;
	}
	.ghost-affix {
		color: var(--color-text-faint);
	}
	/* The opening mark never wraps (the textarea's indent is its width); its trailing
	   space, in Does, is kept. */
	.ghost-prefix {
		white-space: pre;
	}
	.ghost-words {
		color: transparent;
	}
	textarea:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	/* @ inside the box at its right edge: a 44px tap area, its glyph in secondary
	   text. Its own focus ring sits inside the box, the textarea's is outside it. */
	.at-btn {
		position: absolute;
		/* Above the box, which sits over the grey frame while a peer speaks. */
		z-index: 2;
		right: 0;
		bottom: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		width: var(--size-tap);
		height: var(--size-tap);
		padding: 0;
		border: none;
		border-radius: var(--radius-control);
		background: none;
		color: var(--color-text-secondary);
		cursor: pointer;
	}
	.at-btn:hover {
		color: var(--color-text);
	}
	.at-btn:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: -2px;
	}
</style>
