# Chat: a speaker's run shows the byline once

Branch `claude/chat-byline-runs-4c58f2`. Display only: no server, API or
migration change. Each post stays its own post, with its own time, edit and
ping. Rule: DECISIONS "Chat and the action log", "Back-to-back messages from
one speaker show the byline once" (owner, 2026-12-07). No `docs/work/next/`
item was added, at the owner's request.

## What changed and why

- **`frontend/src/lib/chatFeed.ts`.** `buildFeedItems` gives each player
  `post` item a `continuesSpeaker` flag, computed in the same walk as the
  existing `continuesRun`. The flag is true only when the previous item in
  the same container is a player message from the same speaker (same
  `author_id` and same `speaking_as_asset_id`, both null = themselves), and
  it was posted no more than 15 minutes (`SPEAKER_RUN_WINDOW_MS`) after that
  previous message. The walk keeps its own `prevPlayerPost`, reset at every
  place `prevWasSystemPost` is reset (day divider, unread divider, plan and
  scene open and close, the plan outcome footers) and set to null by any
  system or ranking unit. So a container's first message never continues,
  and a log line, a ranking group or a divider always breaks a run.
  `continuesRun` and its meaning are untouched.
- **`frontend/src/lib/components/ChatPanel.svelte`.** Two jobs, split:
  - **Spacing.** Every player message with `continuesSpeaker` (Says, plain,
    and Does) gets the `continues-speaker` class, except while it is being
    edited. The class sits it 4px under the message before it, as
    `.log.continues-run` does, instead of the feed's 12px gap. So a run reads
    as one unit whether its lines are Says or Does.
  - **Byline dropped.** Only a Says or plain message with `continuesSpeaker`
    (not a Does, not an open edit) renders without its `.msg-byline` row. What
    the row carried moves onto the message: the time goes at the end of
    `.msg-body` (tap or hover); "mentions you" takes its own line above the
    words in the Does branch's markup; the speaker's name (and "(player)" when
    borrowed) stays in a scoped, visually hidden `.sr-only` span.
  - **Hover clearance.** On a mouse (`hover: hover`), the "⋯" button sits at
    the message's top right and covers the mention line and time. So every
    mention line (`.mention-line`, which the Does and the byline-dropped
    branches both use) and every continuing message's time get the same 44px
    margin from the right edge. The Does's time is included, since it is the
    same time in the same place. Its name is untouched.
- **Tests.** `chatFeed.test.ts` has one case per rule clause, the arrival case
  ("a message that arrives after the rest changes nothing"), and the
  plan-close reset ("the first message after a plan span closes does not
  continue a run from inside it"). `ChatPanel.pings.test.ts` has five run
  render cases (no byline, hidden name with the "(player)" tag, "mentions
  you" on its own line, the different-speaker and long-pause breaks, a
  continuing Does with the spacing class and its inline name), and asserts the
  `mention-line` class on a pinging Does.

## How it was verified

Against this worktree's code:

- `make check-fast`: exit 0 (Go vet and unit tests, deadcode, svelte-check,
  eslint, knip, prettier, Vitest, tracker check, shell and workflow lint).
- `make test-integration` on a private database
  (`uneasy_claude_chat_byline_runs_4c58f2`): exit 0. The change is
  frontend-only, so this is a regression check only.
- Vitest: `chatFeed.test.ts` 122 pass, `ChatPanel.pings.test.ts` 24 pass.
- **The tests bite.** Each change below was undone by hand, the test run, and
  the file restored byte for byte (`cmp`):
  - the feed's continuing flag forced false: 9 feed tests fail;
  - speaker identity and the 15-minute window ignored: 4 fail;
  - only the scene-open reset removed: "first message inside a scene" fails;
  - only the plan-close reset removed: "first message after a plan span
    closes" fails;
  - the continuing branch disabled: 3 render tests fail;
  - the spacing class restored to Says only: "a continuing Does keeps its name
    inline" fails.
- Playwright, `chat.spec.ts` and `connection_notice.spec.ts` (41 in all)
  against this worktree's server (port 8192, `E2E_BASE_URL`), on the final
  build: all pass. The Says test at `chat.spec.ts:1243` needed no change: its
  "Well met" is the first message after `scene.started`, so it keeps its
  byline.
- 375px screenshots, re-shot for this round: screen 2 "after", and a new
  screen 4 (a Does that pings the viewer, hovered, to check the mention
  clearance). The before server is a build of HEAD's two source files on the
  same private database, and is unchanged from the first round.

Not run: the full e2e suite (the change is display-only and the chat specs
cover it); `make test-e2e` at its default ports (those hit `main`, not this
branch).

## Behaviour changes to look at before merging

- A later message from one speaker has no name in view. The name is still
  read by a screen reader.
- A continuing Does now sits 4px under the message before it, like a Says in
  its run. Its inline name is unchanged.
- A continuing message's time appears on tap or hover at the end of its words,
  not in a row above. On a mouse the time, like the mention line, keeps clear
  of the "⋯" button.
- A pinging Does's "mentions you" line keeps clear of the "⋯" button on a
  mouse, as a grouped message's does. This used to sit under the button.
- A run breaks after 15 minutes since the previous message from the same
  speaker, not since the run's first. A 15:00 gap continues; 15:01 does not.
- Same peer, two players: separate runs. Same player, peer then self: separate.

## Judgment calls

- The mention line of a grouped or Does message keeps the Does branch's
  `.msg-byline` wrapper, which holds only the mark. The two render the same,
  and this is recorded in the commit message.
- The hover clearance on a Does's "mentions you" is a fix by analogy with the
  ruling, requested in the coordinating session's review of this PR. It is not
  an owner question, so no question file was filed for it.

## Noticed, not fixed

- The "⋯" button is `top: -8px` and opacity 0, so it still takes clicks on
  the bottom 4px of the message above. A run's 4px gap makes this a bit more
  likely than before, when the gap was 12px. A fix (for example
  `pointer-events: none` until hover) would change what a touch or keyboard
  user can reach, so it is left for a separate change.
- The chat has no optimistic append: an author's own message arrives by the
  WebSocket echo (`ChatPanel.svelte`, the send path). The feed guarantees
  that an arrival never changes the messages before it, and that is what the
  arrival test checks.

## Private database and servers

The database `uneasy_claude_chat_byline_runs_4c58f2` was left in place for
review. Both test servers (8192 and 8193) were stopped.
