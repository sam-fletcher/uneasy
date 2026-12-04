---
title: "Should the Tones row carry the blue dot when someone changes a tone, and again when tones lock?"
checked: "The private decisions file (Tones live in the chat header; the blue dot means 'new since you looked'; Laws, Rumors and the podium each carry one), the rulings file (Tones are editable through lobby and prologue and lock when the Main Event begins), handler/tone.go and TonesSheet's header note (no tone carries an author, by design). Nothing rules on a dot for tones, so it is open."
---

Raised by the owner on 2026-12-04, when Tones became a half-width › row in the chat header.
The idea: the row wears the blue dot when anyone changes a tone, and once more when the
tones lock at the Main Event.

What building it would take, by the Laws/Rumors and podium pattern (migrations 058 and 064):

- **A marker per player, held on the server.** `tone_topics` has no revision and no per-player
  state today. It needs one counter per game, bumped on every tone write (cycle or add), and a
  per-player "tones seen" value in the private marker table (`player_laws_rumors_seen`; never
  sent to anyone but its owner, so it can't name who set a tone). A route to report it
  (`PUT /tables/{id}/seen/tones`), the page's marker merge in `seenMarkers.ts`, and the
  author's own marker caught up on their own write, as Laws does.
- **The lock as one more step.** The latest "tones state" is the counter plus one when the
  phase is Main Event or later, derived like the rankings update, so no phase-transition hook.
  The dot then lights at the lock for anyone who hasn't opened the final, locked list.
- **No author, still.** The dot says "something changed", never who or what. The sheet's
  claim that no one is told who set a tone stays true.

Three things for the owner:

1. **The Chat tab on a phone.** The Tones row lives in Chat, so on Play or Public Record the dot
   on the row can't be seen. Laws and Rumors roll their dots up to the Public Record tab; should
   the Chat tab take this one, so that its dot means "new messages or tones"? Without it the
   dot is invisible when it matters.
2. **The lock dot, if you've already looked.** At the lock the sheet turns from a grid into the
   reference list, so a player who last looked in the lobby hasn't seen the final list. If they
   opened the sheet during the closing stage ("Tones: last chance") and nothing changed since,
   should the lock still light the dot? Lighting it only when something is unseen keeps the dot
   honest ("new since you looked"); lighting it always makes it an announcement.
3. **Where else.** The lobby's "Adjust the tone of the game" row and the closing stage's "Tones:
   last chance" row open the same sheet. Do they wear the dot too?

Churn is not a worry: a dot is on or off and clears when the sheet is opened (and stays clear
while it is open, as the Laws list does), so four players tapping tiles in the lobby light it
once, not forty times.
