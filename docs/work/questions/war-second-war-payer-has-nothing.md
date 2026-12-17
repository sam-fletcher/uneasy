---
title: "A player who loses their last asset in one war still has to pay for another, and the game freezes: what should happen?"
checked: "Make War's rules and rulings, the assets and main characters rulings and \"one step at a time\" read: surrender is losing that war, and the ruling that nobody reaches a payment owning nothing didn't consider a second war"
---

A player in two wars pays the older one first. If that leaves them with nothing,
the newer war still names them to pay, and every payment is refused. Two ways in,
both run:

- They surrender by choice while still owning something, and an opponent takes it
  as spoils. Seen in a whole game (`make play-games SEED=290`, once in 600; a
  later change to the server may move the seed).
- Paying would destroy their last asset, so the payment is their surrender
  (RULINGS, Make War). Run in a two-war test in the review of PR #543.

The surrender takes them out of that war only. In the newer war the one move left
is to propose peace, which needs every active participant in it to accept, allies
and joiners included. A rejection names them again. So the game waits until they
all accept.

The main character gate can't help: it ranks below the row's costs. The ruling and
the comment on `mwPayBattleCostHandler` both say nobody reaches a payment owning
nothing, which holds for one war only.

**Recommended:** the move that leaves a player with nothing (that payment, or the
spoils taken) also surrenders them in every other war they are in. The opponents
in those wars lose that row's payment from them, and get no spoils: there is
nothing to take, so no claim is opened. It needs no new table and nothing
discovered on a read, the reasons the waiver of 2026-12-01 was turned down. The
other way is to pass over a payer who owns nothing, which leaves them in a war
they can't pay for.

A related fault, which one fix may settle too: spoils that can't be taken today
are only hidden, and come back (`next/war-unclaimable-spoils-come-back.md`).
