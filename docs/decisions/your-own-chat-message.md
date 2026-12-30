# Your own chat message, from the tap

Ruled by the owner on 2026-12-27 (yes to all seven questions) on [the board's canvas](https://claude.ai/artifact/GNw8DRGhpimF9iHe2ZuRts), page `p1`. **Built 2026-12-27:** the queue is `frontend/src/lib/chat/chatOutbox.ts`, and [the chat feed's page](../style/components/chat-feed.md) says how it is drawn. Before it, a sent message was nowhere on screen until the server's news of it arrived, about 0.7 s on the live site (`OM1-00`; the figure is ADR-010's), and a failure was reported at the message box. Where the page keeps the copy is [ADR-010](adr-010-one-message-per-move.md)'s: beside the feed's list, never in it.

- **Your message is in the feed from the tap, its words one shade quieter until the server has it** (`OM1-10`, `OM1-11`). Main text becomes secondary; table talk in a scene, already secondary, becomes faint. The name, its shape and an @name keep their colours. When the server has it the words take their full colour in one step, and nothing moves. **The rule:** the quiet shade means "only you can see this so far", so a failed message wears it too. Rejected:
  - two shades quieter (`OM1-12`): it reads as a timestamp;
  - half see-through (`OM1-13`): main text falls to 4.4:1 and table talk to 3.2:1, under the 4.5 floor;
  - a clock after the words, WhatsApp's way (`OM1-14`): a clock here means "the game is waiting on this player";
  - no mark (`OM1-15`): an unsaved message looks saved.
- **After 3 seconds, "Sending…" shows under the feed,** on the line that says "bob is writing…" (`OM1-20`, `OM1-21`). One line covers every message on its way. That line stops showing your own name to you while you type. Rejected: "(sending…)" after the words (`OM1-22`), which can wrap onto a new line and make the feed jump.
- **A failure shows on the message: "Not sent." with Send again beside it** (`OM1-30`). Tapping the message opens its sheet with the rest: Send again, Put back in the message box, Copy text, Delete (`OM1-33`). The message box is left alone, so new words in it are safe (`OM1-31`). Several failures share one line under the last of them, "3 messages not sent." (`OM1-32`). Rejected:
  - three buttons on the message (`OM1-35`): bulky when several fail;
  - words only, tap for options (`OM1-36`, close to Apple's way): sending again takes an extra tap;
  - a notice at the box (`OM1-37`, close to what was built before): it sits apart from the message it is about.
- **A message the game refuses says why, and its button is Edit,** which puts the words back in the box (`OM1-43`: the scene ended, so the character can't speak). Sending it again would only be refused again.
- **The app tries again by itself for about 20 seconds before it shows a failure.** It covers a phone that loses signal for a moment, and can't post twice, because every try of the unchanged message carries the same request id. Rejected: trying for ever, since a line could arrive an hour later in a different scene.
- **When the app can't tell whether it was saved, the line says the message may not have been sent** (`OM1-41`). That is when a try got no answer, or an error that didn't come from the game itself, such as the host's during a deploy. The notice clears by itself if the message turns up. Delete then warns that it may already have reached the table, and that it can be deleted there if so (`OM1-42`). Rejected: "Not sent." for every failure (`OM1-40`), which could be false.
- **Messages are sent one at a time, in the order they were written.** If one can't get through, the later ones wait behind it, and, within the same visit, the next tap on Send sends what got stuck first, in order. A refused message holds up nothing. The cost: three quick messages take about 2 seconds to reach everyone, not 0.7. Rejected: all at once, where a reply could land before the line it follows.
- **After a reload, each unsent message waits for its own Send again** (owner, 2026-12-27, asked separately: "Same visit only. Unsent messages go first, in order. After a reload, each waits for its own Send again."). New messages go without waiting for it. A line that failed on Monday should not land in Thursday's scene because the player typed "hi all". Rejected: always sending the unsent ones first (old lines land in the wrong scene); never (a reply could land before the line it follows).
- **While a message is on its way, tapping it does nothing, and nothing says so** (`OM1-50`). It has no "⋯", no edit and no ping yet, usually for under a second. Rejected: a "Sending…" chip where its time will be (`OM1-51`).
- **If it fails after you leave Chat, the Chat tab wears the red badge** (`OM1-52`), by the test in [Marks](screen-anatomy/marks.md): only acting clears it.
- **Unsent messages are kept on the device,** so closing the page loses nothing.

**The design session's reading, not put to the owner:**

- An unsent message stays at the foot of the feed, under anything newer. It has no place in the chronology yet, so "the feed never reorders" stands.
- Sending while reading history goes to the newest messages at the tap, since the unsent copy is drawn only there. If they can't be loaded, the unsent message shows above the box instead.
- "Put back in the message box" with words already in the box puts the unsent words first, then a line break, then the new ones.
- When the message may already be saved, "Put back" asks first, as Delete does: "Put this back in the message box? It may already have reached the table. If it did, sending it again after a change will post it twice." Changed words are a new message, so the request id no longer guards them.
- After a reload, a message that was still on its way shows as perhaps not sent, since nobody can tell.

**The coordinator's reading, not put to the owner:**

- A phone can keep a page in memory for days without a reload, so a visit also ends when the page has been hidden for more than an hour, the hour that "used the table" already means for reminders ([Notifications](notifications.md)).
- Messages left from an earlier visit are not grouped under one "3 messages not sent." line. Each has its own row and button, since each waits for its own tap.
- Only the game's own refusal proves a message wasn't saved. **Every server error is uncertain, the game's own included** (the ruled bullet above names errors from outside the game), since it can save a message and lose the confirmation. A refusal that came without the game's words, such as a proxy's "too many requests", is uncertain too. To keep "Not sent." true where it can be, the app makes no try while the phone says it is offline.
- A refusal settles the doubt about earlier tries: the game looks for the message's id before anything else about the board, so had one been saved it would have answered with it. The line then reads "Not sent.", and Edit doesn't ask first. A refusal for being signed out or having no seat comes before that look, so it settles nothing. A second tab still trying the same message can bring the doubt back, and then the row says "This may not have been sent." and Edit asks.
- A message put back in the box unchanged is still the same message: if it may have been saved, it stays so, even if the next send makes no try.
- A message is sent under the seat that wrote it: the page says which seat, and the server refuses it if someone else has since signed in on that browser. A tab left open from before this says none, and is taken as before.
- A message still on its way is drawn above any that have failed: it will land there when the server has it, so nothing moves. A failed one stays at the foot.
- A refused message's sheet offers no Send again, for the reason its button is Edit.
- Put back and Edit into an empty box make the box what it was for that message: they change who you are speaking as, and Says or Does. If that character can no longer speak, the words go in under whoever is selected.
- After a reload the page knows a message was saved only once it has loaded it. One with more than a page of posts after it reads as perhaps not sent until the player scrolls back to it or sends it again, which posts nothing new.

**Other apps, checked 2026-12-27.** WhatsApp's help describes a clock on a message not yet sent. Apple's describes a red mark, "Not Delivered" and Try Again. Discord was seen only through search summaries of user posts: a failed message turns red, which a colour-blind user missed, and sending again can post twice. None was tried by hand.
