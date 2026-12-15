---
title: "Handle the requests that can still fail with nothing catching them"
order: 318
---

These start a request that nothing waits on or catches, so a dropped
connection or a redeploy is an uncaught error, and the player sees either
nothing or a screen that never finishes loading. In the e2e suite it fails
the test ([fixtures.ts](../../../frontend/tests/e2e/fixtures.ts)) when a spec
deletes its game while one is in flight. The mark-as-read report had the
same gap and now catches its request (`reportReadMarker`,
[chatFeed.ts](../../../frontend/src/lib/chatFeed.ts)). Found by reading the
code, not by making each one fail.

Paths are under `frontend/src/`:

| Call | Request | What a failure looks like |
|---|---|---|
| `onMount` in `routes/+page.svelte` | `getMe` (rethrows all but 401) | the sign-in form and pitch never appear |
| `onMount` in `lib/components/FeedbackForm.svelte` | `getMe` | the feedback form stays loading |
| `void loadOlder()` in `lib/components/ChatPanel.svelte` | `listGamePosts`, via `fetchOlderPage` | older messages don't load, silently |
| `handleReturnToNow` in `lib/components/ChatPanel.svelte` | `listGamePosts`, via `returnToNow` | "Return to now" does nothing |
| `void jumpToAnchor(…)` in `jumpToPlan`, `routes/table/[id]/+page.svelte` | `listGamePosts`, via `enterHistoryMode` | tapping a plan in the record doesn't jump the chat |
| `void jumpToAnchor(…)` in `jumpToScene`, same file | `listGamePosts`, via `enterHistoryMode` | tapping a scene in the record doesn't jump the chat |

The first two leave a screen stuck, so they need something the player can
act on; for the other four, decide whether silence is enough or the chat
should say so. Each fix wants a test that rejects the request.
