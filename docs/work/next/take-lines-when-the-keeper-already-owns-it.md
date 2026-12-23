---
title: "A keeper's take of their own asset still reads \"bob took the peer from bob\""
order: 620
---

A Make Demands keep-assets winner can also be the side being taken from. Nothing
moves then (`takeLockedAssetWrites`, handler/asset_effects.go), but the log still
words it as a take, from a player to the same player:

- Exchange Courtiers, when the target keeps: "bob took the peer … from bob" on
  a make, "bob took … from bob" on an accepted fair trade.
- Spread Rumors, when the victim keeps, or the preparer takes their own asset:
  `announceRumorTake`, same line.
- Clandestinely Liaise's gift, when the partner keeps: the line says it was
  "seized by" them, or "went to" them after a stand-in's take, though it was
  already theirs (handler/plan_clandestinely_liaise_share.go).

The duel already says they keep it (`pduelClaimLine`); word these the same way.
Check Courtiers' mar trade and messy break too. Done when a test drives each with
the keeper as the owner and reads the line.
