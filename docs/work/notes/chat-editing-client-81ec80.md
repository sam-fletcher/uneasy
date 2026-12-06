# chat-editing-client-81ec80 — edit your latest message, and the long-press sheet

## What changed and why

The last build of the chat pings and editing board (ruled 2026-12-05): the client half of
editing, on the server half in #307. Also the owner's copy fix: a peer is "them", never "it".

- **Which message.** `chatEdit.ts` `editablePostID`: your newest chat message in the loaded
  feed (author set, no `system_code`, no `plan_id`, no `row_number`: the server's own `WHERE`).
  Offered only in a live window (a history slice may stop short of your newest). The server
  still decides: a 409 comes back into the field as its words.
- **Starting an edit.** ↑ in an empty box with no @ list open; the sheet's Edit; the "⋯".
- **The sheet** (`chat/MessageSheet.svelte`, on the house `RetinueSheet`, so Escape, a tap
  outside, swipe and phone Back close it as every sheet does). Heading "Your message · 9:40"
  or "<the speaker's name> · 9:40" (clock time only); the message as drawn; Edit (your own latest only), Copy text,
  Unread from here. It holds the post's **id**, not a copy, so see "Choices" for the
  edited-while-open case.
- **Long-press** (`lib/longPress.ts`): touch and pen only, 500ms, cancelled by a move over
  10px or by the browser taking the touch (a scroll). `-webkit-touch-callout: none` on
  messages; text selection off only while a touch is held (`data-pressing`); Android's
  context menu is stopped; the tap that ends a fired press is swallowed in the capture
  phase so it can't toggle the time. That swallow outlives `pointerleave` (on touch it fires
  between `pointerup` and the click) and the touch's own `touchend` is cancelled, so no click
  is synthesized at all. A mouse gets the "⋯" (44px, shown on hover or
  focus, hidden on touch screens, `aria-label="Message actions"`).
- **Editing in place.** The message's words become a field under an "EDITING" label with
  Cancel (secondary) and Save (main); it takes focus and is scrolled fully into view. Enter
  saves, Escape cancels (Escape closes the @ list first when one is open). No persona is
  shown. A peer post with a voice gets `chat/VoiceToggle` and the grey affixes.
- **Refactor, so the edit field and the box can't drift.** The box's field (auto-grow, the
  grey `.ghost` layer, the @ button, the @ list and its keys, the picks) moved out of
  `ChatPanel.svelte` into `chat/ComposerField.svelte`; the Says | Does toggle into
  `chat/VoiceToggle.svelte`. The message box and the edit field are the same component with
  different callbacks (`onkey`, `oninput`). ChatPanel is ~250 lines shorter in script and CSS;
  all 21 existing `chat.spec.ts` tests passed on it unchanged.
- **Names and tokens.** `namesForEdit` shows each `<@p:ID>`/`<@a:ID>` as the current plain
  name and returns the picks; Save runs `applyPickedMentions` exactly as a send does. A name
  the player edits stays plain text and pings nobody. A token whose id nobody here knows is
  kept as the token, so Save puts back what was there.
- **Live.** `scene_post.edited` → `replacePost` by id (live window or history slice; a post the
  window doesn't hold is ignored, not appended). The body, voice, `mentioned_player_ids` (so
  "mentions you" and the Chat dot) and "(edited)" all derive from the post, so they follow.
- **Unread from here.** `rewindMarkerTo` calls the rewind route and **assigns** the marker
  (never `Math.max`). The divider's own marker (`initialReadMarker`) moves with it only when
  the marker really moved back (a message that was already unread leaves both alone). The
  Chat tab's dot reads `lastReadPostID`, so it follows.
- **Copy text.** `copyTextOf`: tokens as `@Name` (unknown: `@unknown`), Says in its curly
  quotes (none if it has its own), a Does opening with the peer's name as the feed's
  paragraph does. `navigator.clipboard.writeText`.
- **Copy fix.** "unclaimed: nobody speaks for **them**" (MentionMenu, its comment, and the two
  tests). I grepped the chat copy for any other "it" naming a peer and found none; the
  remaining "it"s are in code comments about the post or the list.
- `ws.ts` gains `ScenePostEdited`; `api/chat.ts` gains `editPlayerPost` and
  `rewindReadMarker`; STYLE_GUIDE's chat bullets describe the sheet and the edit.

## Choices (my calls, in case you disagree)

- **The rewind's rule: hold the feed's read reports until new reading.** After a rewind
  nothing is reported (`readHold`) until one of three signals, and only these: the reader
  scrolls more than 120px from where they were; the reader jumps to a post from the Public
  Record; or the pane is left (the Chat tab's `visible` prop going false: a tab switch to
  Play. A hidden browser window does not count). Not a timer. A bare "any scroll event"
  would have released it at once, because inserting the divider can shift the scroll by a
  few lines. The app's own scrolls (the feed following a new post, a send, the landing on
  the divider, restoring the place after older posts load, scrolling an edit into view) all
  go through `setFeedScrollTop`, which moves the hold's reference point by what it scrolled,
  so a new message or several tall ones never end the hold. A read report already in flight when the rewind began can't carry the
  marker forward again (`rewinds` counter in `chatFeed.ts`). Cost: after "Unread from here",
  coming back to the pane marks the run read again, as any return does.
- **A message edited while it is open in someone's sheet: the sheet shows the new text.** It
  follows the post by id. It closes only if the post leaves the window, and Edit appears or
  vanishes live if your own latest message changes under it.
- **An old peer post with no voice** (before Says/Does) edits as plain words: no toggle, no
  grey frame, and Save omits `voice` so the server keeps it. Sending "says" would add quotes
  the author never chose.
- **The @ list while editing** lists the *active* scene's peers (as a peer) or the players
  (as yourself). The server resolves peer tokens against the scene the post was written in, so
  after that scene ends the list is empty, but tokens already in the text keep working.
- **Saving an edit that changes nothing** (same words, same voice) closes it like Cancel and
  doesn't stamp "(edited)". ↑ or the sheet's Edit on a message already being edited leaves
  the field as it is. The edit field's @ list is the post's own scene, if that is the live
  one; its byline follows the Says | Does toggle.
- **A long-press anywhere on a message**, not on its byline only; buttons inside (the "⋯",
  the edit field) keep their own press.
- **Copy text of a Does includes the peer's name**, as shown.
- **The e2e console allow-list** gained a second test for its chat entry (`test` may now be a
  list of title fragments): the 409 from saving an older message is a deliberate error.

## How it was verified

All against **this worktree's own code**, own server on :8163, own database:

- `make check-fast`: passes (3,785 Vitest tests, svelte-check 0 errors / 0 warnings, lint, Go unit).
- e2e: `chat.spec.ts` (28 tests, 7 new), `main_event_seed.spec.ts`, `resilience.spec.ts`:
  31 passed. New specs: ↑ and the sheet edit (Cancel, Escape, Enter, "(edited)" on bob's
  screen, an older message has no Edit, Copy text reaches the clipboard); a long-press opens
  the sheet and doesn't toggle the time, a tap still does, and a long-press whose tap never
  comes doesn't eat the next tap, and a tap whose browser click arrives after `pointerleave`
  (or ignores the cancelled `touchend`) is still swallowed; Unread from here moves the marker, the divider and the dot
  and the reading doesn't undo it, even through several and one very tall arrival (the feed
  follows them well past 120px); the hold ends after a reader's scroll and after leaving
  for Play; an edit opened on a message ending in a ping doesn't open the @ list, ↑ again
  keeps the typed words, and an unchanged Save is a Cancel; editing a peer's Says (grey
  frame, Save in view, switch to Does, persona unchanged on the server); a ping shows as its
  name and Save restores or drops it; the 409 keeps the field; another player's open sheet
  follows an edit.
- New Vitest: which message is editable, names ↔ tokens round trip, copy text, the
  long-press timing rules, `replacePost`, `rewindMarkerTo` (assigns; divider only when it
  moved; an in-flight report can't undo it), the `scene_post.edited` reducer, and the rendered
  "(edited)" and "⋯".
- **Each new test bites**: I disabled in turn the tap swallow (long-press spec failed), the
  read hold (Unread-from-here spec failed), the stale-tap guard (long-press spec failed),
  the `pointerleave` fix (long-press spec failed), the `touchend` cancel (failed), the
  scroll adjustment (tall-arrivals spec failed), each of the hold's two releases (the
  scroll and leave-the-pane specs failed), the @-list dismissal and the unchanged-Save
  check (the edit spec failed),
  `Math.max` in the rewind (2 unit tests failed) and the reducer case (1 failed), then restored.
- 375px screenshots (and 1280px for the "⋯"), before and after, in the PR.
- **Not run:** `make test-integration` (no Go changed); a real device's long-press, iOS
  Safari's callout and selection (the pointer and touch events were dispatched by
  Playwright in the order a phone sends them, and Chromium doesn't have WebKit's callout):
  on `real-device-checklist`; the other
  e2e specs.

## Behaviour changes to look at before merging

- Every player message has a long-press and a hover "⋯". Mouse users now see a small ⋯
  at the top right on hover, and the time moves left of it.
- The message box's code moved into a component. It renders the same (the whole existing
  chat spec passes unchanged), but ChatPanel's diff is large.
- Old tabs don't know `scene_post.edited` and keep the old words until they reload.
  Accepted in the brief.

## Open questions for the owner

- None filed.

## Noticed, not fixed

- A read report already on its way to the server when "Unread from here" is pressed can
  still be applied there after the rewind (the client ignores its answer, the server moved
  the marker). The marker then reads newer on the next fetch. Narrow: one 2s window.
- The "⋯" is hidden on touch screens, so a screen-reader user on a phone reaches the sheet
  only by long-press. Every "⋯" is also a tab stop for a keyboard user.
- A window swap (Return to now) silently drops an open edit.

- A token directly followed by a letter (`<@p:2>s`) becomes "@Wrens" in the edit field, which
  is not a whole-name match, so Save drops that ping. Pings are normally followed by a space
  or punctuation (the box inserts a space after a pick).
- A reconnect doesn't bring edits (`GET /posts?after=` returns no edits, from #307's note).
- The server's `typing.update` echoes to the typist (already in the pings note).
