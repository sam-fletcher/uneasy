# Deferred designs

Thought through and deliberately not built. These aren't work items; pick one up only when there's a reason. Open work is in `docs/work/`.

**Saving live drafts for late watchers** (owner, 2026-12-02). The server relays preparation and scene-setup drafts and keeps none, so a watcher who arrives after the actor stops typing sees an empty copy. Keeping the last draft per game would fill it and make drafts in resolution worth building. Not built: a watcher's view of half-made picks is a nice-to-have (Notifications, Tier 2), and the draft rule on secret text still holds. Pick it up if playtesters ask.

**The game's voice** (owner, 2026-12-03). The owner's worry: the game is becoming too mechanical and too dry. It must stay clear, but there's room to play. The book's flavour is mostly in its sentences, not its step names: each plan opens with a line, as does each mar, and so do many options and the Follow Scene prompts. Only Liaise names its steps evocatively. A design board could find where those lines can appear without confusing anyone, for example a plan's opening line on its preparation row, a mar's opening line when it lands, or the Follow Scene prompts. The book's step names in quotation marks belong with it. Deferred, not rejected.

**Shareable moments** (owner, 2026-12-03). After the link preview, the next sharing piece: a card or short clip of one dramatic moment, generated from a real game (spoiler-safe, like Wordle's grid) or staged with the dev tools for an advert. The owner's candidates: a Duel (best as a clip: two columns, hidden dice revealed bout by bout), a Propose Decree (best as a still: the players' own law and its "but"/"and" addendum), and the Monarch marginalia being torn (the strongest single image: needs no rules, shows the tearing mechanic, and echoes the title). A real moment mustn't leak secret text, and a mid-game card risks it. **Low priority (owner, 2026-12-27).** The coordinator's recommendation if it is picked up: start with the torn Monarch marginalia, staged with the dev tools, which needs no new code and shows whether a card gets shared before a generator is built. A card generated from a real game carries players' writing, so it must first be settled who agrees before one leaves the table.

**Chat reactions** (owner, 2026-12-05; again 2026-12-27: wait until a playtester asks). A quick "+1" that says "seen" without a post. To settle then: a small fixed set drawn as house marks, or free emoji, which fall back to a different font on every platform; and where the counts show at 375px. The message's sheet is the natural place to add one. A reaction must never notify, never move the read marker and never reach the log.

**Editing or deleting what you narrated in a plan's step** (owner, 2026-12-27: wait until a playtester asks). Some plans keep the words a second time (in `resolution_data`, or as a truth or a rumor), so both copies would have to change together. Until then they can't be edited or deleted, and they don't count as your latest message. Words on the Public Record are edited there ([Turns, scenes and the record](../rulings/turns-scenes-and-the-record.md)).

**Long Campaign.** The API refuses it, and the vote offers only the two other modes.

- It isn't 26 rows of continuous play. You finish sheet 1, run the Shake-Up, record rankings, then start sheet 2 with refreshed assets. The phase machine gains a loop, and "the Shake-Up happened" stops meaning "the game is over".
- Rows restart at 1 with an arc dimension, rather than counting to 26. Engrailed lines, the row CHECK and `logRow` then stay literally true, whereas a monotonic count collides with row 14, the Shake-Up's parking spot.
- The cost: `public_record_rows` is keyed `(game_id, row_number)` and is the FK target for `plans`, `scene_entries` and `scene_posts`, so `arc` widens that key across all four. Row arithmetic wants one helper.
- Already done: the tie-break is written and tested against a three-option ballot.
- With the early vote, it carries all of rows 8–13's overflow to sheet 2. That reads as correct: lingering plans are the point of the mode.
- See `archive/ENDGAME_VOTE_AND_FINALE_PLAN.md` for the detail.

**Others.**

- **@mentions:** no longer parked; the rulings are in Chat and the action log, "Pings" (2026-12-05).

- **Propose Duel plan-scene:** worth doing eventually, about half a session. A duellist's champion is elected after the scene opens, so it needs a peer helper for arbitrary assets, and care that repointing doesn't clobber a champion. [CHAT_OVERHAUL OQ2]
- **Broadcast after commit:** events sent inside a transaction go out before commit, so a failed commit can show clients something that never happened. An event buffer is the noted fix; the trade-off is accepted for now. [TX_REFACTOR]
- **`resolution_data` to tables:** undecided whether relational state ever graduates from the JSON column. [RESOLUTION_DATA_TYPING]
- **War service boundary:** `mw*` helpers stay in `handler/` until a long game forces it. [REFACTORING]
- **Hashing session tokens at rest,** if the user count grows. [PUBLIC_LAUNCH]
- **Email password reset,** once verified emails exist; it can reuse the token machinery. [FEEDBACK_AND_RESET]
- **Dynamic dummy tokens:** deferred indefinitely. The `dummy_token_mode` column is unread. [PHASE2_SPEC]
- **A steal ledger** ("Alice stole 3 assets"), by replaying claims. The "N taken" chip covers v1. [PROLOGUE_CLOSING]
- **Log out everywhere.** [ACCOUNTS_SPEC]
- **A persistent "Finale plan unspent" chip:** revisit only if players spend the slot without registering it. [ENDGAME §7]
- **A Shake-Up row jump** in the Public Record. [SHAKEUP_OVERHAUL]
- **Notification extensions:** a scene nudge, per-plan copy. [NOTIFICATIONS] *2026-12-22:* the scene nudge is no longer needed, since a turn scene waits on the players in it ([Who the scene waits on](screen-anatomy/who-the-scene-waits-on.md)). *2026-12-12:* per-game cadence was dropped and the "reminders are stopping" push became the ladder's fifth reminder (Notifications, "The reminder design").
- **A refused socket told from an outage** (owner, 2026-12-02, round 19). The server refuses the table's WebSocket with 401 (signed out) or 403 (not at the table), but the browser's WebSocket API reports both as a failed handshake, like an outage, so the connection warning says "Reconnecting…" forever. A sign-in prompt needs a hint from the server first (say, a plain HTTP check after a few failed handshakes). Signed-out players are rare (sessions last a year) and every other request would fail too. `ConnectionNotice.svelte`, `lib/sync/ws.ts`, `handler/ws.go`.
- **`/dev/styleguide`** and a primitive-usage report. [ADR-009]
