---
title: "Skip the asset-news read before the Main Event"
order: 235
---

The page asks `GET /seen/assets` after every asset event, the Prologue's
included. The server records no news before the Main Event (the phase check
in `handler/asset_news.go`), so in the Prologue the read always comes back
empty.

Done when: the Prologue makes no `/seen/assets` read, the Main Event's first
row still makes one, and `prologue_claim.spec.ts` asserts zero news reads for
the claim rather than at most one. Found while fixing that spec in #311
(`docs/work/notes/serene-swirles-2080bf.md`). The reasoning for the read at
all is in `frontend/src/lib/assetNewsState.svelte.ts`.
