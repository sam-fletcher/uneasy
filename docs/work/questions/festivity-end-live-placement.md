---
title: "Host Festivity: once the event is endable, is End the step itself, and does a guest's copy show it greyed?"
checked: "The tracker item that ruled the move (ruled 2026-12-02: drawn below the copy under its own sub-heading, only once the server would accept it), and the watcher-copy recipe in docs/STYLE_GUIDE.md. The ruling places the move below a copy. It does not say what a guest sees when the host is the one the game waits on."
---

Once the event is endable the game waits on the host (the who-line reads "Waiting on <host>"), so
End the event is the step itself, not a move beside it. Two questions follow.

1. **A guest's copy of the host's screen.** Should End show there, greyed, as part of the host's step?
   This PR draws nothing there: the copy is the host's screen greyed, and the End button belongs to the
   host. The 1:1 copy rule would draw it greyed.
2. **The host's own live screen.** Should End sit in the step's body with the other controls there, or
   under the "Your move" sub-heading like the host's own makes? This PR keeps it in the body.
