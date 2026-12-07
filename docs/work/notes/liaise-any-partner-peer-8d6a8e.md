# Liaise: update or break any of the partner's peers

Branch `claude/liaise-any-partner-peer-8d6a8e`. Builds the owner's 2026-12-06 ruling
(rulebook p.69): in Things We Share, whoever updates or breaks the partner's peer
chooses which, the main character included.

## What changed and why

**Server**
- `clValidateShareTarget` no longer pins `update_peer` / `break_peer` to the meeting
  peer. It accepts any peer the partner owns that isn't destroyed, and still checks that
  the chosen note exists, is untorn and belongs to that peer, and that update has text.
  The `meetingPeerID` parameter and its lookup at the caller are gone;
  `clPartnerMeetingPeerID` stays (the secret's header uses it).
- The two no-op log lines say "their partner's peer", and name the peer (with
  `assetMark`) wherever it was loaded. The update line with no target recorded stays
  unnamed, and says "that note was already torn" when the note went first and the peer
  lives, keeping "it no longer exists" for a destroyed peer. No schema change, no payload change.
- Which seat a pick fills is still decided by the target's owner (`clShareSeat`), so a
  Make Demands winner who is also the partner aims at their own peers from the
  preparer's seat and it lands on the preparer's seat. No code change was needed there;
  a test now pins it with a non-meeting peer.

**Screen** (`ThingsWeShare.svelte`, `buffets.ts`)
- Update and break show one `CardPicker` in `marginaliaMode` over the partner's eligible
  peers, the app's usual picker for a note to tear: expand a card and tick a note, and the
  note's parent is the target (`onSelectMarginalia(mID, parent)`). Break uses the shared
  `BreakPicker`, which adds the destruction warning. An earlier draft had a separate peer
  picker before the note picker, which drew the chosen peer's card twice; the coordinator
  replaced it. The picks are local `$state` until Submit, so nothing is drafted or sent early.
- One muted line says "Peers with no untorn note can't be updated or broken." (torn or blank) when some
  peers are left out. The "unavailable" line shows only when none is left. Blank peers
  (no notes) aren't offered, as before.
- `MainCharacterNote` shows when the chosen peer is a main character, the pick is a
  break and the chosen note is its last untorn one.
- Labels: "Update a partner's peer" / "Break a partner's peer" (see *Open questions*).
  The unavailable line says "the partner's", never "your partner's".

## How it was verified

All against this worktree, on a private database (`uneasy_claude_liaise_any_partner_peer_8d6a8e`).
- New integration tests failed on the old code (every pick refused with "must target
  your partner's meeting peer") and pass now: break / update a non-meeting peer, break
  the partner's main character, refusals (third player's peer 403, non-peer 400, torn
  note 409, no note 400), the old tab's meeting-peer pick still accepted, the sealed
  pick (response, partner's plan snapshot and the partner's WebSocket frames carry no
  target before the reveal), two taps at once from one seat on two different peers (one
  stands, exactly one peer is touched), and a demander-partner picking from the
  preparer's seat.
- Vitest in `standInLines.test.ts`: the picker's list for the stand-in and the
  preparer, the leftover-peers line, "unavailable", no "meeting peer" / "your partner"
  from any seat, and the main-character line for break / update / last note / not last
  note, to the stand-in ("kit's") and to an owner holding both seats ("your"). Mutating
  the last-note condition makes it fail.
- `make check-fast`, `make test-integration` and `clandestinely_liaise.spec.ts`:
  results are in the PR body.
- 375px before/after screenshots of the chooser's and the stand-in's Things We Share
  are in the PR.

Not run: the rest of the e2e suite (only this spec touches the screen).

## Behaviour changes to look at before merging

- A player can now break or update any of the partner's peers, and break can destroy a
  main character. The owner then replaces it once the plan ends (existing gate).
- A tab still open on old code can only send the meeting peer, which stays valid.
- The two no-op log lines now name the peer.

## Open questions for the owner

- **The main-character line shows only when the break destroys it** (the coordinator's
  call, not a ruling). For an update, or a break that leaves a note, nothing is said.
- **Blank peers aren't offered**, though elsewhere a blank asset can be broken (which
  destroys it). Liaise is kept as it was, since both options act on one note.
- **Labels say "a partner's peer"**, not "your partner's peer" as the item suggested:
  the stand-in reads these for the preparer's seat, and the sibling labels already say
  "partner's". Say if you want "your".

## Noticed, not fixed

- The brief said to show `MainCharacterNote` before the button; its other users
  (Exchange Courtiers, Spread Propaganda) put it under the button and its own header
  says "under a picker's button", so this does too.
- A peer whose asset payload lacks `marginalia` would count as having no untorn note and
  drop out of the picker. Checked: `asset.taken` merges over the existing entry
  (`ws-handlers.ts`), so a take keeps the notes; `asset.updated` replaces the entry
  wholesale, the same exposure every other picker built on `a.marginalia ?? []` has. Not
  changed here.
- The break path returns silently when its note was already torn (no log line), while the
  update path now says so. Nothing changes on the board, so no line is owed.
