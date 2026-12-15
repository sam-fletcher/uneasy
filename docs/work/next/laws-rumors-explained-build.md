---
title: "Explain laws and rumors: the claim sheet, the record's tabs and Help"
order: 100
---

Build DECISIONS, Screen anatomy, "Laws and rumors explained" (2026-12-15), which holds the words
and what lost. The canvas it links shows the screens: page `p3` (`LW3-00` to `LW3-05`) for the final
wording, page `p2` for the rest (`LW2-04` Hailing From, `LW2-05` titles, `LW2-10` to `LW2-14` the
record). Frontend only: a saved draft holds typed text, not step order or titles, and nothing in Go
writes these strings.

**The claim sheet**

- **Order and titles.** `deriveClaimSteps` (`frontend/src/lib/prologue/claimSteps.ts`) sets the order;
  the titles are in `claimSheet.svelte.ts`. `claimSheet.svelte.ts` also opens the sheet on the asset
  step (`openStepKey = 'asset'`, "always first"): open the first step instead, which is the title, law
  or rumor, or the holding on Hailing From. Nothing auto-advances, on purpose (the header comment in
  `ClaimChoiceModal.svelte` says why); "Next" already follows the steps' order.
- **"A popular law"** comes from the tile's name. Work the article out from the name, since tile names
  may change: "An ancient law", "An old rumor", but "A useless law".
- **The opening sentence.** `ClaimChoiceModal.svelte` draws `choice.description` when there is one, and
  only titles have one. Don't fill it in for laws, rumors or homelands: the tiles draw it too
  (`PrologueView.svelte`), and the ruling keeps the sentence off them. Give the sheet its own source.
  The law and rumor sentences are the same words as the empty tabs', so keep one copy.
- **The category lines** are in `PrologueView.svelte`.

**Naming boxes**

- `AssetCreationForm`'s default placeholder (it already has `assetType`), the claim sheet's card steps,
  and the Closing's peer. `decree/Enact.svelte` and `propaganda/CreateArtifact.svelte` can name an
  asset that goes to another player. Leave the Closing's own "Name your main character" input alone:
  it isn't this form. `MainCharacterChoicePanel.svelte` does use the form, so it changes with the rest.

**The record**

- **Headings** with `HelpMark` in `PublicRecord.svelte` and `LawsRumors.svelte`. Events and the other two
  scroll in different containers with different top padding, so match the headings' height: they
  shouldn't jump as you switch tabs.
- **The Prologue's row** shows in every phase: current in the Prologue, faint otherwise. `LogMark` has
  the `prologue` mark. The scroll-into-view effect looks for the current row and will now find this one.
- **Empty lists that aren't alone.** An empty Laws tab can still list treaties, and an empty Rumors tab
  truths. A truth must never read as hearsay, so the words about rumors stay with "No rumors yet.",
  clear of the truths' own heading.

**Help**

- The Public Record tab's words, and the Prologue's row with its own caption in the small timeline. At
  375×812 the text ended 15px above the bottom edge, with "Send feedback" a scroll below it, which the
  owner accepts.
- **A comment beside the laws and rumors text,** which the owner asked for, in Help and at the shared copy
  of the shorter sentences. It says "not any dice" is a deliberate departure, since the book lets a decree
  change the game's rules, and names RULINGS, "Deliberate departures from the book", and this ruling.

**What else goes stale**

- Tests: `claimSteps.test.ts`, `claimSheet.test.ts` ("Still need: Your new Holding, …"),
  `HelpContent.test.ts`, `PublicRecord.test.ts`, `LawsRumors.test.ts`, `public_record.spec.ts`, and the
  e2e specs that find a box by its placeholder (`git grep "Name your" -- frontend/tests`).
- Docs: `docs/style/components/public-record-lists.md` (the line before play, the totals) and
  `docs/style/components/recipes.md` ("Five places have one", the "?" marks).
- The style guide page's "Name your peer" (`frontend/src/routes/dev/styleguide/+page.svelte`).

Check at 375px in the lobby, the Prologue and the main event, then at 744px and 1200px. The column is
named "Public Record" only from 1112px.
