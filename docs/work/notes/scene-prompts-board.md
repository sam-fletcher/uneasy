# Scene prompts board

A design session: no product code. Started from a rules question (should the facilitator set Row 1's
scene, since it is the only scene guaranteed to have no prompt?). The owner kept the scene with the
lowest-ranked player and asked instead for help with the blank page. Four passes on the private
canvas "Uneasy · Scene prompts" (`p1`–`p4`), 2026-12-06 to 2026-12-07.

## What changed and why

- **No prompt box.** The first ruling (a box on every scene, holding the scene's prompt, with a
  rerollable suggestion beside it) didn't survive the mockups: the owner saw that a prompt only
  inspires and isn't part of the scene. So the form shows a **scene idea** to read, never to fill,
  and the scene stores none. That also settles the follow prompt: it is an idea too, and the
  earlier "the player may rewrite it" departure became "nothing holds the player to it".
- **Ideas come only from the table.** Five templates (an asset's note, a law, a rumor, a green
  Tone, an upcoming plan), cycling through eight kinds so the rare ones show first and nothing
  repeats. No generic sentences: the owner found them weaker than the table's own words. Row 1
  keeps two fixed ideas, because its table is nearly empty.
- **The play area takes the book's step 3.** Describing the situation is a required field before
  Begin Scene, instead of the focus player's first chat message; in an async game nobody can act
  until it's said.
- **The started scene reads as a sentence of asset cards** (time, AT the place, WITH those present,
  who set it, the situation), so the notes and known secrets players roleplay from are one tap
  away. Chat's header becomes the matching title card.
- **Taking a peer over moves to chat:** you claim a peer from the speaker list at the moment you
  want to speak as them. Claiming on the pick, not the first post, avoids two players typing as
  one peer.
- **Ending a scene requires a line for the Public Record** (the book's step 4), at most 90
  characters, two lines on the record. It slows down an instant or accidental End Scene and makes
  the record read as the story.
- **A scene's start pings the players it involves,** reusing chat pings' machinery, with its own
  push wording. A second, deliberate relaxation of "notifications only unblock a game".

## Tracker

Three build items, in order: `next/scene-setup-ideas.md`, `next/scene-in-play-and-chat.md` (after
the first: it needs the stored situation), `next/scene-start-ping.md` (after the second: the
situation is the post that pings). The idea templates' wording is in the first, as the owner
approved it (2026-12-07, rewriting the law's and the rumor's).

## How it was verified

`make tracker-check`. Nothing else ran: no code changed. The as-built screens on pass 1 were shot
from a seeded dev game at 375px, as the focus player and as a watcher.

## Behaviour changes to look at before merging

None. Tracker files only.

## Open questions for the owner

None. Every item the board opened was ruled.

## Review

The coordinator's review sent the items back for gaps a builder would have had to guess. Now
settled in the items: the situation lives on the existing `scene.started` post (no new post), the
ping's reminder query needs a `LEFT JOIN` on the author because a system post has none, the claim
gets its own log post, the record line keeps the `Scene: ` prefix, old scenes and old tabs are
covered, and the draft payload must change in Go and TypeScript alike.

## Noticed, not fixed

- The help row's "Need ideas?" list now overlaps the scene ideas (Tones, notes, upcoming plans).
  The owner kept the help unchanged; a later pass could trim it.
