---
title: "Blue dot: a Liaise keep-secret a stand-in writes should be news to the asset's owner"
order: 300
---

Clandestinely Liaise's "keep a secret" step stores the secret as written by the seat's
player, the asset's owner, whoever types it
(`plan_clandestinely_liaise_phases.go`, `createSecret(ctx, q, asset.ID, seat, ...)`). When a
Make Demands perform-steps winner writes it in the preparer's place, the preparer becomes the
secret's author without having written it.

The blue dot on changed assets never counts a secret you wrote as one you learned (the grant
queries skip the author), so this secret never lights the preparer's eye or secret line,
although its text is new to them.

What done looks like: the secret records who typed it, or the grant records a
`secret_learned` for the seat when a stand-in wrote it, so the owner sees the dot. An
integration test drives the keep-secret step as a stand-in and checks the owner's unseen news.
Check first that no other reader relies on a Liaise secret's author being the seat (the
secrets list, the hidden-information rules for who may read it).
