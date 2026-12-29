---
title: "Host Festivity: a failed Make can lose its error line while it's still owed"
order: 32
---

Occasional, and from reading only: check it first. While guests still owe a move, the host's Makes are drawn inside a
copy of the waiting guest's screen, and `ResolvingCard.svelte` rebuilds that copy when the guest changes. The error line
and the busy state live in `HostChoosing.svelte`, so a rebuild drops both: the host's Make failed, the form is still
filled, and nothing says so.

To reach it, the host's connection misses a guest's turn, their Make fails, and the load that follows brings the turn.

**Done when** it is reproduced or ruled out. If real, the line and the busy state live where `unanswered` does, outside the
copy, with a test; look at `InsistFlow` too. Found by re-reviewing #635.
