# The chat feed

One chronology, no threads. What each thing in it looks like is decided by what it
*is* (the [shared recipes](recipes.md) supply the pieces); the files are
`components/ChatPanel.svelte` and, beside it, `components/chat/`; what they keep is in
`lib/chat/chat*State.svelte.ts`.

- **Dividers are centred, in three weights** (`chat/FeedDivider.svelte`). The day
  ("Yesterday") is faint and 12px. Where the new messages start is main parchment,
  and its words carry the count ("4 new"), because the Chat tab shows no number.
  A row boundary is deep gold at 14px, the game's own colour. It is the weight of
  every boundary post (`SEVERITY.BOUNDARY`): a row or a phase beginning, a Prologue
  round after the first ("Round 2"), the Shake-Up's banners. Centring is only for
  boundaries; nothing a player said is ever centred.
- **A message** is a byline over a full-width body. The byline is the one place it
  spends player colour, with that player's shape (12px, the floor) beside the name.
  A character wears its owning retinue's colour and shape. In a scene the story is
  the point, so a peer's name is italic in its owner's full colour, and table-talk
  is the aside: a 12px name in a 35% tint of the speaker's colour, and words at 14px
  in secondary text. Outside a scene table-talk is the conversation again, in full
  colour and size. Neither has a ground behind it: a ground would be a box around
  something nobody touches.
- **A log line** is 14px secondary text behind a 16px family mark (`LogMark`),
  centred on the row. Important lines are deep gold, with no rule beside them (a
  rule would collide with a span's own); minor ones are faint. **War's lines wear
  the barbute in war red** in place of the flag (`markForCode` sends `plan.make_war`
  to the `war` family), and a Make War plan's header does too. **A demand's own lines wear its red hand
  the same way** (`plan.make_demands`, which includes its leverage and re-aim lines inside the target plan's
  block, and a Make Demands header; a stand-in's step on another plan keeps that plan's mark: the coordinator's reading, see [A demand on someone else's
  plan](../../decisions/screen-anatomy/a-demand-on-someone-elses-plan.md)). **An asset line
  wears its asset's type icon**, and a take, break or leverage colours its mark, as a torn
  note's sheet is red (see [Log marks](log-marks.md)).
- **A roll's line keeps its result back until you've seen the dice** ([The roll's sheet](../../decisions/screen-anatomy/the-rolls-sheet.md);
  `lib/roll/rollLine.ts` has the words, `lib/roll/rollsSeen.svelte.ts` who has seen what). It says "alice rolled
  five dice against difficulty 4." until then, and the result after. Seen or not, a secondary "See the
  dice" button sits under it, in line with the words, and opens the roll's sheet (owner, 2026-12-28).
  It has `--space-3` under it, more than the gap over it, so that in a run of log lines it reads as its
  own line's and not the next one's. The sheet hands focus back to it when it closes. The button is
  there before the list of seen rolls has answered, so that answer doesn't change the line's height.
  The rest of the line is a log line's: a tap shows its time, and its words can be selected. The height
  can still change after the line is drawn, where a long name wraps the kept-back words and not the
  result: a reader at the foot stays there, and one who has scrolled up keeps their place, held by the
  foot of the post at the top of their view, so where that post is the roll's line, its button and what
  is under it stay still. A jump from the Public Record still in flight is left to itself. The button's
  accessible description is its line's words, since several say "See the dice". A duel's roll, and a
  roll with no plan, are log lines like any other.
- **A row's time is a floating chip** (owner, 2026-12-12): every log line, ranking headline and
  message, on every device, shown on hover or tap. It is raised over the row's top-right edge,
  wholly above the row, so it takes no room, moves no word and covers none of its own row's (it may
  cover the end of the row above). One recipe, `.time-chip` in `chat/timeChip.css`: the raised fill,
  a `--color-border` hairline, fully round, 24px high, faint 12px, no shadow. A message's chip also
  holds its "⋯". Hidden, it is clipped to nothing (not `display: none`), so it can't be pressed but
  Tab reaches the "⋯". On a mouse it stays 300ms after the pointer leaves, so a move to the "⋯"
  through the row above gets there. A tap on a row at the feed's top edge moves the feed just
  enough to show the chip.
- **A plan's resolution, and a scene, fold** (`chat/SpanHeader.svelte`): one header
  row, the only part drawn as a control (a `tapRow.css` disclosure row with a caret), and its
  lines indented behind a thin `--color-border` rule, never a card. Open, the
  line under the header moves to the foot of the span. The header
  carries the family mark, the name, the preparer's shape (plans only), a status
  word and the caret. The status word is "Resolving" while it runs; once it ends,
  Make (green) or Mar (red), or "Fell through" / "No effect" in plain text; Make War
  and Clandestinely Liaise show none, since the book gives them neither
  (`#lib/chat/chatView.ts`). The plan's closing sentence stays under the rule even when
  the span is folded, so a shut span still says what comes next. A folded span with
  something unread carries the blue dot, on the name's corner. A scene in progress is locked open: its
  header is disabled, says "Live" and has no caret.
- **A Prologue claim is one row** (`chat/ClaimRow.svelte`, read from the claim's posts by
  `lib/chat/prologueClaim.ts`; [The Prologue's chat](../../decisions/the-prologues-chat.md)). A
  `tapRow.css` disclosure row, 44px over a hairline: the player's shape and name, the tile's glyph
  and name in deep gold, "2 made, 1 taken" in secondary 14px, the caret. A long name sends the tile
  to a second line; two claims in a row touch. It opens **only by a tap**, carries **no blue dot**
  and shows no time. The "N new" divider goes above it, never inside it; a jump to a post inside it
  lands on the row and leaves it shut; and a post inside counts as seen when the row does. Open, its
  lines sit behind a span's thin rule at 14px, each with its own time chip: the law's, rumor's or
  title note's first, then the tile's asset, assets made from cards, assets taken, and no other
  asset. A note is its own line under its asset, behind the small note sheet, with no quotation
  marks. **Colour says how an asset came:** gold from the tile, main text for one made from a card,
  blue for a take, beside its word "Took". For a screen reader, each line and note starts with words
  that aren't drawn ("Law:", "Holding, from the tile:", "Note:"): the marks are hidden from it. A
  window that starts mid-claim draws those lines as log lines until the older page brings the first;
  a slice of history that **ends** on a claim draws it as log lines too, since it may go on and only
  "Return to now" loads the rest.
- **Header and composer.** The header is one line: the Hide edits switch
  on the left (it hides the Trace tier, which is edits to existing text and
  no-op notices) and Tones on the right, each half the width. Tones is a
  mark, the word, the bare count of set tones and a › (the same row as Laws
  and Rumors in the closing recap), because it opens a sheet. There is no heading
  on a phone (the tab names the pane) and the column's name comes first in
  columns. The composer is one line, 44px, the height of Send: a box that grows with
  its text to five lines and then scrolls, with an @ inside its right edge (a 44px tap
  area, secondary text), announced as "Ping someone or name an asset". Beside it is Send, a 44px square with a paper-plane mark, the
  house main button (deep gold, greyed out until there is text, so it never spends
  the deep gold on nothing). Above them is the speaker's name, with no label, only
  **when there is a voice to choose**: its accessible name still says "Speaking as".
  The keyboard opens only when the box is tapped: nothing here ever calls `focus()`
  on arrival.
- **A peer's words in the box are framed in grey, and a picked name is plain text in the box.**
  Says draws a grey “ before your words and a grey ” right after the last one (a grey
  “…” while empty, none once you type your own); Does opens with the peer's name in
  grey. The frame is a transparent textarea over a copy of the same text in a layer
  with the same font, padding and wrapping (`.ghost`), and the textarea's `text-indent`
  is the opening mark's measured width. A picked @name or #name is plain text in the box and
  becomes its id token only on send (`chatMentions.ts`); the feed draws a token as the
  current name (`MentionedText`), never as HTML. Punctuation or an apostrophe typed right
  after a pick takes the space the pick added.
- **The list over the box has two tabs** (`chat/MentionMenu`; DECISIONS
  [Naming an asset in chat](../../decisions/naming-an-asset-in-chat.md)): "Ping a peer" ("Ping a
  player" as yourself) with an @, "Name an asset" with a #, each 44px; the open one is bright gold
  with a 2px line under it, and the rows scroll below. A tap swaps the symbol in the box and keeps
  the letters and the keyboard. The tabs stand in the old list's heading's place, which stays only
  while there is nothing to name (the lobby: a main character nobody has named isn't listed). Asset
  rows are 44px: the owner's shape, the type's icon, the name in
  italics (a long one wraps), under grey headings that are never options; a destroyed one shows
  only once something is typed, faint, marked "destroyed", and can be picked. A tab with no match
  says so in a faint line while the other has one, and Enter then does nothing. The layer is held
  to the room above the field, and where the feed itself is too short it leaves the feed.
- **A named asset is its name and no more.** In a sent message it is `AssetName` with its card:
  italic, in the colour of the words around it, with no @, no # and no owner's colour, so it never
  reads as a ping. Copied text has the bare name; the edit field shows "#Name" again.
- **Your own message is on screen from the tap** (DECISIONS,
  [Your own chat message, from the tap](../../decisions/your-own-chat-message.md)). The queue of
  unsent messages is `lib/chat/chatOutbox.ts`; `lib/chat/chatUnsent.ts` turns each into a stand-in post that
  the feed draws after the list and never in it, so the byline, a Says' quotes, a Does sentence,
  grouping and a running scene's indent are the message's own. Ones on their way come first, then
  failed ones, each as tapped, so nothing moves when one settles. A stand-in has no
  `data-post-id` (nothing counts it as read or new), no time and no "⋯" while on its way, and a tap
  does nothing. **The words are one step quieter until the server has them:**
  `--color-text-secondary`, and `--color-text-faint` for table talk in a scene; never opacity.
  A span holding one is never folded, and its header does nothing meanwhile; one you had folded
  opens for your send and stays open. The box empties at the tap and Send never waits.
  - **"Sending…"** takes the writing line 3s after the tap. That line is a full line tall whether
    or not it says anything, and never names you.
  - **A failed one has a row under it** (`chat/UnsentRow`): the reason in the error style and one
    `secondary` button, 44px high. Messages stuck in this visit share one row under the last; each
    from an earlier visit, and each refused, has its own. A tap, a long-press or the "⋯" opens
    `chat/UnsentSheet` ("Your message · not sent"), and the Chat tab and column name wear the red
    badge until it is dealt with.
  - **In a history window** the unsent, and any copy the list lacks, sit in a short list of their
    own above the message box.
- **A message has a sheet, and your own can be edited in place and deleted** (owner, 2026-12-05 and 2026-12-23).
  A long-press (about 500ms, still within 10px; touch and pen only) on a player message
  opens `chat/MessageSheet`, the house sheet (`RetinueSheet`); a mouse and a keyboard reach
  the same sheet by the "⋯" in the message's time chip (its 44px tap area reaches up from the
  chip), seen on hover or keyboard focus and never on a touch screen. Its title is "Your message · 9:40" or the speaker's
  name, then the message as drawn, then Edit, Copy text, Unread from here and Delete, each a
  44px row. Edit and Delete are on your own messages while the rules allow (`messageRights` in
  `lib/chat/chatEdit`, offering what the server will accept): both until the next row begins, and
  after that Edit on your latest only. When one is missing from your own message a faint line
  under the rows says why, in the refusal's words: a new row has started, or, for a message
  from before windows were recorded, that it is from before this could be done. In a history
  slice, which may not hold your latest, the line is only ever about deleting, which is always
  true there. **Delete asks
  once, inside the sheet:** the rows give way to a question and a `.step-actions` row, Delete
  and Cancel. `-webkit-touch-callout: none` stops the browser's own menu,
  text selection is off only while a touch is held (`data-pressing`), and the tap that
  ends a long-press is swallowed so it can't also toggle the time (`lib/sheets/longPress.ts`).
  **Editing happens on the message**: it becomes the box's own field (`chat/ComposerField`,
  shared with the message box, so the list and a peer's grey Says / Does frame work in
  it) under a small "EDITING" label, with Cancel (the secondary look) and Save (the main
  one); ↑ in an empty box starts it, Enter saves, Escape cancels. The persona is never
  shown as a choice. "(edited)" follows the words, faint and 12px, for everyone.
  **Unread from here** assigns the marker the rewind route returns and holds the feed's
  own read reports. Only the reader ends the hold: a scroll of more than 120px from where
  they were, a jump from the Public Record, or leaving the pane (the Chat tab's `visible`
  going false). The app's own scrolls (following a new post, a send, loading older posts)
  move the reference point by what they scroll, so a new message never ends it.
- **A deleted message is one faint line, "alice deleted a message"** (owner, 2026-12-23), at
  `--text-label`: no byline or persona, no "(edited)", no "mentions you", no time chip and no
  sheet, and "Hide edits" never hides it. It ends a speaker's run, so the next message shows who
  spoke. It is not news: not unread, not counted in "N new below" or a scene's "N messages". A
  sheet or an edit open on a message deleted from another tab closes, and the saved words go. ↑
  in an empty box does nothing when your newest message is deleted.
- **The blue dot on Chat clears once the new messages have been on screen.** Opening
  the chat with unread lands on the "N new" divider (a quarter of the way down), not
  at the bottom, so the reader starts where the new messages start. The
  read marker moves two seconds after the pane is on screen, the window is visible
  and the reader is within 150px of the newest line, and it moves only as far as the
  newest post that was on screen when that was decided. Leaving the pane (a tab
  switch, navigating away) sends a report already pending and nothing else: it never
  marks an unread run as read. The tab and the column name both read the marker, so
  they clear together.
- **The chat keeps one value for "has this been seen?": the newest post whose foot has been
  on screen.** The read report goes up to it (never to the newest post, which may be below the
  fold), the "N new below" chip counts what is newer, and the feed follows the tail only while
  nothing is newer and the reader is within 150px of the foot. A post nobody can see drawn (an
  edit "Hide edits" hides, one inside a folded scene or plan or a shut claim) neither blocks it nor counts as
  unseen: it is seen when the post drawn before it is, as the folded group's header is. A post
  taller than the feed counts once its foot is reached. The run of unread posts the feed first
  landed on is the divider's "N new", not the chip's: the chip is for what arrives after. Scrolling
  towards the foot, to within 150px of it, with a post below that has not been seen carries the
  feed the rest of the way, so it is on screen when it is marked read; a scroll away from the foot
  never does. The chip, tapped, writes the foot and then looks again: a feed that has come to fit
  whole (the keyboard closed, the phone turned) has nowhere to scroll, so no scroll event would
  say what is on screen. A pane that is not shown is still laid out, so posts followed there count
  as seen, as they always did.
- **A jump from the Public Record puts its post on screen, and the feed stops following the tail
  until the jump has settled.** Whatever the reader was doing (following new posts, scrolled up),
  and whether the post was loaded or the jump fetched a window around it, the post ends in view
  (`chat_jump_lands.spec.ts` waits for the scroll to settle and asserts the post is inside the
  feed, which `toBeVisible()` does not). While the jump scrolls the feed is not "near the bottom"
  however the first stretch of a jump from the foot reads: a post that arrives meanwhile is not
  followed, which would cancel the jump. When the scroll has settled (`scrollend`, or 1.2s)
  nothing scrolls the reader: where the jump or their own hand left them is where they stay.
  Near the foot with everything seen they follow the tail again from the next post on; near it
  with a post below the fold they have not seen, they do not, and it waits under them with its
  chip, unread, until they go down to it. A send, the chip and Return to now end the jump's claim
  on the feed: an older page that lands after them does not scroll back to its post. Return to
  now, tapped while a jump is still scrolling, writes its scroll a frame after cancelling the
  jump's: Chrome lets a smooth scroll take one more step after a write made in the same frame.
  Older posts that land mid-jump scroll to the post again, and hold the reader's place by how far
  the post under them moved, never by the feed's whole height.
- **The Tones sheet has two shapes.** Before the Main Event it is the grid of tiles
  you set tones on. Once tones lock it lists only the topics someone set, grouped
  Include, Avoid detail, Never (a swatch and a word each), with one line counting
  the rest (`#lib/tones/toneGroups.ts`).
- **Each player keeps their own setting, and the tile shows the strictest.** A tile
  someone else holds above your own setting (the floor, everyone else's strictest,
  isn't No opinion and is stricter than yours) wears the floor arrow in its top
  corner; your own tiles, ties and ones you've raised above someone's lower
  setting carry none. The key gains a
  line under the swatches (the arrow on a grey chip, "Someone raised it · you can
  only raise further"), and the swatches are joined by `›`. A tap that finds
  nothing higher (someone else's Never over yours) wiggles the tile and lights
  that line for a moment, with no sentence; reduced motion keeps the light and
  drops the wiggle. Two Nevers are a tie: a tap clears yours and the arrow
  appears, so the next tap wiggles.
  The wording and the mark are the owner's (DECISIONS, "Shared tones").
