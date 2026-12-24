# What counts as a plan

A row in `plans` gets every rule about plans. So store something there only if the book treats it as a plan. Written 2026-12-24, after a delayed newcomer's arrival was moved out.

**What it cost.** A newcomer Make Introductions delayed was stored as a second Make Introductions plan on a later row. Nobody had prepared it, but:

- Make Demands could aim at the arrival.
- It counted as its player's "next plan", so it lifted the esteem ban a Spread Propaganda mar gives.
- It took a turn and a follow scene.
- Its line on the Public Record opened nothing while it waited, because it had no "prepared" post.
- The log said a plan had succeeded.

Exempting it from one rule at a time never ends, because the next rule about plans forgets it.

**The test, before calling `CreatePlan`:** does the book say that it is prepared, or that a plan resolves? If not, give it its own table and its own step on the row, as a war's cost of battle has and a delayed newcomer now has (`late_arrivals`, `handler/late_arrivals.go`).

**Four rows the game makes itself pass the test:**

| Row | Why it is a plan |
|---|---|
| Clandestinely Liaise's next meeting | the preparing step is repeated for it |
| A counter-demand | the target prepares Make Demands |
| A festivity's duel | Propose Duel resolves at once, skipping its delay |
| Spread Propaganda's counter | they roll as if they had prepared it |
