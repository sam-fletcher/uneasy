# The war band

A war goes on across rows after its plan has resolved, so each war that is planned or
under way has a one-line **band** at the top of Play, above the open step's heading.
Pressing it opens that war's panel as a sheet over Play. The pieces are in `plans/war/`
and on `/dev/styleguide` under "The war band":

| piece | what it is |
|---|---|
| `WarBand.svelte` | the band: the barbute, the war's name in red, "under way" or "planned", and the arrow (it opens a sheet; the down-pointing caret expands in place). A 44px raised button with a red border and no red fill |
| `WarBands.svelte` | one band per live war, and the sheet the pressed one opens. The open sheet is kept as a plan id and cleared when its war leaves the list, so a war that ends under it closes it for good |
| `WarSheet.svelte` | the shell's sheet with a title in war's red and the barbute, a line on when the war began and what being in it costs, then the panel |
| `WarOpening.svelte` | what every war step opens with: "What can happen?" (or that the war is over), the two sides as a set piece, the casus belli |
| `WarName.svelte` | the war's name as a plain label: a treaty's byline. No war step uses it, since its sides say which war it is |
| `lib/war/warText.ts` | the wording, as pure tested functions: the war's name, each side's leader, the lede, the entry cost and the three choices |

**Names.** A war is "otto’s war on Wren": the declarer and the first player they named,
plus "and others" if there were more. Each side is called after its leader, so the
choices read "Join otto", "Join Wren" and "Stay out".

**Joining is a pick and then a commit**, as aid or interfere is. A chip picks, the cost
of that pick shows under the chips, and the single main button, labelled with what it
will do ("Join otto’s side"), sends it. The button is greyed out until something is
picked. The chips take no meaning colour, and the cost is ordinary secondary text.

**Every war step runs in one order** ([The war's screens](../../decisions/screen-anatomy/the-wars-screens.md)):
"What can happen?" or that the war is over, the sides, the casus belli, the peace terms, what you
do now, "Still to pay" (or who is choosing spoils), and last a move of your own. The parts sit 24px
apart, more than what is inside each; two wars on screen at once sit 32px apart. A gold capital
label names a section ("How you pay", "Peace terms", "Still to pay") and a grey one a pick inside
it ("Opponent", "Marginalium to tear"). "Still to pay" is one line per payer with every opponent
they owe, and goes while peace terms are on the table.

**A war under way is joined only in the cost of battle, and joining is paying it** (owner,
2026-11-30). While it can be joined, the pick draws one payment per opponent ("How you pay
against bob", the cost step's own `BattleCostForm`, with no button of its own) and the one main
button joins and pays; there is no "joining, entry to pay" stage. While it can't, the two Join
chips are greyed out (a disabled chip), Stay out stays live, and one line says when it can: the
row it can next be done or, while this row's cost is still being paid, that something comes first
(a roll, a vote or a surrender claim) or that the older war is settled first (with two wars on a
row, each is joined only in its own turn to pay: RULINGS, Make War). With no later row on the
record, the line says the war can't be joined any more. In the delay vote joining is free and has
no payment.

**Controls on the sheet take the raised-twice fill**, since the sheet is itself a raised
surface (`WarSheet` sets this for the chips inside it; a secondary button has no fill to move).

**While a cost or a claim holds up the row** the war still takes over the play area, with
the band above. A sheet opened then does not repeat the payment form or the vote: it shows
the sides and a line saying to close the sheet and settle it in the play area.
