---
title: "A roll can be drawn with nobody in it, for a moment or until a reconnect"
order: 346
---

Found reviewing #505, after #501 limited the retries. Two ways in `ws-handlers.ts` to put a roll on screen with
`activeRollDice`, `activeRollVotes` and `activeRollParticipants` all `[]`:

- **Three failed fetches in a row.** `fetchRoll` tries `ROLL_FETCH_TRIES` (3) times, `ROLL_RETRY_MS` apart, then
  shows the roll as announced and stops. Nothing asks again until the next resync, so on a flaky line the roll stays
  empty and the player can't take part. This is the worse one.
- **The caster, while the fetch is out.** `castRollAnswer` shows the roll as cast, empty until its fetch lands (the
  deliberate fix for the caster seeing the step before). It lasts as long as the fetch: a second or more on a slow
  line. The reviewer saw the caster's line read as having no dice. The exact wording wasn't found (`rollFooter.ts`
  has "no dice left" for a readied participant with nothing to add).

Look first at what the panel draws for a roll with no participants. Likely fix, for both: a loading state for such a
roll, and after the last failure keep asking at a longer interval while the roll is on screen (as `loadGameState`
returning false makes the connection resync again), or say it could not be read, with a button.

Do it in one session with [a page stuck between two resyncs](page-resync-newer-fails-leaves-a-mixed-page.md) and
[the reads the page starts itself](table-reads-the-page-starts-itself-fail-quietly.md): all three change
`ws-handlers.ts`.
