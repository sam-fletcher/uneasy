---
title: "Do the meaning-coloured words stay coloured inside a watcher's grey copy?"
checked: "DECISIONS: Several players acting > Round 16 (R16GreyB: every word grey; names, shapes, picks keep theirs) and its Edges bullet (a notice's mark keeps its tone, its words go grey, 'since the grey is every word of the step'); Colour and Marks (red is loss; Make and Mar keep green and red beside their words; 'and only your own (2026-12-02)' for at-risk red; a die's colour is its state; war keeps red on its name); the difficulty piece bullets. STYLE_GUIDE: Meaning colours, A watcher's copy. R16GreyB says 'every word', the colour rulings give these words a colour as their meaning, and only the notice has been decided between the two, so none of them settles the rest."
---

A watcher's copy is grey, "every word of the open step", with names, shapes, picks and a notice's mark
keeping their colour. A few kinds of word are drawn in a meaning colour, not a text token, so the switch
cannot grey them. They are the only coloured words an audit of a watcher's copy (Shake-Up, plan
resolution, preparation, scene setup) still finds, so each is left as built, marked
`/* copy-keeps: status */` in its stylesheet, until you rule:

| Word | Colour | Where it shows in a copy |
|---|---|---|
| the at-risk count and "destroys" line on an asset card | red | any card the actor picks from |
| the difficulty figure and its words | orange | the difficulty piece, in every roll-based plan |
| Make / Mar outcome words | green / red | plan resolution results |
| a die's "won" / "lost" word | green / red | a duel's bouts, a roll's dice |
| "No notes" on a blank asset in a prep form | red | Spread Rumors' prep |
| a card line's at-risk button words | red | asset cards in a form |
| a checklist row's warn and risk titles, the Prologue's "rise" and take words | orange, red, green, blue | Prologue rows (no copy exists there yet) |

A war's name, its band and its sheet title are not in the table: war keeps red on its name (Colour), and
R16GreyB lets names keep theirs, so they are marked `name` and stay red.

**At-risk red may already be answered.** The Marks bullet "…and only your own (2026-12-02)" says another
player's card draws no red in a picker, because you can't add a note to it. A copy draws the actor's screen,
where every card the picker offers is the actor's own, so the red is the actor's own at-risk red, as ruled.
If you agree, that row leaves the question and `status` loses its at-risk case.

**Suggested default for the rest: grey them all,** keeping only each one's mark or glyph (the die, the
triangle) in colour. The Edges ruling's reason for a notice, "the grey is every word of the step", applies as
well to a Make word or an orange figure, and "colour is never the only signal" means each already comes with
its word. Greying is one line each (the word takes a text token); the alternative is a short coloured list,
which would become a fixed selector allow-list in `watchingColour.test.ts`.

**Decision for the owner:** grey the rest (Make/Mar, won/lost, the orange difficulty figure, the others above),
or keep a named few coloured?
