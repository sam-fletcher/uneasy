---
title: "Make Introductions' mar: write a newcomer with the shared creation form, not a bare text box"
order: 63
---

The owner, on 2026-12-02, after seeing PR #245: some newcomer-writing screens in Make Introductions'
mar don't use the asset-creation component, and the "Who has arrived at court?" placeholder reads oddly.

A newcomer is a new asset with a name already given at preparation and its first marginalia written now.
That is exactly `AssetCreationForm` with `fixedName`, which the make's arrival already uses
(`plans/introductions/Arrival.svelte`): the "NEW PEER" sub-heading, the name drawn as text, the marginalia
field with its suggestion picker, and the form's own placeholder. Three places in the mar skip it:

- `introductions/AuthorMarginalia.svelte`: the recipient of an "another retinue" newcomer, and the author
  of a "not who you thought" one. A bare `<textarea>` with "Who has arrived at court?".
- `introductions/ResolvePeer.svelte`, the broken-journey branch: "Who arrived" and "What the journey cost
  them (arrives torn)", two bare text boxes the preparer fills.

**The change:** each becomes `AssetCreationForm` (`assetType="peer"`, `fixedName` the newcomer's name),
with its default labels and placeholder, as Arrival does. Keep the prompt line above the form (what is
happening to this newcomer) and the submit button and `EndsNote` below it. Broken journey's second,
torn note isn't part of the shared form: keep it as one extra field directly below the form, labelled as
today, in the form's own field style (not a bare `form-textarea`). Server routes and payloads don't change.

Leave edits of an existing marginalia alone (the retinue's note editor, Liaise's rewrite): they aren't
creation.

Screenshots at 375px, before and after: the recipient writing an "another retinue" newcomer, the author
writing a "not who you thought" one, and the preparer's broken-journey form. A watcher's copy is
mechanical (resolution), so it needs no shot. Run `make_introductions.spec.ts` and update any assertion
that read the old placeholder.

**Model:** Haiku.
