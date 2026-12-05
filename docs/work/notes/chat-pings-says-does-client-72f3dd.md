# chat-pings-says-does-client-72f3dd — the client half of pings and Says / Does

## What changed and why

The client for the chat features the owner ruled on 2026-12-05, built on the server
half in #307 (its PR body is the API). Editing your latest message is the next item
(`chat-editing-client`) and is **not** here.

- **The @ list.** Typing `@` at the start or after whitespace, or tapping the @ in the
  box, opens a list over the feed (`chat/MentionMenu.svelte`; state and keys in
  `ChatPanel.svelte`; the pure rules in `lib/chatMentions.ts`). As a peer it is
  "Peers in this scene" (the scene's other peers, never the one you speak as); as
  yourself, "Players at this table". Text after the `@` filters it by any word of a
  name. ↑/↓, Enter or Tab, Escape and a tap work; rows are 44px; the message box owns
  the listbox (`aria-activedescendant`) and keeps the focus, so the phone keyboard stays
  up. A peer nobody can speak for is listed greyed out with "unclaimed: nobody speaks for it".
- **Who can speak for a peer** is `sceneSpeakerOf` in `chatMentions.ts`, a port of
  `handler/scenes.go`'s: the scene peer's controller (null = unclaimed), plus, in a
  **turn** scene only, the focus player's own main character (no `scene_peers` row; its
  owner speaks for it). A test pins each case, including that a plan-scene gets no shortcut.
- **Picking** puts the plain name in the box and remembers it; on send each remembered
  name still present, whole and verbatim, becomes `<@p:ID>` / `<@a:ID>` (`applyPickedMentions`).
  An edited name is plain text and pings nobody. A failed send puts the text and the
  picks back.
- **Tokens in the feed** (`chat/MentionedText.svelte`): the body is split into text and
  token segments and drawn as the current name, never as HTML. Player: `@name` in their
  colour (`PlayerName`). Peer: italic `@Peer` (`AssetName`) in its owner's colour.
  Unknown id: faint `@unknown`. Any other `<@…>` stays literal.
- **"Mentions you".** A post whose `mentioned_player_ids` has you gets a raised ground, a
  red dot and "mentions you" at the byline's right (a Does has no byline, so the mark takes
  its own line above), always, read or not. While an **unread** post pings you, the Chat
  tab and the Chat column name wear the **red** badge in the blue dot's place.
  `paneMarksFor` now returns `chat: false | true | 'mention'` (new `PaneMark`; `PaneShownState`
  for `panesShown`); `PaneMarks`, `PaneName` and the page's two call sites
  follow (`PaneTabs` is unchanged: it passes the wider type through). `rereadCouldClearADot` still takes the boolean: a ping is always unread chat.
  Being pinged adds nothing to the header's waiting marks.
- **Says / Does.** A two-way radiogroup right of the persona picker, only while you speak
  as a peer; starts on Says, stays as chosen. The client always sends `voice` for a peer
  post. Feed: Says is the byline plus the words in curly quotes (none if the body has its
  own); Does is one paragraph, shape + italic name running into the words; `voice: null`
  renders as before. The "(player)" tag on a borrowed peer stays in both.
- **Grey in the box.** Says: grey `“` before and `”` right after your last word, `“…”` when
  empty, none once you type your own. Does: the peer's name in grey, `Name …` when empty.
  A transparent textarea over a `.ghost` layer with the same font, padding and wrapping;
  the textarea's `text-indent` is the opening mark's measured width; the ghost follows the
  textarea's scroll and a classic scrollbar's width. `fitBox` (auto-grow) is unchanged
  apart from measuring the scrollbar. **The closing quote ships; the opening-quote-only
  fallback was not needed** (see How it was verified).
- **Typing line.** `typing.start` now carries `{speaking_as_asset_id}` while you speak as
  a peer; the handler keeps it (`typingMap` holds `{name, assetID}`); the page names the
  peer ("Lord Bram is writing…") when that asset is a peer in the active scene, else the
  player, as before (`typingNames` in `tableHeader.ts`).
- Docs: STYLE_GUIDE's Marks table and the chat bullets. The two new chat components are on
  `inlineText.test.ts`'s player-colour allow-list, with the reason (they colour a name in
  the chat the way ChatPanel's bylines do).

## How it was verified

Against **this worktree's own code**, private database, own server on :8147:

- `make check-fast`: passes (3,746 Vitest tests, svelte-check, lint, Go unit).
- e2e: `chat.spec.ts` (all, including three new specs), `main_event_seed.spec.ts` and
  `resilience.spec.ts`: 23 passed. New specs: alice pings bob (list, Enter picks, token on
  the wire, bob's Chat tab has the red badge and no blue dot, the marked post, the dot
  clears on reading while the mark stays); a peer's Says and Does render as drawn and the
  typing line names the peer; the @ list as a peer greys out an unclaimed peer, an
  unpickable row stays unpicked, a tap picks, and the token resolves to the controller.
- New Vitest: token parse incl. hostile text, per-persona list contents, filter, trigger,
  picked-name → token, affix visibility, `paneMarksFor`, `hasUnreadMention`, `typingNames`,
  and rendered feed/list structure (`ChatPanel.pings.test.ts`). I broke four rules in turn
  (the unread check, the filter, who a post "mentions", the red dot) and six tests failed.
- 375px screenshots before (a :8090 server on `main`) and after, as alice and bob (see PR).
- **iOS Safari wrapping**: checked in the iOS Simulator (iPhone 17e) on a **static test page
  that copies the box's CSS** (Georgia in place of Spectral), not on the app (the simulator
  has no login for it). Long text, a hard newline, trailing spaces, an unbreakable word and
  a wrap all kept the closing quote right after the last word, and the first line starts
  after the opening quote. Real Spectral and the real box on a real iPhone are **not**
  checked: that belongs on `real-device-checklist`.
- **Not run:** `make test-integration` (no Go changed); a real push; the other e2e specs.

## Behaviour changes to look at before merging

- Speaking as a peer, the box is now a framed box with grey words in it, and the persona row
  has a Says | Does toggle. Every peer post from this client carries a voice.
- A pinged player's post gets a raised ground and "mentions you" even after it is read, and
  their Chat tab turns red (not blue) while unread.
- The typing line names a peer, so it can say "Lord Bram is writing…" for a player whose own
  name never appears there.
- The persona-bar's markup is wrapped in a `.persona-row` (flex), so the picker can shrink
  beside the toggle.

**The server can start requiring `voice` on a peer post once this ships** (#307 keeps it
optional so the deploy order can't break peer speech): the client always sends it.

## Open questions for the owner

- None filed. Three small calls of mine, in case you disagree:
  1. A **destroyed** peer is not in the "Peers in this scene" list (the server pings nobody
     through it, so a row would be a dead end).
  2. A peer you yourself control, other than the one you speak as, **is** listed and enabled:
     naming it is fine in the story, though a ping to yourself is a no-op (the server skips it).
  3. A picked name is a **whole-name** match on send ("@Wren" inside "@Wrenfield" is not a
     ping), and a short name can be longer than its token (`@Al` is 3 characters, `<@p:1>` is 6):
     a body within a few characters of the 5,000 limit can be refused by the server at send.

## Changes after review

- The @ list's Escape now lasts only while that "@" is the one being typed at: a send, the
  "@" going away, or the caret moving to another one forgets it (`dismissalFor`). Before, it
  stayed shut at that index for good. e2e spec added; it failed before the fix.
- `applyPickedMentions` runs inside the send's `try`, so an engine without regex lookbehind
  fails the send instead of leaving Send stuck.
- The active row is clamped, and reset when the list's length changes, so Enter/Tab can't
  hit a row that has gone.
- A tap anywhere on the @ list (heading, padding) and on Says / Does keeps the box's focus.
  The @ list says "Nobody here to name" when it has no rows (the comment had promised it).
- The style guide's red-badge row names Chat's ping as the one that clears on reading.

## Noticed, not fixed

- The server broadcasts `typing.update` to the typist too, so you see your own "… is writing"
  line; more noticeable now that it names your peer. Pre-existing.
- Left from the review's minor list: a name like "Al Smith" can reopen the list after "Al" is
  picked; the list's keys ignore IME composition; ArrowDown doesn't scroll the active row into
  view past about five rows; repeated picks of same-named entities can swap their tokens.
- `GET /posts?after=` returns no edits (from the server note), relevant to `chat-editing-client`.
- The "Speaking as" button's initial persona is yourself even for a focus player who has a
  main character; unchanged, but a Says/Does user must pick the peer first.
- A very long peer name (a Does prefix wider than the box's inner width) would make the
  ghost's prefix overflow instead of wrapping; not reachable with the current name limits at
  375px, but not guarded.
