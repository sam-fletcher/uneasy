# The Public Record's lists

What the pane shows once a chip is chosen. Both lists are plain text between hairlines: boxes are
for controls, and a record is read, not pressed. `PublicRecord.svelte` and
`LawsRumors.svelte`; the pure rules are in `lib/recordLines.ts`.

**Events**

- **A row is its number and its lines.** The number is faint and does nothing; an empty row is
  only its number. A hairline (`--color-border-quiet`) closes each row. The **current** row has a
  deep gold number and a 2px deep gold bar down its left edge (an inset shadow, so it never moves
  the row), and no fill. A row the plan picker points at takes the info blue for the same two
  marks instead.
- **A line is a tappable row** (`tapRow.css`, 44px): the preparer's or author's shape, the name,
  at most one status word, then `RowMark kind="arrow"`, since a line opens Chat somewhere else.
  The caret means "expands in place" and would be wrong here. A scene line draws the scene mark
  (`LogMark` family `scene`) in place of its "Scene:" word and truncates to one line; the tap
  opens the whole thing.
- **The one status word** (`.status-word`, small capitals): `Resolving` on the plan being
  played (plain secondary text); `Make` (green) or `Mar` (red) on a resolved plan; `No effect`
  (plain) on a plan that closed without a roll, which the server stores as a resolved plan with a
  NULL result; nothing on a future plan. **Make War and Clandestinely Liaise never show Make or
  Mar:** the server stores "make" when either ends, but the book gives neither one. A test pins it.
- **Rankings** are marked by a row of small scallops either side of the podium (`LogMark`
  `ranking`, deep gold), after rows 4, 8 and 12. **The Shake-Up row** draws the house burst
  (`LogMark` `shake_up`), faint until the Shake-Up is under way; its three E / K / P pips appear only
  then. A pip is a 20px square with a piece's corner (`--radius-piece`), not a circle: done is filled,
  the act in play is outlined in gold, the rest are quiet.
- **Before play** (the lobby, tone setting, the Prologue) the same thirteen blank rows show, with
  one line saying when play starts.

**Laws and Rumors**

- **An entry** is text at body size with its bylines under it, a hairline (`--color-border`)
  between entries, and no card. The list's own total ("2 laws") is faint 12px text at its top;
  totals never go on a tab.
- **A byline** is a faint label, then the player's shape and name in their colour ("Proposed
  by", "Signed by", "Spread by"). A hidden source reads "Unknown" in the unknown-player grey, upright, with **no**
  shape (see ["Inline text"](../inline-text.md)). A rumor's "About" line, above its text, names the asset, in italics
  as every asset name is, with the shape of whoever owns it now.
- **The "new" dot** (`NewDot`, blue, inline here) ends the first line of an entry above the viewer's marker. It is drawn against the
  marker **as it was when the list opened**: the table page reports a list as seen the moment it
  is on screen, and the dot must outlive that. Switching list, or leaving and returning, opens
  it again against the newer marker. An edit made through the entry's own Edit button isn't new to
  its writer.
- **Edit** is the house secondary button (`action-btn secondary`, 44px), shown only on an entry
  you wrote.
- **Treaties** are a group of their own below the laws, shown only when the table has one, so a
  treaty never reads as a law a decree could amend. Its total is "1 treaty", like the laws'. A
  treaty is a plain entry like a law: the agreed terms, then two bylines, "Ending" with the war's
  name (`WarName`: the barbute and the red the war carries everywhere) and "Agreed by" with each
  player who agreed (shape and name). It has **no Edit button**: everyone agreed to those words.
  It counts toward the Laws tab's "new" dot and draws its own dot as a law does.
- **Truths** are a group of their own below the rumors, shown only when the table has one, under
  "1 truth". The heading is the only mark: no entry repeats TRUTH there (the "Laws, rumors and
  tones" card, which has no such heading, marks each one). A truth is its words alone, a question
  before its answer in `--color-text-secondary`, with **no byline and no Edit button**. It counts
  toward the Rumors tab's "new" dot and draws its own dot as a rumor does.
