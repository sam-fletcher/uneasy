# The Prologue's chat

Ruled by the owner on 2026-12-27, over four passes of [the board's canvas](https://claude.ai/artifact/61wTCUWEYj4TfR62hBLEWB) (pages `p1` to `p4`). The claim rows and the record's pips are both built.

It answers a playtest complaint that the Prologue's chat is overloaded with log lines. The owner's warning set the aim: what players make is arguably the most important thing in the Prologue, so the stream should be easier to read, not have less in it.

**What was hard, measured as built** (375×812, one seeded game of five players, 15 claims). Its claims posted four to six lines each, 67 in all, and the feed ran 8.6 screens. (A claim can post from two lines, a Hailing From tile whose two cards both bring no asset, to six.) The worst moment is coming back after a round: 23 new lines, 2.2 screens, in which one claim looks like the next, because the gap between two claims is the gap between two lines of one. Watching a claim arrive is fine, and "what did bob make?" is one tap away in bob's retinue.

- **A claim is one row, shut until you tap it, even when it is new** (`PC4-00`). It reads: the player's shape and name, the tile's glyph and name, "2 made, 1 taken", the caret. The caret and the counts stay when it is open. When a long player name leaves no room, the tile's name drops to a second line and the counts stay at the right (`PC3-13`). The round above falls to just under one screen, and everything is still there, one tap away. A claim never opens by itself, unlike a plan or a scene, which opens while your new messages start inside it: one simple rule, and nothing changes size while you read. The cost: new notes, laws and rumors always take a tap.
- **No blue dot on the row.** The "23 new" line already says where the new part starts. This is an exception to "a shut chat span carries the dot" ([Marks](screen-anatomy/marks.md)).
- **The counts are words, in grey, and there are only six:** "1 made", "2 made", "3 made", "1 made, 1 taken", "2 made, 1 taken", "1 made, 2 taken". Made comes first and "0 taken" is never written. The tile's own asset counts as made. Laws and rumors aren't counted: the tile's name says so. Rejected:
  - the names of what was made, on a second line (`PC2-12`): the session's pick, but too cluttered for the owner;
  - an icon for each asset, in the colours below (`PC4-03`): only colour would tell a take from a make, and the gold icon never says anything new, since a title always gives an artifact, Hailing From a holding, and a law or rumor a resource;
  - the same icons with the word "took" (`PC4-04`): longer tile names wrap.
- **Before the tile's name stands the glyph of what the tile gives:** the note sheet for a title (a note on your main character), the scales for a law, the speech bubbles for a rumor, and for Hailing From **a map pin**, a new drawing the owner chose from five (`PC4-10`). Rejected for Hailing From: the holding icon (an asset, not a place), a signpost (muddled at 16px), hills (wrong for "In the Capital"), a compass (travelling, not coming from somewhere).
- **Colour says how an asset came,** in the tile picker's own colours (`PC3-05`):
  - **gold** came from the tile: its name and glyph, its own asset, the law's or rumor's icon, the note sheet of a title's note;
  - **white** is an asset made from a card, which another player's claim can take later;
  - **blue** is a take, its icon included: "Took *The rose garden at Ashby* from carol", with carol in carol's colour.

  The gold tile name above is what explains the gold asset under it. Rejected: gold on the asset alone (`PC3-04`), which nothing explains, and colour on takes only (`PC3-03`), where tile and card assets look the same.
- **The icon is always the asset's type; claims lose the crossed swords.** The swords took the type's place, and neither the picture nor its meaning was clear. The word "Took" carries the take. The swords elsewhere in the log are [a question of their own](../work/questions/crossed-swords-elsewhere.md).
- **Few words: "Took … from", and nothing for a make** (`PC4-22`). "Made" on every line (`PC3-06`) says nothing new and stops the names lining up. Full sentences weren't needed, but a name running straight into its note (`PC1-23`) was hard to read.
- **A note sits on its own line under its asset, behind the small note sheet, with no quotation marks** (`PC2-01`). The sheet already means "a note somebody wrote". An exception, inside a claim only, to "a player's words in a log line are quoted" ([Chat and the action log](chat-and-the-action-log.md)). A law's or rumor's words follow their own icon the same way.
- **The order inside a claim: the law, the rumor or the title's note; the tile's own asset; assets made from cards; assets taken** (`PC4-22`). The law is the reason for the asset, and the claim sheet asks for it first ([Laws and rumors explained](screen-anatomy/laws-and-rumors-explained.md)). Made before taken matches the counts and keeps each colour together. Only the drawing sorts, and only inside one claim, whose lines all come from one move, so "the feed never reorders" stands. Rejected: today's order, where the asset comes before the law that gave it (`PC4-20`); cards as the tile lists them (`PC4-21`); a law as an opening line with no icon (`PC4-23`), which a title can't match.
- **On the Public Record, the Prologue's row gets three pips, 1 2 3, and each opens the chat at that round** (`PC2-30`). The Shake-Up's E, K and P pips look the same, so they become links to their acts too: two matching marks shouldn't behave differently. Rejected: a row for every claim (`PC1-18`), which the owner called extreme; a row for each round (`PC2-31`) and three links side by side (`PC2-32`), which push the record down.

**After the pips shipped (2026-12-27).** The owner tried 1, 2 and 3 on the live site: "they work, but the delay to jump to the right place in chat is long enough that I thought they were broken at first." Their choice: "…" on whatever you tapped, plus one trip to the server instead of two for pips ([how it looks](../style/components/public-record-lists.md)). Settled by the session that built it, not by the owner: plan, scene and arrival lines take the one trip too, since they share the request; a second tap on the waiting one is ignored; and a tap with nothing to land on still says nothing.

**Also drawn in pass 1, and passed over:** the same lines with louder names (`PC1-11`), a heading over each claim's sentences (`PC1-12`), a claim as something its player said (`PC1-14`), small cards (`PC1-15`), and claims moved out of the chat into the retinues (`PC1-17`), which would also have reversed "Nothing before the Main Event lights it" ([The blue dot on changed assets](screen-anatomy/the-blue-dot-on-changed-assets.md)).

**The design session's reading, not put to the owner:**

- "alice gained no other asset, and 16 on every track" becomes "No other asset, 16 on every track", last in the open claim behind its dash. The counts don't mention it. A claim from 9 or 10 December 2026, whose line says "gained ANY" and records no points, keeps its line's own words.
- Names and notes are read from the claim's own lines, so they stay as they were at the time, as log lines do.
- A claim whose first line doesn't record its tile (before 2026-12-09) is drawn as today, line by line.
- The shut row shows no time, as a plan's header doesn't. A tap on a line inside an open claim shows it, as on any log line.
- A jump that lands on a claim lands on its row and leaves it shut, so "never opens by itself" has no exception.
- The Prologue's pips show from its start and stay afterwards. A round that hasn't begun is quiet and can't be pressed; so is a Shake-Up act.
