---
title: "Aid or interfere: is Ready a 'done but changeable' pick that stays live, or does Unready stay the way back?"
checked: "DECISIONS 'Screen anatomy' → 'Several players acting' (done but still changeable: still live, pick in gold, a line saying until when, who-line drops you) and board R12VoteChange (the ending vote). Neither says whether Ready on a roll is such a pick: Ready can resolve the roll the moment the last participant is ready, and a changed side or leverage must re-commit dice. RULINGS has no roll-readiness entry. So the ruling's wording fits a vote but not obviously a Ready."
---

Found auditing the group steps against the three states in the watcher-copies build (#197).

As built, `DiceRollPanel.svelte` locks the aid/interfere chips, the banked dice and the leverage cards the
moment a player presses Ready, and the only way back is "Unready". The who-line already drops a readied
player (the server names only players who are not ready). What differs from `R12VoteChange`:

- the controls are disabled, not live, so a change is Unready, the change, then Ready again;
- there is no "until when" line; "Opposing leverages will unready you." sits under every state;
- the footer still says "N of M ready", which repeats the who-line and the clocks.

Not obviously a mismatch to fix, because Ready is not like an ending vote. The last Ready resolves the roll
at once, so a live-while-ready pick would let a player change a side after the dice are already rolling,
and a changed pick must re-commit its dice. The footer's "N of M ready" is also the surprise-resolution
guard: the existing roster comment said a locked-ready player is called out so the actor sees who has been
auto-readied versus still thinking. Dropping the footer's count would bring that worry back.

Is Ready a changeable pick that should stay live (and then how do we guard the resolve), or is Unready the
intended way back? And should the footer's "N of M ready" stay?

Once answered, a build item follows (live-while-ready with its guard, or leaving Unready as it is and settling the footer).
