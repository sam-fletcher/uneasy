---
title: "Refuse every change to a game that has ended, and hide the controls"
order: 338
---

The owner's ruling of 2026-12-24 (RULINGS, Turns, scenes and the record, "Once the game has ended nothing in it changes").

Tried on 2026-12-24 on a finished dev game: writing a secret (201), adding marginalia (201), rewording it (200) and
renaming an asset (200) all go through. Read, not tried: `UpdateLaw` and `UpdateRumor` (`handler/laws_rumors.go`) and
`CreateSceneEntry` (`handler/record.go`, `POST /api/tables/{id}/rows/{row}/summary`) have no phase check.

- **Server:** one shared check that answers 409 once the phase is `ended`, on `WriteSecret`
  (`handler/assets_secrets.go`), `AddMarginalia` and `UpdateMarginalia` (`handler/assets_marginalia.go`), `UpdateAsset`
  (`handler/assets.go`), `UpdateLaw`, `UpdateRumor` and `CreateSceneEntry`, with a test per route. Read the rest of the
  route list (`cmd/server/testdata/routes_prod.txt`) for any other write that still goes through. Check it where the
  write happens, so a request that waited while the game ended is refused too. `ReviseSecret` already refuses, and chat
  stays open.
- **Screen:** in `RetinueView.svelte`, the rename, "+ Add a marginalia", rewording and "+ Write a secret" go, and so do
  the at-risk red and the "3 assets need marginalia. One break could destroy them." line; the chips already lose their
  at-risk mark at the end. In `LawsRumors.svelte`, the Edit buttons go.
- **"☆ Make main character" goes too** (the session's reading: it is one more change to a finished game).
  `mainCharacterOffered` (`lib/mainCharacterSwap.ts`) returns true at `ended`, and `retinuePieces.test.ts` pins that:
  change both. The server already refuses the swap there, so only the control is left.
