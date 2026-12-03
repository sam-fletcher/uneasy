# mi-mar-creation-form: the mar writes a newcomer with the creation form

## What changed and why
Three places in Make Introductions' mar wrote a newcomer in a bare `<textarea>`.
Each now draws the shared `AssetCreationForm` (`assetType="peer"`, `fixedName` the
newcomer's name), as the make's arrival already does (`plans/introductions/Arrival.svelte`):
- `introductions/AuthorMarginalia.svelte`: the recipient of an "another retinue"
  newcomer, and the author of a "not who you thought" one. The prompt line stays
  above the form; the submit and `EndsNote` stay below it.
- `introductions/ResolvePeer.svelte`, the broken-journey branch: the form takes
  "Who arrived" as its marginalia. The torn note ("What the journey cost them
  (arrives torn)") is not part of the shared form, so it stays as one extra field
  directly below, in `FormField` with the form's own `SuggestionPicker` field
  (no example pool, so no example row or reroll).
- Server routes and payloads are unchanged. The name is never sent; the server
  already takes the name from the draft.
- The retinue's note editor and Liaise's rewrite are untouched (they aren't creations).

The submit gates are unchanged: each still needs its marginalia trimmed (and, for
broken journey, the torn note too).

## How it was verified
- `make check-fast` passed against this branch: 161 files, 3165 tests, svelte-check,
  the tracker check.
- Component tests (`plans/MakeIntroductionsPanel.test.ts`, new describe
  "writing a newcomer with the creation form"): three new cases, shown failing
  before the change (`expected … to contain 'New peer'`, `acf-fixed-name` absent) and
  passing after. The broken-journey case is reached without a click: the chip falls to
  the first free outcome once the other three are taken, which is how the panel
  already picks it.
- `frontend/tests/e2e/make_introductions.spec.ts` against my own server on :8192
  (private DB, dropped afterwards): 8 of 8 passed. The four assertions that read the
  old placeholder ("Who has arrived at court?") and the one that read the old
  broken-journey placeholder now read the form's default placeholder.
- 375px before/after screenshots of the three screens: recipient of an "another
  retinue" newcomer, author of a "not who you thought" one, the preparer's
  broken-journey form. Taken with a throwaway copy of the spec (not committed).
- **Not run:** `make test-integration` (no Go changed, so no server test moved),
  and the watcher's copy (drawn mechanically, per the brief).

## Behaviour changes to look at before merging
- Each of the three fields now shows the form's own heading ("NEW PEER"), the
  newcomer's name as plain text, the field labelled "First marginalia", the
  default placeholder, and the example line with its reroll button. Before: a bare
  box with "Who has arrived at court?" and no name shown.
- The broken-journey "Who arrived" field gets the same treatment; its placeholder
  becomes the form's default ("A description, a function, a fun fact, or something
  more poetic…").
- The torn note keeps its label and placeholder, but it is now a `SuggestionPicker`
  field with no examples (the picker shows no example row or reroll when it has no
  pool).

## Open questions for the owner
- Should the torn note get its own example pool, the way the marginalia does? The
  brief kept it as one plain field, so it has none; say if you want one.

## Noticed, not fixed
- `AuthorMarginalia` keeps one `authorText` shared by every peer the player owes in
  the same step. It is harmless while one form is open at a time (as the file's comment
  says), but a player owed two at once would share text between them.
