---
title: "After a surrender's spoils are taken, other players' pages still show the old owner"
order: 343
---

`take-surrender-asset` announces the secret grant and `war.asset_seized`, and no
`asset.taken`. On `war.asset_seized` the page reads the plans and the war again,
not the assets (`frontend/src/routes/table/[id]/ws-handlers.ts`), so until
something else reloads them everyone but the taker may see the asset in the
surrendered player's retinue. A second claimant who picks it is refused, and that
refusal does reread. Seen in a browser: four seconds after one claimant took an
asset, the other's live page still offered it. `main` sends the same events.

The likely fix is to send `asset.taken` from the take, as every other transfer
does (`takeAssetEffect`, `handler/asset_effects.go`).
