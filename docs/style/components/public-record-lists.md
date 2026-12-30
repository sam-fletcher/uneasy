# The Public Record's lists

What the pane shows once a chip is chosen. Both lists are plain text between hairlines: boxes are
for controls, and a record is read, not pressed. `PublicRecord.svelte` and
`LawsRumors.svelte`; the pure rules are in `lib/record/recordLines.ts`.

**The heading** (`RecordHeading.svelte`) starts each of the three tabs: "Events", "Laws" or "Rumors"
as written, in sentence case at `--text-heading` (18px, weight 400, `--color-text-gold`), like a step's
heading in the Play pane, then the list's total where it has one ("Laws 2", `--text-small`,
`--color-text-secondary`), then the small gold "?" (`HelpMark`, 44×44), which opens Help at its Public
Record tab, the same for all three. It is 44px tall on every tab and sits at the top of the list's own
scroller with no padding above it, so switching tabs never moves it. It scrolls away with its list. **These
three are the exception to "a screen has one 18px heading"** (the table page's): the size follows the
owner's signed-off drawing, not the sub-heading recipe the first build used. The words it points at are
`lib/record/lawsRumorsWords.ts`, the owner's (DECISIONS, Screen anatomy, "Laws and rumors explained").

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
  opens the whole thing. A delayed newcomer's line draws the peer icon (`AssetTypeIcon`, faint) in
  the same place, then "*Sir Oswin* arrives" or "arrived", with no status word. It wraps and is
  never cut, since that last word is what tells the two apart. It comes first in its row.
- **The one status word** (`.status-word`, small capitals): `Resolving` on the plan being
  played (plain secondary text); `Make` (green) or `Mar` (red) on a resolved plan; `No effect`
  (plain) on a plan that closed without a roll, which the server stores as a resolved plan with a
  NULL result; nothing on a future plan. **Make War and Clandestinely Liaise never show Make or
  Mar:** the server stores "make" when either ends, but the book gives neither one. A test pins it.
- **Rankings** are marked by a row of small scallops either side of the podium (`LogMark`
  `ranking`, deep gold), after rows 4, 8 and 12. **The Shake-Up row** draws the house burst
  (`LogMark` `shake_up`), faint until the Shake-Up is under way; its three E / K / P pips appear only
  then.
- **The Prologue's row** stands above row 1, as the Shake-Up's stands below row 13, in every phase:
  the sunrise mark (`LogMark` `prologue`) and "The Prologue". Both edge rows paint their mark in the
  row's own colour, so it is current (deep gold mark and label, with the 2px bar) while the Prologue is being played and faint before (the lobby, which gets no special
  treatment) and after. A hairline closes it, as it closes a row. Its three pips, 1 2 3 (one a
  round), show from the Prologue's start and stay for the rest of the game.
- **A pip** is a 20px square with a piece's corner (`--radius-piece`), not a circle: done is filled,
  the round or act in play is outlined in gold, the rest are quiet. Each sits in a 44px square
  (`--size-tap`), the three side by side at the row's right, so the row is no taller for them (the
  Prologue's squares reach 1px over its hairline). One that has begun is a button that opens Chat
  where its round or act began ("Round 2, being played. Open in Chat"), and does nothing where there is
  no line to land on, as a plan's line does; hover lifts its square as it lifts a line. One that hasn't
  begun is only a picture. The row itself does nothing when tapped.
- **While a tap's jump waits on the server**, what was tapped says "…", the app's busy label: a
  pip in place of its number or letter, keeping its done or current look, and a line in place of its
  arrow, in the arrow's 20px (`RowMark busy`, at the heading size, or three dots are lost there), so
  nothing moves. The button says `aria-busy` and keeps its name and focus; it is never disabled. One
  waits at a time: tapping another moves the "…", a second tap on the same one does nothing, and it
  goes when the jump lands, fails or is overtaken ("Return to now" included). A line whose post is
  already loaded jumps at once, with no "…". The wait outlasts a look at Laws, Rumors or another
  pane, and a late landing still takes a phone to Chat (`lib/record/recordJump.svelte.ts`). A jump that
  finds nothing to land on says nothing: the "…" goes.
  An answer can be lost without ever failing, so the wait has an end: after 10 s the request is
  cancelled, the record's error line says the server couldn't be reached, and a tap asks again.
- **Before play** (the lobby, tone setting, the Prologue) the same thirteen blank rows show. Nothing
  says when play starts: the Prologue's row above them is the cue.

**Laws and Rumors**

- **An entry** is text at body size with its bylines under it, a hairline (`--color-border`)
  between entries, and no card. The list's own total sits beside its heading ("Laws 2", `--text-small`,
  `--color-text-secondary`); totals never go on a tab. An **empty** list says "No laws yet." and under it what laws are
  (`LAW_WORDS`: "Laws are part of the story you're telling, and are up to the Monarch to enforce. …"), and "No rumors yet." the same for
  rumors (`RUMOR_WORDS`). The words stay with the empty line, clear of the truths' own heading, so a
  truth never reads as hearsay; a list that has entries says nothing of the kind.
- **A byline** is a faint label, then the player's shape and name in their colour ("Proposed
  by", "Signed by", "Spread by"). A hidden source reads "Unknown" in the unknown-player grey, upright, with **no**
  shape (see ["Inline text"](../inline-text.md)). A rumor's "About" line, above its text, names the asset, in italics
  as every asset name is, with the shape of whoever owns it now.
- **Every entry ends its last byline with its row**, in the faint label colour ("Spread by ▲ bob on Row 3"), or
  "in the Prologue" for one with no origin plan (DECISIONS, Screen anatomy, "Who, when and editing on the
  record"). It wraps under the name as one piece where a long name leaves no room. A treaty's row is the one the
  war ended on. Until the origin plan is on the page, no name or row taken from it is drawn; a treaty's
  row comes with the treaty, so it is drawn all the same.
- **The "new" dot** (`NewDot`, blue, inline here) ends the first line of an entry above the viewer's marker. It is drawn against the
  marker **as it was when the list opened**: the table page reports a list as seen the moment it
  is on screen, and the dot must outlive that. Switching list, or leaving and returning, opens
  it again against the newer marker. An edit made through the entry's own Edit button isn't new to
  its writer.
- **Edit** is the house secondary button (`action-btn secondary`, 44px), shown only on an entry
  you may still edit: your own words, until the next row begins (RULINGS, Turns, scenes and the record). The
  server says which (`lib/record/recordEditable.ts`); nothing on the entry does. The form replaces the entry and holds
  a field only for what you may change: where a law's text and addendum have two typers, the other part stays as
  plain text in its place. A truthful answer's question stays as text above its field. A form open when the row
  ends stays open with its words, and Save says why it can't, but only while the player stays on Laws or
  Rumors (another pane keeps it too). Opening Events unmounts the list and closes the form, and once the row
  has ended there is no Edit to reopen it with.
- **Treaties** are a group of their own below the laws, shown only when the table has one, so a
  treaty never reads as a law a decree could amend. Its heading is the gold sub-heading "Treaties" (`shared/subHeading.css`, an `h4` under the tab's heading) with its own total beside it ("Treaties 1": a plain number outside the `h4`, in `--color-text-secondary` at the label size, 12px where the tab headings' total is 14px, so it is no bigger than the heading it sits beside, on the heading's baseline) and no "?", as the laws' total sits beside the tab's own heading ("Laws 2"). A
  treaty is a plain entry like a law: the agreed terms, then two bylines, "Ending" with the war's
  name (`WarName`: the barbute and the red the war carries everywhere) and "Agreed by" with each
  player who agreed (shape and name), then the row. It has **no Edit button**: everyone agreed to those words.
  It counts toward the Laws tab's "new" dot and draws its own dot as a law does.
- **Truths** are a group of their own below the rumors, shown only when the table has one, under
  the gold sub-heading "Truths", with its own total beside it, drawn as the treaties' is, and no "?" (owner, 2026-12-15: the faint count line let truths look like a part of Rumors). The heading is the only mark: no entry repeats TRUTH there (the "Laws, rumors and
  tones" card, which has no such heading, marks each one). A truth is its words, a question before
  its answer in `--color-text-secondary`, then one byline: "Learned by" (Seek Answers) or "Caused by"
  (Spread Propaganda), the **preparer** of the plan and never whoever typed the words. Whoever typed it gets
  Edit, as on a rumor, and an edited truth keeps its place. The "Laws, rumors and tones" card draws no bylines or rows. It counts
  toward the Rumors tab's "new" dot and draws its own dot as a rumor does.
