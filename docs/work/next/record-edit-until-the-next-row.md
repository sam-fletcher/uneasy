---
title: "Laws, rumors and truths: only whoever typed one may edit it, until the next row begins"
order: 342
after: next/record-author-lines-and-propaganda-truths.md
---

Build the ruling "A law, a rumor or a truth can be edited only by whoever typed it, until the next row begins"
([Turns, scenes and the record](../../rulings/turns-scenes-and-the-record.md)), and the "Editing" part of [Who, when and
editing on the record](../../decisions/screen-anatomy/who-when-and-editing-on-the-record.md). Boards: `TR2-10` to `TR2-13`.

**As built.** `canEditLaw` and `canEditRumor` (`handler/laws_rumors.go`, and their copies in `LawsRumors.svelte`) let the
signatory or the source, and always the origin plan's preparer, edit until the game ends. So after a Spread Rumors mar the
preparer can rewrite the rumor its target wrote about them. Truths can't be edited.

**When.** One rule in one place, as `revisable_secrets` (migration 082) is for secrets: the entry's row (its origin plan's
`row_number`, or 1 with no plan) equals the game's `chat_window` (`game_chat_windows`, migration 086, which already
counts the Prologue as Row 1 and the Shake-Up as 14). The UPDATE carries the condition, so an edit can't race the row.
Chat's exception, that your latest message can always be edited, does not carry over: there is none here.

**Who.** The typer isn't stored for a law or a rumor, only used to move their "new" marker (`WriterID`). Store it:

- **A rumor: `WriterID` is already the typer.** Spread Rumors' text comes only from the cast-roll route, which no Make
  Demands stand-in can use (`requirePreRollOpen`), and after a mar from whoever wrote the counter-rumor
  (`CounterRumorAuthorID`). Host Festivity passes the caller (`AuthorID`). Leave all three as they are.
- **A law has two typers, and each may edit only their own part.** The decree's text is the preparer's: only they open the
  debate. After a mar nobody edits it. A Prologue law has one typer.
- **The addendum's typer is not saved anywhere yet.** It is the signatory, except when the signatory is the preparer and a
  Make Demands perform-steps winner stands in: then the winner types it and the preparer is locked out
  (`pdSetAddendumHandler`). Save who typed it at `set-addendum`, beside the text and connector in `resolution_data`, and
  carry it to the law row, which is written later, at `enact-law`, with the preparer as `WriterID`. A decree waiting between
  those two steps at the deploy has no typer saved: nobody edits that addendum.
- A truth has `author_id` already.
- `gametest/seed.go` (`seedLawsRumors`) passes no `WriterID`, so seeded entries would lose Edit, which
  `public_record.spec.ts` and `ended_game.spec.ts` press. Name the signatory and the source as the typers.
- Entries from before the migration: on a row already past, nobody can edit them, so only those written on a game's current
  row need a typer. Use the source, or the preparer and signatory, where that is known to be right; otherwise leave it
  empty, which means nobody.

**A hidden source must stay hidden.** The typer can't go in any response or broadcast (`truths.author_id` is left out in
`sqlc.yaml`; do the same). Send the viewer "you may edit this" on their own read, as a secret's `revisable` is sent. Also
look at the log line: "X edited a rumor to …" names the editor. Spread Rumors' log already tells the players who hid, but
Host Festivity's mar rumor is logged with no author ("A rumor spread about X: …"), so an edit would name one. Rewording the
line isn't enough: the post also carries `editor_id` in its data.

**"You may edit this" must stay right on an open page.** Laws, rumors and truths arrive as broadcasts shared by the whole
table, which add or replace the whole entry (`ws-handlers.ts`) and can't carry a flag for one viewer. So a flag kept on the
entry would be missing for a player who has just typed one, and each edit would drop it. The page's re-read of the "new"
marker (`+page.svelte`) keeps only `seen_rev`, and `RowAdvanced` doesn't refetch these lists, so a flag would also outlive
its row. How is the builder's choice; one way is a set of ids from the viewer's own read, held apart from the entries. It
must be refreshed at these moments, each with a test:

1. an entry is added;
2. an entry is edited;
3. the socket reconnects, or the tab wakes;
4. the row advances, into the Shake-Up included.

**Truths.** A new `PATCH` route like the rumor's, a log line "X edited a truth to “…”" at Trace, and a fresh `rev` so the
dot lights for everyone else. `ListTruths` orders by `rev`, so an edited truth would jump to the end of the list: order by
`id`. An answer's question isn't editable. The chat post and the plan's panel keep the words as first said (the design
session's reading).

**The refusal** for a late save: "A new row has started, so this truth can no longer be changed." ("law", "rumor"), with
the typed words kept in the open form.

**One-way door.** The migration that stores the typers can't be undone by a revert, and `resolution_data` gains a field.
The new route and the changed responses also meet tabs left open on the old code, which still show Edit by the old rule: the
server refuses, and the refusal must read well there.

**Text this makes false:** the header of `handler/laws_rumors.go` ("Authorization for edits", and truths being read-only);
`Truth` in `frontend/src/lib/api/types.ts` ("never edited"); `sqlc.yaml` on `truths.author_id` ("stored for later");
`docs/style/components/public-record-lists.md` on Edit; and [failed reads dropped or
misread](../later/failed-reads-dropped-or-misread.md), which names both `canEdit` functions.
