# Rules session: losing your last peer

The owner asked whether anything stops making sense when a player loses their last peer mid-plan and
doesn't get a new one straight away. They also asked whether pausing at once is less disruptive than
waiting. This session walked every way it can happen and put the answer to the owner. The owner then
ruled on 2026-12-01. No product code changed.

## What was ruled

The rulings, with their reasons and what lost, are in the private rulings file: Assets and main
characters, Host Festivity, Make War and Shake-Up. A worked case went under design principle 6. In short:

1. **Wait.** A player left with no main character replaces it once the plan, the row's cost of battle or
   the phase is over. This is how the app already works, and it matches the book's own example. Pausing
   at once, or after the current step, lost. Either would stall a plan on someone who isn't its actor and
   force a conscript that the plan's end might have made unnecessary. A festivity can hand a peer back
   before it ends.
2. **No early routes.** Until the replacement gate opens, the server refuses both conscripting and
   promoting.
3. **Shake-Up.** A player left without a main character stays without one to the end.
4. **Festivity "break yourself" with no main character** is shown greyed out, with its reason. It doesn't
   pass, so the host can't dodge an insisted mar.
5. **Nothing left at all.**
   - A war payment owed by a player who owns no assets is waived, with a log line.
   - A festivity duel challenge against a guest with nothing to stake is refused.

## The walk

| Plan or phase | Can the last peer go? | Does a later step need it? | Today |
|---|---|---|---|
| Exchange Courtiers, Spread Rumors, Spread Propaganda, Clandestinely Liaise, Propose Duel | yes | no; the repeatable picks have forfeit routes | works |
| Host a Festivity | yes | "break yourself" and the duel stake | errors (400, or 500 for the host's insisted pick); a duel against a player who owns nothing stalls |
| Make War, cost of battle | yes | needs any asset, not a peer | stuck if the payer owns nothing |
| Shake-Up | yes | no | no gate; the server accepts a conscript, though no screen offers one |
| Prologue, main character swap, the other five plans | no | — | — |

## What's next

Three build items in `docs/work/next/`:

- `main-character-routes-wait-for-the-gate.md` (Haiku)
- `festivity-no-main-character-fallbacks.md` (Haiku)
- `war-cost-waived-with-nothing-left.md` (Sonnet: how to post the line once is left open)

They touch separate files, so they can run in parallel.

PR #207's drafts (a walk of every peer picker, and a question about conscripting mid-plan) weren't reused.
This session did the walk, and the owner answered the question.

No questions are left open.
