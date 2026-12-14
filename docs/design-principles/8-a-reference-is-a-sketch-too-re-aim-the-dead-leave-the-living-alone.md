# 8. A reference is a sketch too: re-aim the dead, leave the living alone

Recorded from the Tier 1 #5 fix (2026-10-27): plans that hold an asset, player
or plan across the delay and act on it as though the board had stood still.

**The tension.** Principle 2 says prep-time *text* is a draft because the board
moves in the three-to-six rows before a plan resolves. A prep-time *reference*
— the peer Exchange Courtiers is after, the asset a rumor is about, the plan a
demand is made against — is the same kind of draft, but it fails differently. A
stale sentence is merely out of date; a stale reference can be acted on. An
audit agent watched Exchange Courtiers hand over a main character in exchange
for a peer that had been destroyed rows earlier.

**The resolution.** The book already says what to do (p.12): *"Targets are
declared while preparing the plan, but things change. When resolving, players are
free to change the target of their plan if the original intent no longer makes
sense."* So at the top of resolution each plan that holds a reference asks one
question — *does the thing I was aimed at still stand?* — and there are exactly
three answers:

- **It stands** → nothing happens. No prompt, no gate, no log line. The check is
  invisible to every game where nothing went wrong.
- **It doesn't, and something valid remains** → the plan pauses and its
  **preparer re-aims**, choosing from a list the server builds. The plan then
  carries on from the top as if it had just begun. The Waiting-On bar names the
  preparer alone.
- **It doesn't, and nothing valid remains** → the plan closes with no effect, and
  the log says why. A plan that fizzles silently reads as a bug.

**What "no longer stands" means is per plan,** read from the rules text and from
what the plan's own numbers are computed from:

| Plan | Stale when | Why |
|---|---|---|
| Exchange Courtiers | the peer is destroyed, **or** is no longer held by the player the plan was aimed at | a trade is a deal with a person: a new holder changes who offers the fair trade, the difficulty, and possibly whether the preparer still wants it, so the pause buys a real decision (confirmed 2026-11-03; the list offers the same peer at its new holder) |
| Spread Rumors | the subject asset is destroyed | a rumor is about the asset, not its holder: a change of owner leaves it valid, and difficulty and the mar actor are read live from the new owner |
| Make Demands | the plan demanded against is no longer pending | a demand claims authority over another plan's *resolution*; there is nothing to claim once it has happened |

**Why not let players re-aim a target that still stands?** That is a different,
voluntary power, and it would put a gate on every plan — someone has to notice,
come back, and say "keep it" (principle 3: name the decision; if the answer is
always "keep", it isn't one). **Ruled 2026-10-27: not built.** The extra clicks
stalling the game are not worth it for so niche a reason; re-aim happens only
when the reference is gone. The one exception is the book's own: a preparer who wins
Make Demands' keep-or-change option may re-aim freely (principle 9).

**Two smaller rulings from the same pass (2026-10-27).** The *preparer* re-aims a
dead target even when a Make Demands keep-or-change-target winner exists — Make
Demands does not give complete control over a plan. And a plan with nothing valid
left to aim at closes with no effect (result NULL, plan token stays on the
shield); that is a very rare event and the log line is enough.

**Deliberately not ruled — a Spread Rumors take whose asset goes stale (2026-11-03).**
The server lapses a take if a named asset moved or was destroyed before the victim
agreed. Normal play gives no real window for that: the game waits on the victim, and
the aggressor's other picks apply only after agreement. Only the victim could do it,
and they could simply refuse. The check stays as a cheap safety net, 409 included.
Don't reopen this unless a real path appears.

**The test.** For any plan that stores an id at preparation: *which live row is
this plan's number or its premise computed from, and what does the plan do if
that row is gone?* "Acts on it anyway" and "errors somewhere deep" are both
wrong; "re-aim, or fizzle with a log line" is the house answer. The shared
helper is `handler/plan_reaim.go` — a plan opts in by implementing
`TargetReAimer` and calling `reaimHoldAtResolve` first in `OnResolve`.
