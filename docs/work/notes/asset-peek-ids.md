# Asset peeks everywhere: names in log lines and the rest of the screens

## What changed and why

Asset peeks shipped for names the client could already place. The chat's log lines and most other
names on screen carried only a name, and names are not unique, so they could not press.

- **Log lines carry ids beside their bodies.** `assetMark` now takes the asset's id and tags the
  name; `normalizeLogBody`, which every log body passes through, lifts the tags into the post's
  `system_data.asset_refs` (`handler/log_assets.go`). The stored body is what it was before. A
  name with no asset keeps its place in the list (id 0), so it can't take a later name's card.
- **No tag can be left in a body**, where its id would be read by everyone: a mark is kept to one
  line (a name with a line break in it now shows on one line), a name of nothing but invisible
  characters reads "an asset", and a tag with no mark after it is removed whole.
- **The feed presses them by delegation.** Log lines are HTML strings, so `renderLogBody` draws the
  same span `AssetName` draws, and one action on the feed (`lib/logPeek.svelte.ts`) handles it. The
  press, key and focus handlers are now shared functions in `assetPeek.svelte.ts`.
- **The names under a scene's opening** ("With …") press: `scene.started` now lists
  `participant_ids` beside the names.
- **The other call sites** pass their asset's id: the scene idea (the setup draft gained
  `idea_asset_id`, so a watcher's copy presses too), the Prologue tile details and closing list,
  Laws and Rumors, the roll's commits, and the plan panels.

### What stays plain, on purpose

- Every log line and scene written before this: there is no id, and guessing from a name would be
  wrong for two assets that share one.
- A peer that is still a draft (introductions, a festivity's new peer): there is no asset yet.
- Set pieces, and names inside a control (menus, the persona chooser, span headers).
- The Public Record.

## How it was verified

- `make check-fast` and the integration suite on a private database.
- New Go tests for the refs (two assets with one name, a forged tag in a typed name or quote) and
  one through the real routes; new unit tests for the rendering and the old-post fallback.
- Every integration test now checks, as it ends, that no stored post holds the tag character. It
  catches a path that skips the lifting; an id left behind by stripping the character is covered
  by the unit tests above.
- New e2e specs: pressing two same-named peers' log lines (each card shows its own marginalia;
  Escape, Back, the name again, a redrawn line), and a name under "With …". The full e2e suite ran
  against this branch's server.
- Broken on purpose to see the tests fail: the refs not written; the name check and the unknown-id
  check in `renderLogBody`; the feed's gone-name check and its stopping the press; a post stored
  without the lifting.
- 375px before and after: the feed, a card on a log line, the roll's commits, a Prologue tile. The
  "before" build read posts written by the new server and showed them clean, which is the case of a
  tab left open across the deploy.
- **Not run:** a real phone. The other call sites are checked by type-checking and the source guard
  only, not one by one in a browser.

## Behaviour changes to look at before merging

- New log lines underline asset names; a tap on one opens the card and no longer shows that line's
  time. A tap anywhere else on the line still does.
- A name in an old line of the log opens the asset **as it is now**: a renamed asset's card has the
  new name (so both names in a rename line open the same card), a taken one shows its new owner,
  and a destroyed one says Destroyed.

## Open questions for the owner

None.

## Noticed, not fixed

Nothing new. The earlier note's worry, that a downward swipe on a card opened inside a retinue
sheet could drag the sheet, still doesn't arise: none of the newly pressable names is drawn in one.
