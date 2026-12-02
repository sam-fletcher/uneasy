---
title: "Chat's divider moves with the dot in a docked column too, once the window was hidden"
order: 57
---

The owner ruled (design round 19, `R19-50-A`) that chat's "N new" divider moves with the Chat dot
when a return learns the messages were read on another device, and stays only while someone could be
reading at it: **Chat on screen in a window that stayed visible.** A phone on another tab already
works that way. A docked Chat column (two columns and up) doesn't: `paneShown.chat` is true even while
the whole window sat in the background, so the dot clears and the divider stays ("3 new" under a tab
with no dot).

Build it in the table page, leaving `lib/ws.ts` alone:

- Keep a flag, `hiddenSinceReread`, set to true by a `visibilitychange` listener whenever
  `document.hidden` becomes true, and set back to false at the end of each `rereadSeenMarkers` call
  (whether or not the request was skipped or failed).
- Pass `chatOnScreen: paneShown.chat && !hiddenSinceReread` to `dividerMarkerAfterReread` instead of
  `paneShown.chat`.
- A return by `focus` alone (two windows side by side, never hidden) leaves the flag false, so a
  docked divider stays put there: that window was visible all along, and its reader may be at the
  divider.
- Update the comment above the `dividerMarkerAfterReread` call, and the doc comment on the function
  in `seenMarkers.ts` ("Chat is off screen" → "Chat is off screen, or the window was hidden").

Test the rule as a pure function if it can be lifted out (`seenMarkers.test.ts` already covers
`dividerMarkerAfterReread`); the listener itself is one line. Remove the listener on unmount.

**Files:** `routes/table/[id]/+page.svelte`, `lib/seenMarkers.ts` (comment only), `lib/seenMarkers.test.ts`
if a case is added.

**Model:** Haiku. Touches the table page, as does `app-strips-on-top`; build one after the other.
