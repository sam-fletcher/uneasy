# Chat's divider moves with the dot in a docked column too, once the window was hidden

Branch `claude/chat-divider-after-hidden-window-414903`. Item: `docs/work/next/chat-divider-after-hidden-window.md` (deleted here).

## What changed and why

Design round 19 (`R19-50-A`): chat's "N new" divider moves with the Chat dot when a return learns the
messages were read on another device, and stays only while someone could be reading at it: Chat on
screen in a window that stayed visible. A phone on another tab already worked that way. A docked
Chat column did not: it counts as on screen even while the whole window was in the background, so
the dot cleared and the divider stayed.

- `routes/table/[id]/+page.svelte`:
  - `hiddenSinceReread` is set by a `visibilitychange` listener when the page becomes hidden (next to
    the page's existing visibility handler). It starts false on each mount and is cleared at the top
    of `rereadSeenMarkers`.
  - `chatReadWhenHidden` snapshots chat's read marker at the same moment (see the first deviation below).
  - `chatOnScreen` is now `chatOnScreenForDivider(paneShown.chat, hidden)`.
- `lib/seenMarkers.ts`: new pure `chatOnScreenForDivider`; doc comment on `dividerMarkerAfterReread`
  updated ("…or the window was hidden").
- `lib/seenMarkers.test.ts`: the new divider case ("Chat docked on screen, window hidden: the divider
  moves"), plus tests for `chatOnScreenForDivider`.
- `frontend/tests/e2e/seen_across_devices.spec.ts`: new case "a docked Chat whose window was hidden: a
  read on another device moves the divider when you come back".

### Callers of `rereadSeenMarkers`

One caller: `onForeground` in `createConnection` (`ws.ts`), fired from the visibility-visible handler and
from window `focus`. The flag is cleared on every path of that one call: the no-dot skip, a failed
request, and a successful one.

### Deviations from the item, and why

1. **The flag is cleared at the top of the call, not in a `finally`.** A hide that lands while the
   request is in flight then survives for the next re-read, instead of being wiped by this one.
2. **The chat marker and dot are snapshotted when the window is hidden** (`chatReadWhenHidden`). The
   e2e run found the gap. On return, a visible docked Chat column auto-reads the new messages before
   the re-read compares markers, so the page saw "this device read them itself" and kept the divider.
   The dot gate had the same problem: it saw no dot and skipped the request. Reading only happens
   while visible, so the marker as the window went away is the one that matters. The gate asks when
   chat is unread now or was unread when hidden.

## How it was verified

Against this worktree's own server (`:8195`, `make build`, private database
`uneasy_claude_chat_divider_after_hidden_window_414903`; the database and server are still up at report time):

- `make check-fast`: exit 0. Vitest 3065 passed (includes the 4 new `seenMarkers` cases); svelte-check 0 errors.
- `make test-integration` on the private database: exit 0. The change is client-only, so this is a
  check that nothing else moved.
- **e2e, `seen_across_devices.spec.ts` (8/8) and `chat.spec.ts` (16/16)**, run against the worktree's
  server. These cover the chat divider and the Chat dot.
- **Proof the new test bites:** with the `chatOnScreen` argument reverted to `paneShown.chat`, the new
  case fails at the divider assertion: the dot clears, the "3 new" separator stays. With the fix, it passes.
- **Evidence** (desktop 1280px, docked Chat column, window hidden from load, phone reads the three
  messages, laptop returns): before, "3 new" stays; after, the divider has gone. Phone 375px, Play pane,
  the same read and return: identical before and after.
- The e2e evidence was captured before the last gate tweak (the OR in `chatUnread`). That tweak only
  adds requests when a dot was lit at hide, and the final spec runs above pass.

## Behaviour changes to look at before merging

- **Docked Chat (two columns and up):** the divider now moves with the dot when a return learns that
  another device read the messages and the window was hidden. Before, it stayed.
- **Locked or backgrounded phone with the Chat tab on screen:** the divider moves on return, like the
  docked column. This follows the ruling: the divider stays only for Chat on screen in a window that
  stayed visible, and a locked phone's window is not visible. Not covered by an e2e case; the logic is
  in `chatOnScreenForDivider`.
- Nothing else changes. Reading on a window that stayed visible behaves exactly as before.

## Open questions for the owner

None. The phone case is a behaviour change that follows the ruling (see above).

## Noticed, not fixed

- `onForeground` runs only on a live socket. A return that finds the socket down relies on the resync
  to refresh markers, and never calls `rereadSeenMarkers`. The hidden flag stays set until the next
  re-read, which is what the rule wants, but the divider is not moved on that path.
