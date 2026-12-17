---
title: "Don't answer 500 to an asset change that saved, when its row can't be read back"
order: 323
---

**Rare:** needs a database failure.

`UpdateAsset` ([assets.go](../../../handler/assets.go)) renames an asset or
changes the main character, then reads the asset back to announce it. If the
notes or the secret count can't be read, it now announces the bare row and
answers 200 (`loadAssetEnriched`). If the row itself can't be read it still
answers 500, "could not reload asset", which tells the player the change
failed when it had saved, and skips the broadcast and the row-state
recompute the change owed the table.

It was left alone because that line puts the error's text in the answer, which
the error-text session (the PR that stops 500 answers carrying the database's
text) owns. Once that has merged, answer from the asset as the
request left it (`asset` already carries the new name and main-character flag),
send it as the `asset.updated` row (the client merges it), and always run the
row-state recompute. Retrying the move is harmless in the meantime: both
changes are idempotent, though a repeated main-character request announces
nothing.
