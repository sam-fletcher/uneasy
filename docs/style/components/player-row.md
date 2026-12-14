# State channels on a player row

Wherever the app draws a player — the table page's player row,
`TableRoster` (lobby seats, ready roster, retinue tallies), the profile's rows —
each fact gets **one** channel, and it is the same channel on every surface:

| fact | channel |
|---|---|
| **identity** | the player's shape and their name in their colour; the current player always reads **You** |
| **waiting on** | the clock mark: bright gold on you (`tone="you"`), secondary on anyone else |
| **at risk** | the red badge on your own chip's corner, with no number (the count is in the retinue). Other players' chips carry none |
| **ready / not ready** | words in the row's trailing slot, never colour |

There is no gold border, no glow and no ring: the clock is the one way to say the
game is waiting on someone, and bright gold on it is reserved for you. A row where
everyone glowed would be shouting at you about other people's business, which is
why only your own clock is gold. A player's colour only ever identifies that
player; a selection and "you" are shown some other way.

**Online presence is not drawn on a player row.** It was a green ring on the
lobby seat and the profile pill; it was removed in the same pass. It put a
second colour channel on an element that already carries an identity colour
and a status colour, and turns here are days apart, so "online right now" is
weak information. Presence still reaches a screen reader through the row's
state words, and `RetinueView` still shows it **with a word beside it** —
which is the form to reuse if it ever comes back to the pills ("last seen
2 days ago" beats a dot, needs no legend, and cannot be mistaken for a
player colour). Do not reach for a green ring again: `--color-success` sits
ΔE 6.0 from player-3's jade, right on the near-duplicate bar.

**At-risk is red ink** on an asset card's count and caret and on the open card's
"Add a marginalia" line (it has no box now), and a red rim + red-300 ink where it is a box, as on
the closing stage's checklist row. On an asset card it is red on **your own** assets only, in the retinue and in
every picker (ruled 2026-12-02): you can't add a note to someone else's card, so red there is a warning you can't act on.
The screen player decides whose cards are theirs: the owner must equal `viewerID` (a watcher's copy
passes the copied player, so the copy shows that player's red). On the player row it is the
red badge (`CornerMark tone="act"`, `--color-danger`) on **your own** chip only: a
notification is about you, and nobody else can act on it from there. The retinue is
where the count lives, because it is where a player can act on it.

**Marks: a red badge for what needs you, a blue dot for what's new.** Two
notification marks, after the two patterns players already know (an app icon's red
badge, Mail's blue unread dot). **The test:** if looking clears it, it's the blue dot;
if only acting clears it, it's the red badge.

| mark | colour | means | where |
|---|---|---|---|
| **red badge** | `--color-danger` | something behind this door needs you to act; it stays until you do | Play's tab and column name while it is your move; your own player chip while one of your assets is needlessly at risk; Chat's tab and column name, in the blue dot's place, while an unread message pings you (owner, 2026-12-05; `panes.ts` `paneMarksFor`, `chatFeed.ts` `hasUnreadMention`). Chat's is the one that clears on reading rather than on acting: you can't act on a ping, only read it. The ping itself is marked on the message, always, and adds nothing to the header's waiting marks |
| **blue dot** | `--color-highlight` | something is new since you looked; it clears when you look | the Chat and Public Record tabs and column names, the Laws and Rumors sub-tabs, a shut chat span, the Tones row in the chat header, a law or rumor you haven't seen, a profile row with unread chat, a player chip whose retinue changed, the mark that changed on a shut asset card in a retinue, a new line in an open one |

**The Tones row's dot is the one dot that does not roll up** (owner, 2026-12-04). It
lights on the header row's label when someone changes a tone (a tile cycled, or a
topic added) and clears when the player opens the Tones sheet; a change made while
the sheet is open leaves nothing behind, and a player's own change never lights their
own dot. Laws and Rumors roll their dots up to the Public Record tab, but this one stays
on its row: the Chat tab's and column name's dot mean new messages only, so on a phone
it is visible only while the Chat pane is open. Only the header row wears it, not the
lobby's "Adjust the tone of the game" row or the closing stage's "Tones: last chance"
row, and the lock at the Main Event is not an event that lights it. It says "something
changed", never who or what: tones are anonymous (migration 068's marker is a bare
counter in the private marker table).

**The changed-asset dot has three layers** (owner, 2026-12-05; `#lib/assetNews`). It lights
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
are the same drawing on the label's top-right corner: a 10px dot ringed in the page
colour, from one component (`CornerMark`, which `NewDot corner` wraps), so the
placement can't drift between the chip, the tabs and the sub-tabs. It adds no width.
**Beside words, or on an entry that is itself new**, the blue dot stays inline (8px,
`NewDot`), **at the end of what is new, at the right of its first line, never before it**
(owner, 2026-12-05). **The test:** cover the dots; no text has moved. The profile's
"● 4 unread" is the exception: there the dot leads the words that say it. Where the new
thing has a **mark** of its own, the dot goes on the mark instead, as a smaller corner dot
(8px, `NewDot corner small`, ringed in `--corner-ring`, the surface under it): a shut asset
card's type glyph, open eye or note count. The two never fall on the same door: on your
own chip, where both can apply, the red badge shows. The gold clock stays on chips,
rosters and the profile, where it answers "who is the game waiting on?"; it leaves
the Play tab, whose badge answers "where do I go?". The status dots are new (blue),
needs you (the red badge) and online (green). Two players are blue (Sapphire,
Turquoise); they are shapes, never circles, and ΔE 15+ from the dot, but if playtesters
confuse them with it, reopen the ruling.

**Player colours** (categorical, owned by `lib/playerColor.ts`; reference
block in `app.css`, sync enforced by `designTokens.test.ts`) are jewel
tones balanced to a 5.2–7.0 contrast band on the page bg — legible as
small byline text, no player louder than another. Spend them sparingly:
in chat a message colours its **byline only** (never byline + rule), a
**system-log body colours the player names inside it** (vivid — the log
reports what a player did, not what a character said; see the `@@id|name@@` mark
convention under [Typography](../../STYLE_GUIDE.md#typography)), and
**a peer's name in a scene is italic in its owner's full colour** — the way a
peer's name reads on a card or a log line, since a peer is loud in the story.
Table-talk is the aside: inside a scene its name is a faint tint of the speaker's
colour (`color-mix`, 35%, into `--color-text-faint`), so the colour still says who
without competing with the peers. **A peer's colour is always its owning
retinue's**, never the player currently roleplaying it (scene present
lists, IC bylines, the persona picker); the byline's faint `(name)` tag is
what identifies a borrower. Grey (`--player-unknown`) means "a player you
can't see or can't find" (a hidden source, or an id that matches nobody),
drawn upright with no shape — it is never used for table-talk speech, which
keeps the speaker's own colour, and never means "a quieter player." Where a
name is drawn, `<PlayerName>` does it: see ["Inline text"](../inline-text.md).
