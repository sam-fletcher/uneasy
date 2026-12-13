---
title: "Let a player revise a secret they wrote, within its row"
order: 150
---

Ruled by the owner on 2026-12-12 (the private rulings, "Secrets and hidden information", and
decisions, "Writing a secret"). Today a secret can't be changed once it's written.

**The rule.** A secret can be revised only:

- by the player who wrote it,
- while they still own the asset,
- while no other player can read it,
- while the game is still on the row it was written on,
- and before the game ends.

Secrets written before the Main Event (the lobby or the Prologue) count as written on Row 1. The
Shake-Up (`current_row` 14) is one window. The game ends with `current_row` still 14, so the end
needs its own check: the row test alone would let a Shake-Up secret be revised after it. Blank
text is refused. Secrets written in plans (Spread Rumors' kept rumor and hidden source, Liaise's
meeting) follow the same rule, and the whole text, opening line included, can be revised. A secret
on an asset a plan is aimed at can still be revised within its window: no plan-based lock.

**"No other player can read it" means no visibility row for anyone but the author.** It doesn't
mean "no visibility rows". An owner can break their own asset (Host Festivity's abandoned peers,
a Shake-Up spend), and the break grants the breaker every secret on the asset. That inserts a row
for the author's own secret too; only the asset-news insert skips the author.

**What it needs.**

- A migration adding the row a secret was written on (`written_row`, nullable). Compute it in
  `CreateSecret`'s INSERT from the asset's game (`GREATEST(current_row, 1)`), rather than passing it
  through each caller. Some callers have no game row to hand, and some run inside a plan's
  transaction. Computing it in the INSERT also makes it atomic against a row advance. The backfill
  sets row 1 on the secrets of games still in the lobby or the Prologue, or in Row 1 of the Main
  Event. A live game's row only moves forward, so that is exact. Every other existing secret keeps
  NULL, which means it can't be revised.
- A `PUT /api/assets/{assetId}/secrets/{secretId}` route. It answers 409 with a reason ("Row 3 has
  begun…" or "Someone has learned this secret…") when a condition has lapsed.
  - Put every condition in the UPDATE's own WHERE, as the row advance does. A plan can grant a
    secret inside its transaction, so a check followed by a plain UPDATE lets a revision land just
    after a grant.
- **Don't copy `UpdateMarginalia`.** It broadcasts the new text to every player, posts the text to
  the log, and checks only the asset's owner. Instead:
  - Use a new `secret.revised` event carrying only the asset and secret ids. Don't reuse
    `secret.created`, because clients add one to `secret_count` on it.
  - Readers refetch the visible secrets.
  - Post a `secret.revised` log line ("alice revised a secret on Ser Ott"), at Trace like the
    marginalia edits, never with the text.
- The board-coverage test snapshots only a secret's existence, so it won't notice a revision.
  Add tests that a second player's socket frames and log never carry the new text, and that each
  condition refuses. Include an owner who broke their own asset: they can still revise.
- **The client needs a flag from the server.** It only holds the secrets it can read, so it can't
  tell whether another player has learned one. Send a `revisable` flag (or "others can read") on the
  author's own secrets in the visible-secrets responses. The `secret.visibility_grant` handler
  already refetches them, which keeps the flag fresh. The row and phase parts could be worked out
  from `written_row`, but one server-computed flag keeps the rule in one place.
- Retinue: a secret you can still revise opens in place when tapped, like a note, with Cancel and
  Save. Saved text matches the text it was opened from. A locked secret isn't tappable. The
  "Write a secret" field's faint line adds "You can revise it until Row N begins." (omitted in
  the Shake-Up). A refused save keeps the typed words and shows the reason.
- Spread Rumors' pre-roll field starts from the kept rumor's secret, fetched once per plan
  (`StateRumor.svelte`). Revising the secret only changes that starting text, so a revision made
  while the field is open needn't reach it. Say so in a comment; don't add a refetch.
