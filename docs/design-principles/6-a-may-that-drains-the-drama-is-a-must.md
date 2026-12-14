# 6. A "may" that drains the drama is a "must"

Recorded from the owner's ruling on Exchange Courtiers' messy break
(2026-10-26, audit rules question 4). **Explicitly provisional** — the owner
offered it as a working rule, not a clean one; see Open tensions.

**The tension.** The rules are full of "may" and "can": the target *may*
break one of your assets, a guest *can* insist on a mar. Read literally,
each is optional and the app owes the player a visible decline. But every
decline is a chance to be gracious, and graciousness reduces the drama.
Making all of them optional is a footgun: the game gets more boring one
polite refusal at a time.

**The resolution.** Offer the decline only when **declining is itself a
political act** — when a character has an in-fiction reason to pass up the
chance to make someone's life harder (an alliance to protect, a debt to
call in later, a reputation for mercy). Then declining is a move, and the
app should allow it. Where no such reason exists, the game forces the
drama.

There is a second, sharper test that settles many cases outright: **if the
option's name asserts that something happened, it happens.** An Exchange
Courtiers make with "Messy" chosen means the exchange *got messy*. If the
target could decline the break, the fiction would contradict the text that
was just put on the table.

**The test.** For any "may" or "can":

1. Does the option's name or description assert an outcome? If declining
   would make that assertion false, it is compulsory.
2. Otherwise: is there a plausible in-fiction political reason for the
   character to decline? If yes, offer a decline (and log it — declining is
   a public move). If no, force it.

**A corollary on escape hatches.** "It's compulsory" is only safe if a legal
target always exists. Check the invariant before adding a hatch rather than
adding one by reflex (principle 4): every player always holds a main
character, which always has at least one intact marginalia, so a *single*
compulsory break of a player's asset always has a target. The invariant can
lapse **inside** a resolution, because the replace-your-main-character gate
waits for the in-progress plan to finish. So a *repeatable* break of one
player's assets can still exhaust them — which is why Spread Propaganda's
"break yourself" needed its forfeit route and Exchange Courtiers' messy
break does not.

**Worked case — Exchange Courtiers "Messy" (2026-10-26).** Compulsory, as
the app already has it. Test 1 decides it: the option is called Messy.

**Worked case — Host Festivity's guest who "can insist" on a mar
(2026-10-27).** Compulsory, as built — but the reasoning is worth keeping
because test 2 did *not* settle it. A guest allied with the host plausibly
has a political reason to spare them, which argues for a decline. Against
that: the rules text slides between players and characters ("players are
guests"), and none of the host-mar options has one *character* doing harm
to another, which suggests the insisting is a **meta-level** act by the
player, not a choice made in the fiction — and test 2 only asks about
in-fiction reasons. The owner called that argument weak on its own; the
tiebreakers were that it is what's built and it is one less button.

The lesson for the principle: before applying test 2, ask **whether the
"may" belongs to the player or to the character.** A
has no in-fiction politics to weigh. (This is the same player/character
split as principle 5, arriving from the other side.)

**Worked case — Propose Duel's take on a mar (2026-11-03).** Ruled optional: the
opponent may spare the loser, all or nothing (the count stays exactly the
difficulty), and sparing is logged as a public act. Test 2 settles it: mercy to a
beaten rival is a clear in-fiction political move. It adds a decision on a mar,
including the cases that apply automatically today; principle 3 allows that, because
the choice is real.

**Worked cases — Host Festivity (2026-11-03).** The host may end the event with
earned makes unclaimed: declining spoils can be a political act, and this removes a
gate. An unclaimed disagreement peer stays broken automatically: declining only loses
the peer, so there is no decision to offer.

**Worked case — Spread Propaganda mar (d), counter-propaganda (2026-11-03).** The top
interferer gets one step: state your message and open the roll, or decline. Declining
is a real political act, because a flop would hit them. The book treats it as a plan
they prepared, and principle 1 says the message is what helpers and interferers
decide on, so the new gate earns its stall.

**Worked case — losing the last peer mid-resolution (2026-12-01).** The owner kept the
replacement gate where it was, after the plan, the row's cost of battle or the phase,
rather than pausing at once. So the lapse this corollary describes is deliberate, not a
gap. Walking every way to lose the last peer found two places that need what the lapse
removes, and each got a fallback:
- Host Festivity's "break yourself" is greyed, with its reason (principle 3's agency
  limit). It isn't passed, so the host can't dodge an insisted mar.
- A war payment that would destroy the payer's last asset is a surrender (amended
  2026-12-02 from a waiver, which needed machinery out of all proportion to the case). A festivity duel challenge against a player
  with nothing is refused, using the forfeit route's server re-check.

Details are in RULINGS, Assets and main characters.

## Register: rules-optional choices the app makes compulsory

The owner asked (2026-10-27) for a standing record of every place the rules
make something optional and the app doesn't allow declining it, so each
decision can be revisited deliberately rather than rediscovered. Add to it
whenever one is found or ruled.

Swept 2026-10-27 against every plan page of the rulebook (quotes are the
book's, page numbers printed).

| Plan | Book text | App | Status |
|---|---|---|---|
| Exchange Courtiers | Messy — "The target player may break one of your assets" (p.48) | break required before completion | **Ruled compulsory** 2026-10-26 (test 1: the option is *called* Messy) |
| Host Festivity | a make-rolling guest "may insist that the host choose one option from the mar list at any time" (p.61) | IOU blocks ending the event | **Ruled compulsory for now** 2026-10-27 (meta-level reading + already built + one less button) |
| Host Festivity | "the host may choose one option from the make list for each guest that either rolled a mar or opted out" (p.61) | event can't end until every earned make is taken (`EventEndable`) | **Ruled optional** 2026-11-03: the host may end with spoils unclaimed. Built 2026-11-04 |
| Host Festivity | an unclaimed disagreement peer: "you may break them to take them back into your retinue" (p.61) | broken automatically at end of event | **Ruled compulsory** 2026-11-03: declining only loses the peer, so there is no decision |
| Spread Propaganda | mar (d): the top interferer "may make a roll now as if they had prepared this plan" (p.58) | a plan is created for them already resolving; no decline | **Ruled optional** 2026-11-03: one step, state your message and roll, or decline. Built 2026-11-04 |
| Propose Duel | "On a mar, your opponent may take a number of staked assets from you equal to the difficulty" (p.60) | take is exactly the difficulty; a forced claim auto-applies | **Ruled optional** 2026-11-03: spare the loser, all or nothing, logged. Count stays exactly the difficulty. Built 2026-11-04 |

**The other direction — optional in the book, not offered at all.** Host
Festivity: *"If there's ever a question of turn order, players may insist
that players below them on the esteem track roll (or opt out) before them"*
(p.61). The app enforces no order beyond one roll at a time, and offers no
way to insist on one. **Ruled 2026-11-03: stays unbuilt.** It is a social matter
players can settle in chat (principle 4).

Spread Propaganda's mar lets the same option be picked repeatedly (p.58). The app
caps "keep your head down" and counter-propaganda at one. **Ruled 2026-11-03: both
caps stay, as deliberate deviations.** See principle 7's worked case for the first;
the second avoids a second recursive plan. The picker shows the reason, and the
server enforces the head-down cap too.

**"May"s the app already honours**, listed so the sweep can be seen to be
complete: Propose Decree's council attendance (`decline-council`) and mar
amendments (`skip-amend`); Exchange Courtiers' Riposte "whom you may first
break" (break or surrender); Make Demands' mar "may immediately prepare …
or elect to" (counter or waive); Spread Rumors' prep "optionally write the
rumor … secretly"; Host Festivity guests opting out of the roll; Make War's
uninvited players joining "at their discretion"; Propose Duel's champions.
