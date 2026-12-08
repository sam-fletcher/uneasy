---
title: "Liaise \"Look at secret\" lists assets by what the stand-in can read, not the preparer"
order: 86
---

Found while fixing the stand-in "you" copy (`notes/stand-in-you-copy-8cf320.md`). Not fixed there: it touches
hidden information, so it is its own change.

**The mismatch.** `frontend/src/lib/components/plans/liaise/ThingsWeShare.svelte:76` (`hasUnknownSecret`, used at
`:279`) keeps an asset in the "Look at partner's secrets" picker only if the **viewer** has a secret on it they can't
read yet (`hiddenCount(a, secretCounts.known(a.id)) > 0`). The server grants the learned secrets to the **seat the
pick is made for**: `applyLookAtSecret` (`handler/plan_clandestinely_liaise_share.go:55`) calls
`GrantSecretVisibilityForAsset` with `choice.PlayerID`, which is the preparer's seat. When a Make Demands
perform-steps winner stands in for the preparer, there are two readers:

- **The typist** (the stand-in) decides what the picker lists, from their own known secrets.
- **The learner** (the preparer) is who actually gains the secrets, and is who the empty-picker line now names
  ("<partner> has no assets with secrets <preparer> can't already read").

So the picker can list an asset whose secrets the preparer already reads (the stand-in doesn't), or leave out one the
preparer can't read but the stand-in can, and then say the preparer has nothing to learn. The stand-in's own client
does not hold the preparer's known counts, and must not: they are viewer-scoped, a hidden-information boundary.

**Done when.**
- The list and the empty message are about the same reader: the seat the pick is made for.
- Whichever way it is fixed, no secret *text*, and no known-count of the preparer's that the stand-in may not see, reaches
  the stand-in's client. Likely shapes, for the owner to pick between if the choice isn't obvious: list by existence
  (`secret_count > 0`) for a stand-in, as a watcher's copy already does (`ctx.copy` in `hasUnknownSecret`), and say so
  in the empty-state line; or have the server mark each asset as having something the learner can't read yet.
- `standInLines.test.ts` renders the picker for the stand-in, with the preparer already reading one asset's secret and
  the stand-in not, and pins the list.
- `look_at_secret` still refuses an asset with nothing to learn, if the server does today; check it agrees.
