---
title: "Which other facts players establish should join the Laws or Rumors tab, and how should the tabs lay them out?"
checked: "Decisions read: 'Seek Answers' truths join the Rumors tab', 'Laws, rumors and tones while writing' (its test for a field that states a fact), 'Laws and rumors explained' and 'Public Record and Chat'. Rulings for Chronicle Histories, Spread Propaganda and Seek Answers read. They settle Seek Answers' truths and war treaties only. None says whether another plan's facts are listed, and none plans for more than two groups on a tab."
---

Raised by the owner (2026-12-24): truths from Seek Answers were added to the Rumors tab, and there may be similar
concepts to add to Laws or Rumors, such as elements of Spread Propaganda, Chronicle Histories and Seek Answers.
Depending on how many there are, the tabs may need a more elegant layout.

This wants a design board. It takes in the old question of whether Chronicle Histories' past scene binds later play.

## What there is to choose from

The owner already has a test, made for which writing fields get the "Laws, rumors and tones" link: **does it state
something new that later play has to agree with?** The table applies it to what the twelve plans ask players to
write. The last column is a suggestion, not a ruling. The Prologue, the Shake-Up and the ending add no row: what players
write there is already a law, a rumor, a marginalia, a name or a title.

| Plan | What the player writes | Where it goes now | Passes the test? |
|---|---|---|---|
| Seek Answers | what was learned, declared truths, truthful answers | Rumors tab, under "Truths" | yes, done |
| Seek Answers | the flaw in a resource ("describe a flaw", p. 53) | nowhere: the app only tears a marginalia | yes, if the app asked for it |
| Spread Propaganda, a make | "The changes society undergoes" (required) | a chat post | **yes**: the field already has the link |
| Spread Propaganda | the message itself, before the roll | a chat post, and the plan's own data | unclear: the realm heard it, but it may not be true |
| Chronicle Histories | "Set the scene", a scene from the past (required) | a chat post; its field has no link | **yes**, as a fact about the past |
| Chronicle Histories, a make | a summary of each pick (optional) | the log line, and the plan's own data | some: a twist is a fact, an echo may only be colour |
| Chronicle Histories, a mar | nothing: each player picks one option from the make list and tells it in chat (no field, owner, 2026-12-02) | a chat post, if they write one | there are no words to list |
| Make War | the casus belli, in the preparation note | the war's panel, and the log once the delay vote places the plan | unclear: one side's reason |

Left out, because something else already keeps them or they say how a player acts: laws and their addenda, peace
terms (the "Treaties" group), rumors, marginalia and newcomers (on the asset's card), Liaise's secrets, a demand's
narration, a duel's place, a festivity's type, and Histories' area of study (a question, not an answer). A scene's situation passes the test, but there is one every turn and
Events already leads to its scene in chat.

**How many entries.** Propaganda and Histories each add one per plan, plus Histories' picks if they join. So the
number of *kinds* grows more than the length: up to three new ones beside Truths.

## To settle

1. **Which of the rows above join.** Suggestion: Propaganda's changes and Histories' past scene, the two that are
   required and pass the test. Then decide the unclear ones.
2. **What each one is.** A truth can't be contradicted, and must never read as hearsay (2026-12-13). Is a change in
   society a truth in that sense? Is a scene from the past, or can a later Histories revise it? If not, they need a
   heading of their own.
3. **Which tab.** Rumors holds truths now, by the owner's choice. The other choices are a tab for what is
   established, or a tab named for both.
4. **The layout.** To draw at 375px: a gold sub-heading per kind, as built for "Truths" and "Treaties"; one group
   whose entries each say their kind; groups that fold; or a fourth tab beside Events, Laws and Rumors.
5. **The "Laws, rumors and tones" card,** which follows the tabs and marks each truth TRUTH. A fourth section for
   truths was turned down there (2026-12-13), when Seek Answers was the only source.
6. **The link on Histories' field.** If the past scene joins, the field gets it.
7. **Seek Answers' flaw.** Should the app ask for its words at all?

## What the build would meet

- The `truths` table (migration 083) holds a plan, an author, a text and an optional question, and no kind.
- Propaganda's changes are not in the plan's saved data. Old ones exist only as a chat post that starts "The changes
  society undergoes: ", or as a log line when a Make Demands stand-in wrote them. Histories' scene is only a post.
- A plan's narration can't be edited or deleted in chat. If it joins the record, decide
  [editing a plan's narration](edit-chat-plan-narration.md) and [editing a truth](truth-edit.md) with it.
