---
title: "Your own chat message appears the moment you tap Send"
order: 350
---

The owner wants this; it is valuable but not a priority (2026-12-15). **What to build is ruled:**
[Your own chat message, from the tap](../../decisions/your-own-chat-message.md) (owner, 2026-12-27). Read it first.
It names the boards (`OM1-…`); the canvas is private, so what they show is described here.

**Built so far: everything behind the screens.** The server sends each post's request id back (`request_id`), refuses
a message from another seat, and words a message's refusals as sentences. The queue, with what each failure proves, the
visit rule and storage, is `lib/chatOutbox.ts`; nothing draws it yet. **What is left is the screens:** `ChatPanel`
queues into it (`chatOutboxFor`), the feed draws `messages` beside the list, and the trap and "Done when" lists
below apply to that. It takes the id and `maybeSaved` from the box (`sendKey()`, `sendMaybeSaved`), and Put back gives
both back (`restoreSent`), so unchanged words keep their id and an uncertain one stays uncertain. A stuck message's
`reason` is the server's words when its login or seat stopped it: show them after "Not sent.", or after "This may
not have been sent." when an earlier try went unanswered.

**Today.** Tapping Send empties the box and dims the Send icon. The message is then nowhere on screen until the
server has saved it and its live message or its answer reaches the page, about 0.7 s on the live site (ADR-010). A second message can't be sent meanwhile:
`send()` in `ChatPanel.svelte` returns while `sending` is true. A failure puts the words back in the box, or, if the
box holds new words, repeats them in the error line above it.

**What the boards show, at 375px**

- **On its way** (`OM1-11`, `OM1-23`, `OM1-26`): the message as the feed will draw it (byline, Says quotes, a Does
  sentence, grouped runs, @names in their colour), only the words one step quieter: `--color-text` becomes
  `--color-text-secondary`, and table talk in a scene becomes `--color-text-faint`. Use the tokens, never opacity.
- **Slow** (`OM1-21`): "Sending…" in the `.typing` line, faint 12px, from 3 s after the oldest waiting tap.
- **Failed** (`OM1-30`, `OM1-32`): under the last unsent message, one 44px row: the danger mark and "Not sent." (or
  "3 messages not sent.") in danger red at the left, a secondary button "Send again" at the right. The words stay quiet.
- **Nobody can tell whether it was saved** (`OM1-41`): the same row, "No answer from the server, so this may not have
  been sent." A group reads this way ("so these may not have been sent") if any message in it is uncertain, even if the
  others were never tried.
- **Refused** (`OM1-43`): the same row with the reason, "Not sent. The scene has ended, so Lady Ysolde can't speak.",
  and "Edit" as the button. The server's words are sentences, to follow "Not sent.".
- **The sheet** (`OM1-33`): the message sheet, titled "Your message · not sent", with the rows Send again, Put back in
  the message box, Copy text, Delete. When it is uncertain, Delete asks first (`OM1-42`): "Delete this message? It may
  already have reached the table. If it did, it will show in the chat, and you can delete it there." So does Put back
  (not drawn): "Put this back in the message box? It may already have reached the table. If it did, sending it again
  after a change will post it twice." with Put back and Cancel.
- **After leaving Chat** (`OM1-52`): the Chat tab's corner mark is the red badge, as for an unread ping.

**What to build on.** `holdOwnPost`, `settleOwnPosts` and `postsToDraw` in `lib/chatFeed.ts` draw the server's answer
beside the feed's list and never in it ([#527](https://github.com/sam-fletcher/uneasy/pull/527), ADR-010). The new copy
goes in the same place, from the tap. It stays out of the list because the read marker goes up to the list's newest
post, so a copy there could count posts still on their way as read. Put the queue (waiting, sending, failed, refused) in a
plain `lib/*.ts` module that takes the taps, answers and live messages, so its races can be unit tested.

**Traps**

- **The copy has no id before the answer.** The live message can reach the page before the answer does, and it doesn't
  say which send made it, so the message would show twice for a moment. The same words sent twice are two messages,
  so matching on words is not enough. **Settled by the ruling's server change:** send the request id
  (`Idempotency-Key`) back with the post, in the live message and in the lists a reconnect or reload reads, and match on
  it. That is also how "perhaps not sent" clears by itself. `move_requests` holds the id for each post, and nothing
  prunes it. Look it up with `kind = 'post'`: `row_id` points into several tables. The id is a random uuid keyed by player, so another player seeing it can do nothing with it; the lists need
  it only on the reader's own posts.
- **Each send needs a key of its own.** The box holds one (`SavedText.sendKey`, `restoreSent`, `forgetSendKey`). Move
  the key to the queued message, with its words, picks, persona and voice. Changed words, or a changed speaker, always
  need a new key: the server answers a repeated key with the old post and drops the new words silently.
- **An old unsent message must not ride along.** Within a visit, the next Send sends what got stuck first, in order.
  After a reload, or once the page has been hidden for more than an hour, that visit is over: each message left from it
  goes only when its own Send again is tapped, and new messages go past it. So those are not grouped: each has its own
  row and button. A phone can keep a page in memory for days, so the hour can't rest on a reload: note when the page was
  hidden, and compare when it is shown again.
- **Two tabs.** `SavedText` writes whole values, so one saved entry for the whole queue would let one tab wipe the
  other's message. Save one entry for each message, named by its request id, under `SAVED_PREFIX` with the game and
  player and a `game:` scope, so sign-out and the 14-day limit reach it.
- **A request can hang.** `apiFetch` has no time limit, so on a dead connection one try can outlast the 20 seconds. Each
  try needs its own limit. Giving up on one is safe, because the next carries the same key.
- **What each failure proves.** "Not sent." only when every try was refused by our own handler (a 4xx with its
  JSON `{error}`), or none was made.
  - *Every 5xx counts as no answer,* our handler's own included: a proxy's 502 during a deploy, a panic, or a commit
    whose result was lost can all follow a message that was saved.
  - *A 401 stops the queue* and keeps every message, with Send again. It is no refusal: the next message would only meet
    the same answer.
  - *After an unanswered try, a 401 or `not_member` leaves it uncertain.* `CreatePlayerPost` checks the login and
    membership before it looks at the request id, so neither says anything about the first try.
  - *Any other 4xx with our `{error}` is a refusal,* and isn't tried again. It settles the doubt too: had an earlier
    try been saved, the server would have answered with it. One without `{error}` (a proxy's 429) counts as no answer.
- **The answer can be a deleted post** (sent, then deleted from another tab). Today `send()` puts the words back in the box
  and the feed draws the "deleted a message" line. The unsent copy must give way to that line, not stay beside it.
- **What the server decides.** The scene, the mentions and the time are stamped there. Draw the copy in the running
  scene; if the scene ends first, the message settles after it.
- **↑ in the empty box** edits your latest message in the list, which is the one before a message still on its way. It
  should do nothing while one is on its way. After a failure it works again.
- **The `.typing` line changes height.** Its `min-height` is 1.2em (14.4px) and a line of its text is about 5px taller, so
  the feed moves when it fills, today as well. Give it the full height. Its label also includes your own typing, since the
  server sends `typing.update` to everyone: leave yourself out, and send `typing.stop` on Send.
- **Reading history.** The copy is drawn only in the live window, and today a send from history scrolls that window
  without leaving it. Send must also do what "Return to now" does, but that needs a read, and leaves the history window
  up if it fails. So queue and send without waiting for it, and until the live window is up show the unsent message, with
  its row, above the box. Otherwise a send from history while offline empties the box and shows nothing.
- **An unsent message in a folded or filtered feed.** It is never hidden, and never counts as unread or as "new below".

**Done when** a browser test holds the server's answer and sees the message on screen without it, and others cover
the live message arriving before the answer, two quick sends in order, a failed send with the box empty and with new words
in it, a lost answer that clears by itself, one sent again (`repeat_tap.spec.ts` shows how), a refusal, a send from
history while offline, two messages stuck in one visit going out in order with the next Send, a new message sent past an
old unsent one after a reload, and a socket cut in between, with each message shown once. Unit tests of the queue cover
what each failure proves, two tabs with a message each, and a page hidden for just under and just over an hour. Update
[the style guide's chat page](../../style/components/chat-feed.md) with what is built.
