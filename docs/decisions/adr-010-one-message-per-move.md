# ADR-010: One message for each move

**Status:** Accepted by the owner on 2026-12-15. Built (the rule, chat order and the page); "The likely next step" is not.
**Date:** 2026-12-15

## In short

**The problem.** One tap makes the server send 3 to 11 messages, spread over up to a second. The table page
draws between them, so a player can see a step half done: the plan has closed, but the next step isn't there
yet. Today a hand-kept list in the page says which messages must wait for which, and each new case needs
another fix.

**The decision.** The server keeps what a tap has to say until the tap's work is done, then sends it all
together.

**What players would notice.** The half steps that come from messages arriving one by one stop: a plan closing
into the next step, a war opening or ending, a delay vote closing.

**What gets later.** A move's *new step* arrives a few hundredths of a second later than now, and, when several
people tap without pausing, sometimes much more: the slowest of those measured on the build reached another
player in 1.8s, against 0.4s before ([the figures](#how-long-others-wait)). Its *first* news now waits for its last: in an accepted trade the two
are about 0.7s apart. A chat post sent meanwhile can wait too, for everyone but the player who wrote it.
**The new step's wait includes the player who tapped:** the tap is answered as fast as now, but the old step can
stay up that much longer, with its buttons live. Of the three I tried a second tap on, End Scene was already
disabled, and the server refused Refresh and accepting a trade, with an error line. The same happens today on a
slow connection.

**What it doesn't do.** It fully prevents none of the nine faults fixed lately, because each also has a cause
it doesn't touch. It removes one cause for good, for every step built from now on, and the hand-kept list goes.
It doesn't make a tap quicker either: on the live site a tap that changes the step takes about a second, as now.

**What it costs.** One pull request. Nothing new is stored, and it can be undone.

**The choice was** to build this or leave things as they are, which was reasonable too: today's fixes work. The
owner chose to build it.

## The rule

Each table has one **outbox**, in the server's memory.

- A request that changes the game joins the outbox with the first thing it has to say. What it says is added in
  the order it would have been sent today.
- When no request that joined is still running, the outbox goes out as one message.
- 3 seconds after its first entry it goes out anyway. The page can then draw half a step, as it can today.
- **A request holds the outbox for 3 seconds at most**, counted from when it joins. A stuck request would
  otherwise make every later message at the table wait the full 3 seconds for it, until the request timeout.
  After its 3 seconds it no longer counts, and what it says later goes in order behind a non-empty outbox, or
  straight out. No entry waits more than 3 seconds either.
- **The page's own wait stays at 3 seconds too** (`HAND_OFF_MAX_MS`; settled 2026-12-24, the coordinator's reading,
  put to the owner). The slowest move measured on the build reached another player in 1.8s
  ([the figures](#how-long-others-wait)), so 3 leaves room. A longer wait would leave a stale screen up after a lost
  message; a shorter one would show the blank frame more often. The two limits can stack: a stuck request holds the
  outbox for 3 seconds, and the page may then wait 3 more. Accepted, because it takes a stuck request.
- **A player's chat post, or an edit or delete of one, goes behind whatever is in the outbox.** If the outbox is empty it
  goes straight out. It never keeps the outbox waiting.
- Typing, presence and the drafts of a step being filled in skip the outbox. Each is replaced by the next one,
  and no page keeps them.

**Why one per table.** Moves overlap. If each request kept its own, A could save first and send last, putting
back older news. In a small model that left 10% of very crowded games wrong. A shared outbox keeps today's order.

**What counts as a move at that table.** Plan, roll and asset routes don't carry a table id, but every message
names its table, so a request joins when it first speaks. One that fails before that has nothing to send. One
that says nothing never joins, so it delays nobody and gives nothing away.

**The plan announcer.** `plan_announce.go` sends its news after the route has returned. So the outbox must
close outside it, after the announcer has finished, or that news goes out alone.

**Errors and crashes.** The request leaves the outbox when it ends, whatever ended it. If the whole server dies
the message is lost, and the pages reconnect and read again, as now. A request leaves the hub it joined, not one
looked up again by table, so a hub that died and was replaced keeps a count of its own. If a hub's queue is ever
full, a message cannot be kept, and one lost would be a whole move: the hub drops its pages instead, and they
reconnect and read again.

## Chat order

*Amended 2026-12-22:* a turn scene's in-character post, or one that mentions somebody, changes who
the scene waits on. It is still sent by `SendChat`, and the request then sends the row state as any
move does. It joins the outbox only when it first `Send`s, after the post, so a post holds no outbox
and the feed's order stands. Row states of one game are sent in the order they were read
(`hub/row_order.go`): two quick posts can otherwise send the older list last. The exception is a row
state computed inside a transaction: it is held until commit and sent without that check, since a
held event may be discarded and must not silence another request's.

The page adds a post to the end of the feed without sorting, and after a reconnect it asks only for posts newer
than its last one. So a post that jumps ahead of a waiting log line can leave the feed out of order, or lose the
line. I tried a post in the middle of a slow trade, on a real server with 40ms added to each database trip, and
again with a watcher's socket cut just after the post. *Amended 2026-12-24:* neither is true any more. The page puts
an older post in its place by id, and a catch-up asks from the newest post a list has answered with, not the newest
held (`lib/chat/chatFeed.ts`).

| Build | Out of order (16 runs) | Log lines missing until a reload (the 8 with the socket cut) |
|---|---|---|
| Today | 4 | 0 |
| Outbox, posts skip it | 3 | **4, up to 3 lines each** |
| Outbox, posts go behind it (the rule above) | 3 | 0 |

**What the rule costs.** A post can wait for the rest of the moves in the outbox: 1.7s at worst in that slowed
trial, never more than 3s.

**The poster's own words.** The box clears on Send, and the page shows the post only when its message comes. On
the live site that is already about 0.7s with the words nowhere on screen. The rule could make it up to 3s longer.

- **How often** (worked out, taking half a second for an outbox to stay open): with one move a minute at the
  table, 1 post in 120 waits, for about a quarter of a second. With five players each tapping every 4s, about half
  do.
- **The cure is small, and belongs in the same pull request.** When the request answers, the page keeps a copy of
  the post *beside* the list of posts it holds, and draws it last in the feed. It forgets the copy **once the
  list has held its id, or once a newly loaded live window ends after it**. (Not "while the list lacks it": "Return
  to now" can load only the newest 100 posts, and an older copy would sit at the bottom. The second half is for a
  post sent while reading back, when the list takes no live posts.) The message usually leaves before the answer,
  and then no copy is ever drawn. Putting the copy in the list would
  bring back the lost lines in the table above, because a reconnect would ask only for what follows it. With this
  the poster waits for their own request and nobody else's. Read from the code, not tried. An edit already shows
  from its own answer.
  *Amended 2026-12-27 (owner):* the message is drawn from the tap, not from the answer, in the same place
  ([Your own chat message, from the tap](your-own-chat-message.md)). While the reader is back in history it, and the
  answered copy, are drawn above the message box, not left undrawn.
- **Its tests,** one each: the message before the answer, the answer before the message, a reconnect, "Return to
  now", no copy in the feed while the reader is back in history (it is above the box), a second post sent while the first waits, and no copy
  left at the bottom after "Return to now" loads a window that has moved past the post, whether it was sent from
  the live feed or from history.

**The same fault in the page.** A war's cost waits in the page until the wars are read. When I let the move's log
lines wait with it, a later post passed them there. So the page adds a message's chat lines at once, as today,
and only the rest waits. With that, the order was right.

**What stays.** The runs still out of order are today's fault: a post is saved and sent between a log line's
save and its announcement. Placing posts by id would cure it, and the page does now (the amendment under "Chat order").

## How long others wait

Five players, with 25ms added to each database trip. "Extra" is the wait caused by other people's moves. The
live site's fixed delay is left out of every time on this page unless it says so (next section).

| Five players | Extra, typical | Longest |
|---|---|---|
| tapping without a pause for 15s | 0 | 43ms |
| one accepts a trade (the slowest move), four tap | 15ms | 516ms |
| all leverage within 0.3s | 106ms | 674ms |

The 3 seconds never ran out. With nobody else tapping, waiting for the move's own end added 1 to 31ms.

**Measured on the build** (25ms a trip), from a tap to another player's page, median / longest. The table above is
the trial's; these are worse at the top end, and are the ones to go by.

| | Before | With the outbox |
|---|---|---|
| Chat, normal pace | 189 / 216ms | 192 / 407ms |
| Moves, normal pace | 270 / 335ms | 280 / 431ms |
| Chat, frantic | 187 / 234ms | 299 / 1320ms |
| Moves, frantic | 286 / 416ms | 338 / 1776ms |
| A chat post sent during an accepted trade (median / 90th percentile) | 191 / 216ms | 469 / 886ms |

The first four rows are four players, the moves renames and ready toggles. The last is 64 posts spread across a
trade that took about a second: the longest was 996ms, and no post took longer than its trade, nor did 40 more
with another player also moving (longest 1122ms).

## What the player who taps feels on the live site

Our hosting adds a **fixed delay** of 0.2 to 0.6s to every request, even one that asks the database nothing
([hosting](hosting-and-operations.md); timed again on 15 December). Requests sent together pay it once between
them. A request that waits for another pays it again.

- **A tap today.** Moves that change the step made 18 database trips each (the median of 774 in the trial logs),
  about 0.5s. With the fixed delay, about a second. This step adds 1 to 31ms when nobody else is tapping, and
  more when others are (the figures above: about 50ms typically, 1.4s at worst).
- **This step adds no request, and removes none.** A new scene or the next player's turn is in the message. But
  about 40 kinds of message, most of them inside a plan, only say "this plan changed". The page then asks for the
  plan, and everyone pays the fixed delay again. **The message could carry the plan instead:** what it stores is
  already sent to every player, and the server reads it at the end of the move anyway. A panel with an answer of
  its own, such as a war's or a duel's, would still ask for it. This is a small follow-up, easiest once the outbox
  exists, because reading the plan as it closes keeps the newest one last.
  *Amended 2026-12-28 (built, the owner's go-ahead):* `plan.updated` carries the plan's row, so the page draws a
  plan's new step in the frame that brings its row state. Until then, a step passed between players inside a plan
  was drawn for about a request's time as the new player's, with the old step under it. So a plan row goes to the
  whole table, and nothing hidden may be stored in one. A copy read before a later read was started goes as the id
  alone (`hub/plan_order.go`). A panel's own read still comes after the frame; a war's hold is still read ahead of
  it. *The same day:* a cast's `roll.created` also carries the roll's dice and players, so the roll is drawn in the
  frame that takes the plan's form away; and a duel's three events (stakes, declare, answer) carry the duel as a
  viewer who is nobody may see it, so a bout is drawn with its move. Each duellist's own dice still come from their
  read.
  *Amended 2026-12-30:* the row state of the preparation step carries what the focus player may prepare
  (`plan_eligibility`), for one more database trip. Until then the step was drawn as its heading and Refresh alone
  for about a request's time, and the plans then pushed Refresh down.
- **Could the tap's own answer carry the new step?** Yes, and the player who tapped would stop waiting for other
  people's moves. It saves nothing when nobody else is tapping, because the message already leaves before the
  answer. It also brings an order problem: the two travel separately, so a message sent *before* the tap can land
  *after* its answer and put the old step back for a moment. That is the case that would justify a version
  number. It is sensible with the per-player views below, not before.
- **Not known: whether a message on the open connection pays the fixed delay.** If it doesn't, it usually beats
  the answer, and the idea above is worth little. To measure it without touching a live game: the owner makes an
  empty table on the live site, and a small script connects to it and sends WebSocket *pings*, which our server's
  library answers without the database. Compare that with `/healthz`.

## In the page

The message is applied in one go. If the new step is a war's cost or claim, everything in it but the chat lines
waits for the wars to be read, as that one row state does today. The list in `handOff.ts` is deleted. The scroll
to the top, which hung on that list, moves to "a step that was on screen has gone".

*Amended 2026-12-29:* a payment passed on leaves the row state's kind and war as they were, so the page also
reads when the frame says a war changed, and on every resync. The war's panel takes its war from that read, in
the same frame. A delay vote opens once the wars and the panel's code are in. No frame is drawn while any
frame's read is out: after two quick payments, the first answer can already hold the second. So a payment's new
step waits for a read, and the cap is still 3s. When this was built that read took 24 to 29 database trips for one
war and 56 for two (an estimated 1s on the live site with one war); sam-fletcher/uneasy#668 cuts it to 3.

A page asks for the new form when it connects. An old tab doesn't ask, and gets the same messages one by one,
together at the end.

## Size, and how we'd know

About 130 new lines on the server, one changed line at each of 49 routes, and about 10 fewer lines in the page.
The trial build passed all 24 frame tests in `step_handoff.spec.ts`. With the list switched off and no outbox,
11 of 21 passed.

**It is right if** the frame tests pass with the list deleted, and these new tests pass:

- every route that can send goes through the outbox, or is named as chat, and the outbox closes outside the
  plan announcer;
- a post in the middle of a slow move, and the same with the socket cut, loses nothing.

**It is wrong if** a change reaches nobody, or a new hand-kept list is needed.

**When to build it.** It needn't wait for the work that closes each plan in its move's own transaction. That
changes when the news of a close is made, and the outbox takes news whenever it comes. The two overlap in small
ways, in the plan and roll handlers. Whichever merges second rebases, then runs the frame tests and the integration
suite again. It does start after #514 has merged, which is still changing those frame tests and the war's panel.

**Integration suite.** On the trial build with the chat rule in, and messages sent in the old tabs' form, every
test passed but one: the recorded list of routes, which any new middleware changes. With one message for each move,
the tests that expect separate messages fail, and would need changing.

**Not measured:** production, or a real phone.

**Hidden information.** The message holds exactly what today's messages hold, for the same people.

## How other online turn-based games do this

The usual picture: the server takes one move at a time, sends each player their own complete view with a version
number, and the page draws the newest. I checked it against three frameworks.

- **[boardgame.io](https://github.com/boardgameio/boardgame.io/blob/main/docs/documentation/multiplayer.md) fits.**
  Each game has a [queue](https://github.com/boardgameio/boardgame.io/blob/main/src/server/transport/socketio.ts),
  and a page ignores a view
  [older than its own](https://github.com/boardgameio/boardgame.io/blob/main/src/client/client.ts). It also plays
  a player's own move in their page at once, before the server answers.
- **Board Game Arena doesn't.** It sends
  [named changes](https://tr.doc.boardgamearena.com/Main_game_logic:_yourgamename.game.php), to everyone or to one
  player, when the request ends. The complete view is for loading the page. **That is close to this proposal.**
  The pages I read don't say whether moves queue.
- **[Unity's Cloud Code](https://docs.unity.com/en-us/cloud-code/cloudbehaviours/per-player-state-views)** builds
  each player's view on the server, with one function for each hidden part.

| Part | What it would end here | In the way today | Cost |
|---|---|---|---|
| **One move at a time** | two taps both passing a check, or undoing each other | moves make too many database trips | the fifth of five taps waits for the other four |
| **A whole view for each player** | half steps, and the page asking again after a message | the table sends everyone the same message; each panel asks for its own data | one set of reads a move, then a filter for each player |
| **A version number** | older news drawn over newer | nothing to number: a message is a change, not a view | almost nothing, with both parts above; a lot without them |

**Together they are cheaper than one by one.**

- **If moves queue, the number is nearly free.** Each move locks the table's row anyway, and can raise the number
  in the same trip. The costs I counted against a number are the queue's.
- **The number is simplest with whole views.** A page can skip an old view, because the newer one holds
  everything. It can't skip an old *change*, which was the first fault the review found in my numbered design.
  Numbered changes can work (boardgame.io has them too), if the page reads again when it finds a gap.
- **The queue is dear because of our trips times the hosting.** I measured 1.4s at worst, for five moves of 8
  statements at 25ms a trip. Half the trips would halve it. A database beside the server, at about 1ms a trip,
  would cut it to under 0.1s. The fixed delay isn't in it: requests sent together pay that side by side. So either
  fewer trips or better hosting would change the answer.
- **The agreed single-save work doesn't cut trips.** Inside one transaction, reads that ran side by side take
  turns, unless they go as one batch, as the row state's now do (`dbgen.RowStateReads`). But it does make moves
  on the same *plan* take turns, which is where double taps did harm.

**Secrets.** I rejected sending the whole table because one missed filter shows a secret. That was half the story:
about ten of our answers already differ by player, each with its own filter, and each can be missed too. What
matters is which way a mistake falls.

- **Take the secrets out of everything** (boardgame.io's ready-made filter): a new field nobody thought about is
  *shown*, to every page, on every move. Riskier than today.
- **Build each view from named parts** (Unity's way): a forgotten field is *missing*, and someone notices. One
  test can check every seat. Safer than ten filters, I think.

**Where that leaves us** (my judgement).

- **Worth heading for:** a view for each player, of the current step only, sent in the message. The version number
  comes with it, once a view can also arrive in a tap's answer or a reconnect.
- **Not now:** one move at a time for the whole table. Cut the trips first, and keep the turns for each plan.
- **This step is a step that way, and my recommendation stands.** The outbox gives the server the one moment, after
  a move ends, to build the views. We'd later discard the small part of the page that applies a list of changes,
  and, if the whole table ever took turns, the waiting for overlapping moves.

**The whole way** is roughly 30 to 50 pull requests. That is a guess from counts: 120 routes that change a game,
100 kinds of message, 42 questions the page can ask, 12 plan types with their own panels. Moving just the plan
routes to a lock is already planned as six. It isn't worth setting out to do, because most of the gain is in the
step.

**What this rests on.** *Measured:* the trips and times (on a laptop, 25ms added to a trip) and the fixed delay (on
the live site). *Read:* what the frameworks do, and our counts. *Worked out:* the 0.1s. *Judgement:* which filter
is safer, what is worth doing, and the size.

## The likely next step, not being decided

**One read of the step.** The page fills a step in by asking several questions, and the game can change between
the answers. One read, from a single moment in the database, would end that. In a trial it did, but it isn't
ready. It must first show:

- **Who should do the reading.** In the trial the page asked again whenever news arrived. On the live site that
  adds about 1s to news that needs no question today. Better that the server reads as the outbox closes, and sends
  each player their view. Not tried.
- **That a new step can't be put off.** In the review's model of the asking version, with five players tapping
  every 2 to 6s and reads of 1 to 2s, a step typically took 7.4s, and 61s at worst. With the fixed delay, our reads
  *are* 1 to 2s, so that is the ordinary case. Drawing each answer and then asking again took 2.2s and 4.0s.
- **That it is no slower than today.** Reading in bundles took about 60ms on a quiet turn, but is unmeasured with a
  war's costs and the extra questions 11 plan types ask.
- **Its real size.** The code that works out who acts asks as it goes, and would have to be restructured.

| A page that reconnects | Quiet turn | War's cost due | With 0.5s of fixed delay a request |
|---|---|---|---|
| today, two requests in a row | 227ms | 981ms | about 1.2s and 2.0s |
| one read, a question at a time | 526ms | 1,418ms | about 1.0s and 1.9s |

**The war in its own message** is a smaller idea, not tried: the server would build the war once a move and send
it, ticketed as a plan's row is (`hub/plan_order.go`), in place of a read from every page.

## Which of the nine faults they would have prevented

| PR | Fault | This step | With one read of the step |
|---|---|---|---|
| #494 | Own tap blanks the play area | part | yes |
| #500 | Chat answer for a window the player left | no | no |
| #505 | Late asset list or cast answer undoes the roll | no | part, if the roll is in the read (not tried) |
| #506 | War opens, or a delay vote closes, in pieces | part | yes |
| #509 | Five more lists; a failed read empties one | no | no |
| #510 | Join pick lost; an old panel read beats the page's war | no | part (not tried) |
| #514 | A war's last take draws its area bare | part | yes |
| #518 | Two reconnect reads land in the wrong order | no | part (not tried) |
| #519 | Some panels never read again after a reconnect | no | part: the wars |

## Rejected, or left for later

- **Numbering every message**, so the page knows which is newer. Open it only if order faults keep coming after
  the next step. The review's findings for any such design: a part waiting for move 7 can take move 8's small
  change and lose 7 for good; "same number, read nothing" can leave a page stale after a deploy; a table's hub
  goes when its last page leaves, and a number kept there with it; plan, roll and asset routes carry no table
  id, and chat posts mustn't count; a message without its values shows that a silent move overlapped; a tap that
  waits for its number waits 3s on a dead connection.
- **A number in the database, by itself.** It adds a trip to each move, makes every move queue for one row, and
  in a test it deadlocked with the turn-end lock. With a queue and whole views it would be different (above).
- **Relying on the agreed single save for each plan move.** It goes on alongside, but doesn't replace this: a
  war's delay vote is already one save, and its frame tests still failed without the outbox.
- **The server pushes the whole table.** Too much to send and to move over at once. A view of the step for each
  player is the part worth having (above).
