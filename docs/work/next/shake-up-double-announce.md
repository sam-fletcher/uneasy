---
title: "Shake-Up: two announces landing at once can both succeed"
order: 100
---

`ShakeUpAnnounce` (`handler/shake_up_pay_abandon.go`) checks `GetOpenShakeUpSpend`, then derives whose turn it is and
inserts the spend, with no transaction and no lock between the check and the insert. `shake_up_spends_open_idx`
(migration 049) is a plain index on `game_id`, not a unique one, so nothing in the database stops a second open spend.
Two announces at once (a double-tap, or a retry) can each see no open spend and each create one, and the
second also burns its base token. Everything that reads "the" open spend (`GetOpenShakeUpSpend`, the waitees, the
snapshot) then sees only the newest by `created_at` and the other is stranded. Not tested yet; found while
fixing adjust, pass and commit (they now lock the spend row, which does not help here: there is no row to lock yet).

Fix shape: a partial **unique** index on `shake_up_spends (game_id)` where `committed_at IS NULL AND abandoned_at IS NULL`
(a migration: check that no parked game already holds two open spends before it applies), mapped to a 409 the way the
one-open-roll guard is; and/or run the announce in `deps.InTx` taking a lock that every announce shares, with the
turn check and the token deduction inside it. Never lock the `games` row. A test that fires two announces together on a
fresh game each round, and proves it bites on `main`.

**Model:** Sonnet: concurrency and transaction shape; the brief must name the lock mode and the index.
