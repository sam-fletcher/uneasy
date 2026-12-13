---
title: "Refuse writing a secret once the game has ended"
order: 150
---

`POST /api/assets/{assetId}/secrets` has no phase check (`WriteSecret` in
`handler/assets_secrets.go`), so after the game ends a player can still write a new secret on an asset
they own: the route answers 201. Revising one is already refused then (`revisable_secrets`).

What it needs:

- A 409 from the route when the game's phase is `ended`, with a test.
- The retinue's "+ Write a secret" line hidden in that phase (`RetinueView.svelte`), so there is
  nothing to tap that will be refused.

Plans write secrets through `createSecret`, but no plan resolves after the end.

No ruling covers writing after the end; revising after it is ruled out. Confirm with the owner if
refusing the write too reads as more than a gap.
