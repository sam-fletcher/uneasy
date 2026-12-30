<!--
	LogMark.svelte — the family marks for the chat log (adr/LOG_MARKS_PLAN.md).

	One mark per system-post family, replacing the Unicode `FAMILY_GLYPHS` map.
	Of that old set only `§` existed in Spectral, so `⚑ ⚄ ✎ ❧` each resolved to
	whatever system font happened to carry them — a different font per glyph,
	per platform, which is where the metric mismatches the old CSS fudges
	fought actually came from. These ship with the app.

	Line icons in the house style, same as AssetTypeIcon/CrownGlyph: 24×24
	viewBox, stroke=currentColor, stroke-width 2, round caps/joins. Die pips are
	the one exception (filled, unstroked). The mark inherits colour from its
	slot and fills whatever box the caller sizes — see `.log-mark` in
	chat/LogEntry.svelte, which owns the 16px.

	The set is closed and owner-approved; the plan's "Constraints these marks
	encode" section records what each shape is deliberately avoiding (the tear's
	stagger, the die's two pips, the podium-not-scales trade). Don't tidy them
	without reading it. An unknown family renders nothing rather than a bullet:
	every family is supposed to have a mark, so a blank is the louder bug.

	Five members — `chat`, `clock`, `war`, `written` and `place` — are not system-post families and
	are never reached via familyOf() (war's lines are routed to `war` by code, in
	markForCode); they are requested by name. They sit here anyway so that "where
	the house marks are drawn" stays one answer. `written` is the pencil the
	`marginalia` family used to be: it marks a player's own written words that are
	not a note on an asset (a preparer's quoted line on a resolving plan), so the
	note mark can be the folded sheet. `place` is the map pin before a Hailing From tile's
	name on a Prologue claim's row in the chat.
-->
<script lang="ts">
	let { family }: { family: string | null } = $props();
</script>

{#if family}
	<svg
		class="mark"
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		{#if family === 'plan'}
			<!-- flag -->
			<path d="M6 3v18" />
			<path d="M6 4.5h11l-2.5 4L17 12.5H6" />
		{:else if family === 'demand'}
			<!-- manicule: the index runs to the edge of the box, the remaining
			     fingers step down beneath it. In the feed it marks a demand's own lines
			     (`plan.make_demands`, see markForCode) and a Make Demands header. -->
			<path d="M2.5 9h3.2v6.6H2.5z" />
			<path
				d="M5.7 10.3c0-.7.6-1.3 1.3-1.3h1.3c.7 0 1.3.6 1.3 1.3v.5h9.3a1.3 1.3 0 0 1 0 2.6h-6.2a1.1 1.1 0 0 1 0 2.2h-1.6a1.1 1.1 0 0 1 0 2.2H7c-.7 0-1.3-.6-1.3-1.3z"
			/>
		{:else if family === 'marginalia'}
			<!-- folded sheet, two lines written on it: a note on an asset. The
			     tear is this sheet torn, so the two read as one family. -->
			<path d="M5 3h10l4 4v14H5z" />
			<path d="M15 3v4h4" />
			<path d="M8.5 12h7" />
			<path d="M8.5 16h5" />
		{:else if family === 'written'}
			<!-- pencil: words a player wrote that are not a note on an asset, such
			     as a preparer's quoted line. Same drawing the marginalia had. -->
			<path d="M4 20h4l10-10a2.83 2.83 0 0 0-4-4L4 16z" />
			<path d="M13.5 6.5l4 4" />
		{:else if family === 'tear'}
			<!-- torn sheet — the hostile counterpart to the sheet. Staggered on
			     purpose: squared up, its silhouette is the die's. -->
			<path d="M10 2.5H4.5v15H10" />
			<path d="M14 6.5h5.5v15H14" />
			<path d="M10 2.5l-1.4 3 1.4 3-1.4 3 1.4 3-1.4 3" />
			<path d="M14 6.5l-1.4 3 1.4 3-1.4 3 1.4 3-1.4 3" />
		{:else if family === 'seize'}
			<!-- crossed swords — the hostile mark for an asset's taking, destruction or
			     leveraging. The asset family's routine lines wear the asset's own type
			     icon (AssetTypeIcon), not a mark of this set, and so does a take inside a
			     Prologue claim. -->
			<path d="M4 4l11.5 11.5" />
			<path d="M20 4L8.5 15.5" />
			<path d="M5.5 17.5l3-3 1.5 1.5-3 3z" />
			<path d="M18.5 17.5l-3-3-1.5 1.5 3 3z" />
		{:else if family === 'roll'}
			<!-- die: two r-2 pips stay crisp at 16px where three r-1.5 pips
			     soften into the face. The count is legibility, not a value. -->
			<rect x="3.5" y="3.5" width="17" height="17" rx="3.5" />
			<circle cx="9" cy="9" r="2" fill="currentColor" stroke="none" />
			<circle cx="15" cy="15" r="2" fill="currentColor" stroke="none" />
		{:else if family === 'law'}
			<!-- scales: freed for law by moving rankings to the podium -->
			<path d="M12 4v16" />
			<path d="M5 8h14" />
			<path d="M5 8l-3 6h6z" />
			<path d="M19 8l-3 6h6z" />
			<path d="M8 20.5h8" />
		{:else if family === 'scene'}
			<!-- quotation marks -->
			<path d="M4.5 17a4 4 0 0 0 4-4V7h-5v6h4" />
			<path d="M15 17a4 4 0 0 0 4-4V7h-5v6h4" />
		{:else if family === 'ranking'}
			<!-- podium, not scales -->
			<path d="M2.5 20.5h19" />
			<path d="M9 20.5V6h6v14.5" />
			<path d="M3 20.5v-8h6" />
			<path d="M21 20.5v-11h-6" />
		{:else if family === 'shake_up'}
			<!-- burst -->
			<path d="M12 3v18" />
			<path d="M4.2 7.5l15.6 9" />
			<path d="M19.8 7.5l-15.6 9" />
		{:else if family === 'prologue'}
			<!-- sun. Radial like the Shake-Up's burst, which is accepted: they
			     bookend the game and never appear near each other in the feed. -->
			<path d="M2.5 19.5h19" />
			<path d="M6 19.5a6 6 0 0 1 12 0" />
			<path d="M12 3.5v3.5" />
			<path d="M4 7l2.5 2.5" />
			<path d="M20 7l-2.5 2.5" />
		{:else if family === 'rumor'}
			<!-- two offset bubbles — a thing passed between voices, which is
			     what a rumor is. Took this shape from `chat` in the 2026-07-25
			     swap: it is the more detailed of the two, and rumor is the one
			     that can afford detail (log slot only, always 16px), where
			     `chat` has to survive 14px on the profile chip. -->
			<path
				d="M4 3h7.5a2.5 2.5 0 0 1 2.5 2.5v3.5a2.5 2.5 0 0 1-2.5 2.5H8l-3.5 3v-3H4a2.5 2.5 0 0 1-2.5-2.5V5.5A2.5 2.5 0 0 1 4 3z"
			/>
			<path
				d="M15.5 11.5H20a2.5 2.5 0 0 1 2.5 2.5v3a2.5 2.5 0 0 1-2.5 2.5h-.5V22l-3-2.5h-1a2.5 2.5 0 0 1-2.5-2.5v-3a2.5 2.5 0 0 1 2.5-2.5z"
			/>
		{:else if family === 'secret'}
			<!-- eye, echoing the open/struck-eye counters on asset cards -->
			<path d="M2.5 12s3.6-6.5 9.5-6.5S21.5 12 21.5 12s-3.6 6.5-9.5 6.5S2.5 12 2.5 12z" />
			<circle cx="12" cy="12" r="2.6" />
		{:else if family === 'chat'}
			<!-- one large ROUNDED bubble. The only mark here with no
			     system_code behind it: it stood for the mobile chat bar (gone,
			     now that Chat is a tab) and the profile card's unread chip. It
			     lives in this set so the app has exactly one place marks are
			     drawn.
			     It gets the SIMPLEST shape on purpose (swapped with `rumor`
			     2026-07-25): this is the only mark that renders at 14px, and
			     it renders on the app's highest-traffic surface, so it is the
			     one that most needs to survive at size and read instantly.
			     Rounded rather than inheriting rumor's old square bubble — a
			     sharp-cornered box reads harsher than the rest of the UI on a
			     primary control, and the rounding keeps it in one family with
			     the doubled bubbles now on `rumor`. Still clear of `scene`,
			     which is a pair of quotation marks. -->
			<path d="M5.5 3.5H18.5a3 3 0 0 1 3 3V12.5a3 3 0 0 1-3 3H10l-4.5 4V15.5a3 3 0 0 1-3-3V6.5a3 3 0 0 1 3-3z" />
		{:else if family === 'clock'}
			<!-- clock face with two hands: the WAITING glyph. It reads clearly at
			     16px, the size it is drawn at on a player's chip. Like `chat`, it
			     has no system_code and is requested by name; it lives here so the
			     app still has one place its marks are drawn. Use <ClockMark>
			     (components/shared) rather than this family directly: it carries
			     the gold-for-you, grey-for-others colouring rule. No deadline
			     mark may be a clock, since this one means "waiting". -->
			<circle cx="12" cy="12" r="9" />
			<path d="M12 7.5V12l3 2" />
		{:else if family === 'place'}
			<!-- map pin, a teardrop with a small circle: "where you hail from", before a Hailing From
			     tile's name on a Prologue claim's row (owner, 2026-12-27, `PC4-10`; a holding's icon is
			     an asset, not a place, a signpost muddled at 16px). Requested by name. -->
			<path d="M12 21.5c4.4-5.2 7-8.7 7-12a7 7 0 1 0-14 0c0 3.3 2.6 6.8 7 12z" />
			<circle cx="12" cy="9.5" r="2.4" />
		{:else if family === 'war'}
			<!-- barbute: an open-faced helmet with a T-shaped opening, WAR's mark.
			     A rounded crown over an open bottom looks like no other mark in
			     the set (the flag is every plan's and the crossed swords are
			     seize's). Rendered in war red wherever it appears; <BarbuteMark>
			     carries that colour. In the feed it marks every line a war posts
			     (`plan.make_war`, see markForCode) and a Make War plan's header
			     row, in the flag's place. -->
			<path d="M5 20.5V11a7 7 0 0 1 14 0V20.5" />
			<path d="M5 20.5H9" />
			<path d="M15 20.5H19" />
			<path d="M8 11.5H16" />
			<path d="M12 11.5V20.5" />
		{/if}
	</svg>
{/if}

<style>
	/* The caller owns the size; block display keeps the box exactly that tall
	   (an inline svg would add the parent's line-box leading on top). */
	.mark {
		display: block;
		width: 100%;
		height: 100%;
	}
</style>
