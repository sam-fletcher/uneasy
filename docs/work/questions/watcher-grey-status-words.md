---
title: "Do the meaning-coloured words stay coloured inside a watcher's grey copy?"
checked: "DECISIONS: Several players acting > Round 16 (R16GreyB: every word grey; names, shapes, picks keep theirs) and its Edges bullet (a notice's mark keeps its tone, its words go grey); Colour and Marks (red is loss, Make and Mar keep green and red beside their words; your own at-risk cards stay red wherever you pick them; a die's colour is its state); the difficulty piece and war bullets. STYLE_GUIDE: Meaning colours, A watcher's copy. R16GreyB says 'every word', the colour rulings give these words a colour as their meaning, and only the notice has been decided between the two, so none settles the rest."
---

A watcher's copy is grey, "every word of the open step", with names, shapes, picks and a notice's mark
keeping their colour. Eight kinds of word are drawn in a meaning colour, not a text token, so the switch
cannot grey them. They are the only coloured words an audit of a watcher's copy (Shake-Up, plan
resolution, preparation, scene setup) still finds, so each is left as built, marked
`/* copy-keeps: status */` in its stylesheet, until you rule:

| Word | Colour | Where it shows in a copy |
|---|---|---|
| the at-risk count and "destroys" line on an asset card | red | any card the actor picks from (their own cards stay red wherever picked, ruled 2026-12-01) |
| the difficulty figure and its words | orange | the difficulty piece, in every roll-based plan |
| Make / Mar outcome words | green / red | plan resolution results |
| a die's "won" / "lost" word | green / red | a duel's bouts, a roll's dice |
| a war's name, its band and its sheet title | red | Make War |
| "No notes" on a blank asset in a prep form | red | Spread Rumors' prep |
| a card line's at-risk button words | red | asset cards in a form |
| a checklist row's warn and risk titles, the Prologue's "rise" and take words | orange, red, green, blue | Prologue rows (no copy exists there yet) |

**Decision for the owner:** grey all of them too, as the notice's words were, keeping only each one's mark
or glyph (the die, the triangle) in colour? Or keep a short list coloured (at-risk and Make/Mar are the
likeliest, because "colour is never the only signal" already pairs them with a word)? Greying all is one
line each; a kept list is a line each in `watchingColour.test.ts`'s kinds.

**Second, separate:** the Shake-Up's "Token pools" heading and act tracker (Esteem, Knowledge, Power) sit
*outside* the copy's wrapper, so they are gold in a watcher's copy. No colour token can reach them: it is
placement. Is the heading part of the copy, with the roster's chips staying outside (the chips and who-line
are ruled not part of it), and does the act tracker stay gold? Moving the heading into the wrapper is one
element in `ShakeUpView.svelte`'s markup.
