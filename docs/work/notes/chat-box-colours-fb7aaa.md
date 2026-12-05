# Chat box and scene speech: the 2026-12-05 restyle

## What changed and why

A client-only restyle of the chat's message box and of how speech looks inside a
scene, as the owner ruled on 2026-12-05 (the "Speaking in a scene, and the message
box" section of the private rulings). No Go, no API. Nothing here builds Says/Does,
the @ list, mention rendering or editing; those come after.

- **The box** (`ChatPanel.svelte`, compose): one 44px line, the height of Send. It grows
  with its text to five lines in JS (`fitBox`, run by an effect on the text), then
  scrolls. The row aligns to the bottom so Send stays at the foot of a grown box.
  Both focus rules stay: the textarea is never `disabled`, and Send and @ swallow
  mousedown.
- **@** sits inside the box at its right edge: a 44px `<button aria-label="Mention
  someone">` with `AtGlyph.svelte`. For now it puts an "@" at the caret and focuses the
  box; the mention list replaces that later.
- **Send** is a 44px square with `SendGlyph.svelte`, still `aria-label="Send"`. While a
  send is in flight the plane dims with `aria-busy="true"` in place of the "…".
- **The picker** loses its "Speaking as" label. The button's accessible name is
  `Speaking as <name>`. A peer's name is an `<AssetName>` (italic, the shared look),
  in the owner's full colour, with no `color-mix` muting. Yourself is upright. The
  `.character` overrides are gone.
- **Inside a scene**, a peer's byline name is an `<AssetName>` in its owner's full
  colour. Table-talk is quieter: name at `--text-label` in a 35% tint of the speaker's
  colour into faint, words at `--text-small` in secondary text. Outside a scene nothing
  changes.
- **Docs**: the mask/small-caps wording in `ChatPanel.svelte` comments and in
  `docs/STYLE_GUIDE.md` (Player colours, Messages, Your own words, Header and composer)
  is rewritten to the new reasons: in a scene the story is the point, and italics is how
  a peer's name appears everywhere else.

The italic lives in the shared `inlineText.css` through `<AssetName>`, not in
`ChatPanel.svelte`. `inlineText.test.ts` allows `font-style: italic` only in that sheet
and in `app.css`, so a local `font-style` would fail the unit suite.

## How it was verified

Against this worktree's own code, on a private server (`:8192`, built with `make build`)
on the private database `uneasy_claude_chat_box_colours_fb7aaa`:

- `make check-fast`: passes (Go vet, deadcode, unit, svelte-check, Vitest, tracker check).
- `make test-integration` on a separate private database (`uneasy_chat_box_it`, dropped
  afterwards): passes. This PR is client-only, so it is a regression check, not a test of
  the change.
- e2e, against `E2E_BASE_URL=http://localhost:8192`: `chat.spec.ts`,
  `main_event_seed.spec.ts`, `resilience.spec.ts`, 19 of 19 pass. That covers the Send
  name and greyed-out look, the focus after a send, the failed-send restore, and the
  "Speaking as" list closing on Escape and on a tap outside.
- Render tests added to `chatFeed.render.test.ts`: the one-line textarea, `@` and Send
  named, Send not busy at rest, the box never disabled, a peer's byline as `<AssetName>`
  in its owner's colour, table-talk quieter only inside a scene, the picker's
  accessible name with no visible label, and no `font-style` or 55% cast left in the
  sheet. Mutation check: changing the table-talk body size and the Send label made the
  relevant tests fail. Both were restored and the file passes again.
- Screenshots at 375px, before and after, on seeded games (see "Screenshots" below).
  Game A has no scene; game B has a live scene with alice as focus, her main character,
  Lord Bram (bob's) and Sister Agathe (carol's), and table-talk from three players.

**Not verified:**
- On a real iPhone or other phone. The grow-to-five-lines and the @ tap focusing the box
  are checked only in Chromium at 375px (mobile emulation). iOS Safari's soft keyboard
  and focus behaviour are untested.
- The picker with a peer the focus player controls. The seed can't put one there (a
  focus player's own unclaimed peer needs a non-focus player to claim it), so the picker
  shot is alice with her main character and self. The peer italic in the picker goes
  through the shared `AssetName` and is covered by the sheet guard, not by a screenshot.
- Browser tests for the mention list and editing, which are not built.

### Screenshots

Before and after are in `/private/tmp/claude-501/s/463718475336/scratchpad/shots/`
(`before-N-*.png`, `after-N-*.png`), numbered as the brief: 1 outside a scene, 2 the box
grown by a five-line message, 3 the live scene feed, 4 the picker open, 5 after the scene
ends. They are attached to the draft PR.

## Behaviour changes to look at before merging

- The box is 44px tall and grows to five lines, then scrolls. Before, it was two lines
  beside a 52px button.
- Send is a square with a paper plane, and no longer says "Send" in text. Its
  accessible name is still "Send".
- The @ inside the box inserts "@" at the caret for now. It has no list yet.
- The picker shows the speaker's name with no "Speaking as" text. A peer's name is in
  italics and its owner's full colour.
- Inside a scene, a peer's byline name is italic and in its owner's full colour. Before,
  it was small caps in a 55% cast.
- Inside a scene, table-talk's name is 12px in a 35% tint, and its words are 14px in
  secondary text. Outside a scene it is unchanged.

## Open questions for the owner

- **The table-talk name size.** The ruling says 13px, which is not on the type scale.
  The build uses 12px (`--text-label`). The owner should say whether 12 or 14 is right.
  Filed as `docs/work/questions/table-talk-name-size.md`.
- **PlayerShape stays at 12px.** The ruling says 10px for the shape beside a table-talk
  name, but the component's documented floor is 12px. The build keeps 12px.

## Noticed, not fixed

- A focus player cannot speak as a peer they own. A focus player's own unclaimed peers
  need a non-focus player to claim them (`ClaimScenePeer` refuses the focus player), so
  in a scene the focus player only ever speaks as their main character. That is a rule
  question, not a visual one. It is not touched here.
- PR #303 (the picker missing for non-focus players) was still a draft when this work
  started, so the picker was shot as the focus player only. If #303 merges first, its
  change to the persona list in this file needs rebasing with this one.
