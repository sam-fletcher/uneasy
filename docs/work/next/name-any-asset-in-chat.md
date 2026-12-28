---
title: "Chat: # names any asset, and readers can open its card"
order: 346
---

**What to build is ruled:** [Naming an asset in chat](../../decisions/naming-an-asset-in-chat.md) (owner, 2026-12-27).
Read it first: it also marks what is only the design session's reading. Its boards (`NA1-…`, `NA2-…`) are on a private
canvas, so what they show is described here.

**Today** `@` opens a list of the scene's other peers, or of the players as yourself (`lib/chatMentions.ts`,
`chat/ComposerField`, `chat/MentionMenu`). A picked name is plain text in the box and becomes `<@a:ID>` or `<@p:ID>` on
send. The server pings whoever speaks for a named peer (`handler/mentions.go`).

**The token is `#<@a:ID>`:** a `#` directly before the peer token. A tab on the old code then draws "#@Name", and its
edit field puts back what was stored (checked against today's regexes, not in a running tab). A new shape such as
`<#a:ID>` would show players raw code. No migration, and one PR.

**Server** (`handler/mentions.go`)

- An asset token with a `#` directly before it pings nobody, even when its peer is in the scene. It still has to be an
  asset of this game, and it counts towards `maxMentionTokens`. `#` before a player token changes nothing.
- The same asset named with `#` and pinged with `@` in one message still pings.
- Both refusals say "with @", and one says "too many people". Reword them to cover both symbols.

**Drawing** (`parseMentionSegments`, `MentionedText`, `copyTextOf`, `namesForEdit`). These are the only places a message's
words are drawn or copied: the push never quotes a message, and the Public Record shows none. The situation that opens a
scene in the feed is drawn on its own and stays plain, as ruled.

- A named asset is `AssetName` with its `id`, and no `@`, no `#` and no owner's colour: it takes the text's colour, so it is
  quieter in table talk by itself. The `#` is part of the token and is never drawn on its own.
- Copy text gives the bare name. The edit field shows "#Name" and turns it back into the token on Save.
- An id this client can't name is a faint "unknown", without the "@".

**The box** (`ComposerField`, `MentionMenu`; the edit field shares them)

- **The tabs** replace the list's heading: two halves, 44px, each its glyph and words at 14px, "Ping a peer" (or "Ping a
  player") and "Name an asset". The open one is bright gold with a 2px line under it. The list scrolls below them, and the
  whole layer keeps its present height limit. A tap on a tab keeps the box's focus, as a row does, and swaps the symbol
  being typed at, keeping any letters after it. The `#` is drawn, like `AtGlyph`, not typed.
- **When the open tab has no match** (a phone player taps @, types "mill" and hasn't switched), the layer stays as long as
  the other tab has one, so the way across is still there. Under the tabs is one faint line: "No peer here by that name",
  "No player by that name" or "No asset by that name". Enter does nothing while the layer is open, as on a greyed row
  today; Send still sends the words as typed, and Escape closes the layer. When neither tab has a match it closes, as
  today.
- **An asset row** is 44px: the owner's shape, the type's icon (16px, secondary) and the name, italic in main text at 14px.
  A long name wraps to a second line and the row grows. A destroyed asset is faint, with "destroyed" at the right at 12px,
  and can be picked.
- **Order and headings** as ruled: "This scene" (its place), "Named lately", "Yours", then "bob's" and so on. "This scene"
  is absent when the place is typed text and in a plan's scene, which has no place. Within a player's group the main
  character is first, then oldest first, the order `assets` arrives in.
- "Named lately" is read from the posts the page has loaded, which `ComposerField` isn't given, so `ChatPanel.svelte` has to
  work it out and pass it down, to the edit field too.
- **For a screen reader and a keyboard:** the rows stay one listbox, each heading labelling a `role="group"` around its rows
  and never an option, so the arrows run from row to row past the headings. The tabs sit outside the listbox. The Tab key
  already picks a row, so it can't reach them: keep them out of the tab order. Typing the other symbol is how a keyboard
  player switches.
- The button's label, "Mention someone", becomes "Ping someone or name an asset" (the session's wording).
- **Tests that look for the words this replaces.** The headings "Peers in this scene" and "Players at this table":
  `chat.spec.ts`, `chatMentions.test.ts` and `ChatPanel.pings.test.ts`. The button's label: `chat.spec.ts` and
  `chatFeed.render.test.ts`.

**Traps**

- **A picked name must not open the list again.** After "#The Mill " is picked, the text still matches *The Mill at
  Ravensmoor*, so the list would stay open and Enter would replace the name instead of sending. `@` has the same fault, met
  less often. A name just picked is settled until it is edited.
- **The space after a pick** goes when the very next character typed is one that closes: `.` `,` `;` `:` `!` `?` `…` `)`
  `]` `”` or an apostrophe (`'` or `’`). Any other keeps it: a letter, `#` or `@` (which open a list only after a space), an
  opening bracket or quote, a dash, and a straight `"`, which could be opening. A phone may turn an apostrophe typed after a
  space into an opening `‘`: treat that as an apostrophe and write `’`. Only the space the pick added goes, never one the
  player typed. Phones insert text in several ways (a suggestion, a swipe, "." from a double space), so decide it from the
  text before and after, in `chatMentions.ts`, not from key presses.
- **A `#` typed by hand right before a picked @name must not stop the ping.** "#@Ser Ott" would be stored as `#<@a:ID>`,
  which is a named asset. The player picked a ping, so it pings: on send, put a space between the two ("# @Ser Ott"). Test
  it, for a new message and for an edit.
- **Match a straight apostrophe with a curly one,** and accents with none: "miller's" has to find *The Miller’s Silence*
  (the session's addition).
- A `#` that matches nothing ("we're #1") opens no list and is sent as typed.
- Two assets can share a name. Picks already keep their own ids, in the order they were picked.

**Order:** it needs nothing first, but it edits `ChatPanel.svelte`. So do PR #644 (a Prologue claim as one row), the work
that starts a scene's message box on your first peer, and `roll-sheet-from-chat`. Start from whatever has merged.

**Also update** the style guide: [the chat feed](../../style/components/chat-feed.md) (the composer, and how a named asset is
drawn) and [inline text](../../style/inline-text.md) (the exceptions table's row for a player's own words, which are still
never parsed: only a token the player picked is drawn). When it is built, change "Not built yet" in the decision and drop
"not built yet" from the notes that point to it in `chat-and-the-action-log.md` and `screen-anatomy/asset-peeks.md`.

**Verify** at 375px, in Chrome and in the iPhone simulator with the keyboard up: in a scene as a peer (Says and Does) and as
yourself, outside a scene, in the Prologue, and editing. Use a table of 40 or more assets, with names of 50 letters. Check
that a peer in the scene named with `#` gets no ping, no red dot and no wait.
