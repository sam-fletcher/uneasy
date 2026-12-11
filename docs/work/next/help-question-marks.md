---
title: "Small ? marks that open Help at the right tab"
order: 101
---

From the "Concepts where they're met" design board (owner, 2026-12-11; private DECISIONS, Screen
anatomy, "Concepts where they're met"; boards CC2-01, CC2-13, CC3-01, CC3-03, CC3-10 and CC3-11 on
that board's private canvas). Players don't find Help, and wouldn't read all of it if they did. A
small gold "?" beside the idea opens the Help sheet at the tab that explains it, so the words stay
in one place and each tap shows where that place is.

**Open Help at a tab.** `HelpContent` already takes a `tab` prop; `openHelp()` in
`helpPanel.svelte.ts` needs a tab argument that `HelpButton` passes through. The title bar's "?"
still opens on Goal.

**Four marks**, each the house `HelpGlyph` (16px, deep gold) with an `aria-label` naming the topic
("Help: the tracks", "Help: assets"):

1. After "Claim one tile from any category." on the Prologue's choosing screen → Rankings.
2. Beside the marginalia field's label in `AssetCreationForm` (the `marginaliaLabel` prop, drawn as
   `.acf-label`) → Assets. That form is shared by the claim sheet and nine other screens, and every
   one gets it, whatever the label says: the Closing renames it "The title, in your words"
   (`ClosingStage.svelte`), and the mark goes there too. No "?" on the claim step's own row, which
   is a button.
3. Beside MARGINALIA on an open retinue card → Assets. The heading is `AssetCardSelectable.svelte`'s
   `<h3 class="sub-heading">Marginalia</h3>`, drawn only when `sectioned` is passed, which only
   `RetinueView.svelte` does.
4. Beside the "Your Retinue" sheet title (`RetinueView.svelte`'s `.title-text`) → Assets. The ruling
   names your own retinue; whether another player's gets one too wasn't asked.

**The tap box** fills the space between the mark's neighbours: at least 44px wide, never under 24px
tall, covering no other control, with the glyph centred in it. Measured at 375px: an open card's
MARGINALIA heading and the form's "First marginalia" label each sit in about 36px between two
controls, so those marks get a 56×36 box and no row grows. The choosing screen's and the retinue
title's have room for the full 44×44. A test should assert that no "?" box overlaps another control.

**Help may open over another sheet** (the claim sheet, the retinue); it's the one exception to
"sheets never nest", so it is never more than two deep. What lies under it stays exactly as it was,
with what the player typed intact. Feedback opened from that Help still closes Help. What stands in
the way today (all on main, 2026-12-11):

- **Stacking.** Help is a `RetinueSheet` (`HelpButton.svelte`) at z-index 90 (`RetinueSheet.svelte`),
  but the claim sheet is a `modalShell` dialog whose backdrop is z-index 95 and sheet 96
  (`ClaimChoiceModal.svelte`, `shared/modalShell.css`). As things stand Help would open *under* the
  claim sheet. Help opened over another sheet must sit above it, scrim included.
- **Escape.** `RetinueSheet` closes on a window-level Escape (`onKeyDown`, deciding through
  `#lib/sheetEscape`). With two sheets open, check that one Escape closes only the top one, Help,
  and not both.
- **Back.** Phone Back goes through the overlay history's depth stack (`#lib/overlayHistory`,
  `#lib/dismissOnBack.svelte`). Test against it that the first Back shuts Help and the second the
  sheet under it, and that closing Help by its ✕ leaves the stack consistent.
- **Which column.** On the table page a sheet opens over the column that launched it
  (`#lib/sheetHost`; `RetinueSheet`'s "WHERE IT OPENS" comment). Help opened from inside a sheet
  goes over the same column as the sheet under it.
- **Say so where the rule is written.** Three public places state "Sheets never nest" without the
  exception, and the build amends all three: `docs/STYLE_GUIDE.md` (the sheet entry), the dev style
  guide page's sheet blurb (`routes/dev/styleguide/+page.svelte`), and `RetinueSheet.svelte`'s
  header comment.

**The count.** An open card's MARGINALIA heading reads "MARGINALIA 1/4" (the count in the secondary
shade), as the retinue's "0/4 LEVERAGED ASSETS" does. SECRETS gets no count.

No pointer or tour introducing the "?": the owner chose to ship the marks and watch the next
playtest first.

Verify at 375px: each mark opens Help on its tab; Help over the claim sheet with the claim's text
kept after closing Help by its ✕, by Back and by Escape, each closing Help alone; Help over the
retinue on two columns covers the retinue's column; the 56×36 boxes leave the rows' heights unchanged.
