# The title names the row's step (owner, 2026-12-25)

In the Main Event a table's title always names the step of the row the table is on. A plain "Row 4" is never shown while someone has something to do.

Every word of a title takes a capital (owner, 2026-12-25).

**The rule.** The title names the step of the row, never something smaller happening inside that step. One exception: when a whole plan resolves inside another plan, the title names both, outer plan first. The owner's reason: a plan inside a plan is substantial (many players, a long procedure, it lasts a while), where a delay reveal or a dice roll is too fine-grained. The test is "a whole plan resolving inside another", because that can be checked; "substantial" is the reason behind it, not the test.

| Title | When |
|---|---|
| `Row 4 · Ongoing War` | a cost of battle is owed (including while a peace offer is voted on there), or spoils are being taken after a surrender |
| `Row 4 · <plan name>` | everything inside that plan's resolution: its rolls, and any scene it opens for itself (a liaison's). The scene that follows the plan is a `Scene` |
| `Row 4 · Festivity · Duel` | a duel accepted at a Host Festivity, until it ends; then `Host Festivity` again |
| `Row 4 · Late Arrival` | a delayed newcomer's arrival holds the row |
| `Row 4 · Scene` | the row's scene being set or played, a plan's follow scene included |
| `Row 4 · Prepare` | the step after the scene: preparing a plan or refreshing, the delay reveal of Make War and Clandestinely Liaise included |
| `Row 4 · Main Character` | a player is choosing or creating a replacement main character |

`Row 7 · Ending Vote` and every title outside the Main Event say what they did before, apart from the capitals. "Festivity" and "Duel" are short names for that pair only; alone, the plans keep "Host Festivity" and "Propose Duel". A duel is the one plan that resolves inside another today: the other plans the game makes itself are not nested ([What counts as a plan](../what-counts-as-a-plan.md)).

**Room.** Measured with the podium in the bar: every title fits at 375px, the two new long ones included. At 320px "Row 4 · Festivity · Duel" and "Row 4 · Main Character" lose their last few pixels to the ellipsis, as the longer plan names already do ([Tighter names and the title bar's edge](tighter-names-and-the-title-bars-edge.md)).

**What it replaces.** The 2026-12-07 ruling that the step after the scene names the row's plan again ([Screens outside a plan](screens-outside-a-plan.md)), and "Row 7 · Sir Oswin arrives" (2026-12-24, [Public Record and Chat](public-record-and-chat.md)). The Public Record's line and the step's heading keep the newcomer's name.

**Choices made by the build session, not ruled:**

- A row whose plans are all resolved with nothing left to do (an Explosive Finale's row 13, which the server moves on from by itself) reads a plain "Row 13": nobody has anything to do.
- A plan still waiting to start (the server starts it by itself) reads the plan's name, since it is what is owed.
- The server chooses once, from the row state its gates decided (`handler/table_title.go`), and sends the step with the plan, and the outer plan when there is one. A dice roll belongs to its plan: every interactive Main Event roll is made by one. The ending vote is the step too, not a second reading of the game's own flag.
