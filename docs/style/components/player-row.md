# State channels on a player row

Wherever the app draws a player — the table page's player row,
`TableRoster` (lobby seats, ready roster, retinue tallies), the profile's rows —
each fact gets **one** channel, and it is the same channel on every surface:

| fact | channel |
|---|---|
| **identity** | the player's shape and their name in their colour; the current player always reads **You** |
| **waiting on** | the clock mark: bright gold on you (`tone="you"`), secondary on anyone else. On the table page's player row only, another player who has muted reminders shows a struck bell in its place |
| **at risk** | the red badge on your own chip's corner, with no number (the count is in the retinue). Other players' chips carry none |
| **ready / not ready** | words in the row's trailing slot, never colour |

There is no gold border, no glow and no ring: the clock is the one way to say the
game is waiting on someone, with one exception. **On another player's chip in the
table page's player row, a struck bell (16px, the clock's secondary grey) takes the
clock's place while they have the table, or every table, muted** (owner, 2026-12-25; [Quieter
reminders](../../decisions/quieter-reminders.md)). It appears only where a clock
would, so it says both things, and the chip's label says "reminders muted". Your own
chip keeps its gold clock while you are muted, and `TableRoster`, `TokenPips` and the
profile's rows keep the clock. Why only your own clock is gold, and where the clock
appears: the rulings [The header](../../decisions/screen-anatomy/the-header.md) and
[Marks](../../decisions/screen-anatomy/marks.md). A player's colour only ever
identifies that player; a selection and "you" are shown some other way
([Colour](../../decisions/screen-anatomy/colour.md)).

**Online presence is not drawn on a player row** (owner, 2026-08-16; the reason
is in the header comment of [`TableRoster.svelte`](../../../frontend/src/lib/components/shared/TableRoster.svelte)).
A screen reader still hears it in a lobby seat's state words, and `RetinueView`
shows it **with a word beside it**. If it comes back to the rows, it comes back as
words ("last seen 2 days ago"), never a dot or a second colour.

**At-risk is red ink** on an asset card's count and caret and on the open card's
"Add a marginalia" line (it has no box now), and a red rim + red-300 ink where it is a box, as on
the closing stage's checklist row. On an asset card it is red on **your own** assets only, in the retinue and in
every picker (ruled 2026-12-02): you can't add a note to someone else's card, so red there is a warning you can't act on.
The screen player decides whose cards are theirs: the owner must equal `viewerID` (a watcher's copy
passes the copied player, so the copy shows that player's red). On the player row it is the
red badge (`CornerMark tone="act"`, `--color-danger`) on **your own** chip only: a
notification is about you, and nobody else can act on it from there. The retinue is
where the count lives, because it is where a player can act on it.

**Marks: a red badge for what needs you, a blue dot for what's new.** The
ruling, its test (does looking clear it, or only acting?) and what lost:
[Marks](../../decisions/screen-anatomy/marks.md). As built:

| mark | colour | means | where |
|---|---|---|---|
| **red badge** | `--color-danger` | something behind this door needs you to act; it stays until you do | Play's tab and column name while it is your move; your own player chip while one of your assets is needlessly at risk; Chat's tab and column name, in the blue dot's place, while an unread message pings you (owner, 2026-12-05; `panes.ts` `paneMarksFor`, `chatFeed.ts` `hasUnreadMention`). A ping's is the one that clears on reading rather than on acting: you can't act on a ping, only read it. Chat also wears it while a message of yours did not get through, until you deal with that message. The ping itself is marked on the message, always, and adds nothing to the header's waiting marks |
| **blue dot** | `--color-highlight` | something is new since you looked; it clears when you look | the Chat and Public Record tabs and column names, the Laws and Rumors sub-tabs, a shut chat span (never a shut Prologue claim), the Tones row in the chat header, a law or rumor you haven't seen, a profile row with unread chat, a player chip whose retinue changed, the mark that changed on a shut asset card in a retinue, a new line in an open one |

**The Tones row's dot is the one dot that does not roll up.** It
lights on the header row's label when someone changes a tone (a tile cycled, or a
topic added) and clears when the player opens the Tones sheet; a change made while
the sheet is open leaves nothing behind, and a player's own change never lights their
own dot. It stays on its row, off the Chat tab and column name (their dot means new
messages only), so on a phone it is seen only while the Chat pane is open. Only the
header row wears it, not the lobby's "Adjust the tone of the game" row or the closing
stage's "Tones: last chance" row, and the lock at the Main Event does not light it. It
says "something changed", never who or what: migration 068's marker is a bare counter
in the private marker table. The ruling, with its limits and reasons: [Public Record
and Chat](../../decisions/screen-anatomy/public-record-and-chat.md), "The Tones row in
the chat header carries the blue dot".

**The changed-asset dot has three layers** (owner, 2026-12-05; `#lib/assets/assetNews`). It lights
for a note added, a note torn (the tear that destroys the asset included), a secret the
viewer can newly read, and an asset newly in a retinue; not for edits, and never for the
viewer's own change. (1) The **chip** of whichever retinue now holds the asset, in the
corner where the red badge sits on your own; opening the retinue clears it. (2) On the
**shut card**, the small dot on the mark that changed: the type glyph for an asset new to
the retinue (its notes then carry none of their own), the open eye for a learned secret,
the note count for a note added or torn; opening the card clears them. (3) On **that
opening only**, each new line wears the inline dot at its end. Retinues only: a card in a
picker never wears it (`AssetCardSelectable`'s `newMarks` and `newNoteIDs` are opt-in, and
only `RetinueView` passes them). Changes before the Main Event light nothing.

On a door's **label** (a tab, a column name, a sub-tab, a chip, a shut chat span) both
are the same drawing on the label's top-right corner: the corner dot the
[Marks](../../decisions/screen-anatomy/marks.md) ruling drew, from one component (`CornerMark`, which `NewDot corner` wraps), so the
placement can't drift between the chip, the tabs and the sub-tabs. It adds no width.
**Beside words, or on an entry that is itself new**, the blue dot stays inline (8px,
`NewDot`), **at the end of what is new, at the right of its first line, never before it**
(owner, 2026-12-05). **The test:** cover the dots; no text has moved. The profile's
"● 4 unread" is the exception: there the dot leads the words that say it. Where the new
thing has a **mark** of its own, the dot goes on the mark instead, as a smaller corner dot
(8px, `NewDot corner small`, ringed in `--corner-ring`, the surface under it): a shut asset
card's type glyph, open eye or note count. The two never fall on the same door: on your
own chip, where both can apply, the red badge shows. The clock is drawn on chips,
rosters and the profile, never on the Play tab.

**Player colours**, how they are spent and what grey means: see
[Colour](../colour.md), "Player colours".
