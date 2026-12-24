---
title: "What may a player still change once the game has ended?"
checked: "Rulings read: Secrets and hidden information (a secret can't be revised after the end, 2026-12-12), Assets and main characters. Decisions read: Chat and the action log (chat goes on after the end, in a window of its own) and Screens outside a plan. None covers writing a new secret, or editing an asset, a law or a rumor, after the end."
---

Revising a secret is refused after the end. As read in the code (not tried), these have no such check, so the
server still accepts them:

- writing a new secret (`WriteSecret`, `handler/assets_secrets.go`);
- adding or rewording a marginalia, or renaming an asset (`AddMarginalia`, `UpdateMarginalia`, `UpdateAsset`);
- editing a law or a rumor (`UpdateLaw`, `UpdateRumor`, `handler/laws_rumors.go`).

**Recommendation:** refuse all of them once the phase is `ended`, and hide their controls. The record then stays as
the game left it, and chat stays open for an epilogue. The other choice is to allow everything but secrets, so that
players can still fix a typo.

The build either way: one shared check that answers 409, a test per route, and the controls hidden to match ("+ Write
a secret" in `RetinueView.svelte`, the Edit buttons in `LawsRumors.svelte`).
