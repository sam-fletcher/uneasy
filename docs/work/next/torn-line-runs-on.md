---
title: "A torn-note log line runs into its prompt, or ends with no full stop"
order: 345
---

Seen in the chat feed while shooting the Asset peeks board (2026-12-11).
`EmitMarginaliaTorn` (`handler/system_posts.go`) ends its sentence with the
asset's name and no full stop, then appends `brokenAssetPrompt`
(`handler/asset_effects.go`). Two cases:

- **The asset survives:** the prompt starts with a space and the owner's
  name, so the feed reads

  > tobin tore wren's marginalia "Weeps real salt…" on *Seal of the Ninefold*
  > wren, how has the asset changed?

- **The tear destroyed the asset:** `brokenAssetPrompt` returns "", so the
  line simply ends on the asset's name with no full stop.

The plan break logs that go through `brokenAssetDetail` end their flavour
sentence first, so this looks like the one caller that doesn't. Add the full
stop in both cases, and pin both in the log-completeness integration test,
which today only checks that the prompt is there.
