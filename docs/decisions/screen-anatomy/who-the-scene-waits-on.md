# Who the scene waits on (owner, 2026-12-22)

Ruled in conversation, then on the "Who the scene waits on" board (canvas https://claude.ai/artifact/JUEPkniNk5TE2Bu3uLhxib; page `p1` the shared scene from five views and as built, `p2` the ending's heading and the reply against the button). The trigger: a playtester running a scene thought they were playing every character. The who-line named the scene's owner alone from start to finish, and everyone else, the players in the scene included, saw a faded copy of that player's screen (`SW1-10`, `SW1-11`). Not built yet: `docs/work/next/scene-waits-on-everyone.md`.

**Scope: turn scenes.** A plan's own scene (Host Festivity's and the others) waits on what its plan waits on, as before. "The scene's owner" below is the focus player who set it; "the owner" alone is the project's, as in every record here.

*Who it waits on*
- **The game waits on, together:**
  1. every player with no character in the scene, while any character in it is free, until they claim one or press "Sit this one out";
  2. every player in the scene, except whoever last spoke in character and anyone who has pressed "Nothing to add". An @-mention ends either exception, until they next speak or press it;
  3. if that leaves nobody, the scene's owner, even if they spoke last.
- **A free character keeps waiting on the others even when someone else is already in the scene.** The owner's reason: if the scene's setter put a peer in it, they likely need someone to play them. A player who already has a character isn't waited on for a free one, but may still claim it.
- **Only speaking in character passes the turn.** Table-talk doesn't, and neither does claiming a character. Setting the scene counts as the scene's owner speaking, so a new scene opens waiting on everyone else. A player with two characters is waited on once, and speaking as either passes it.
- **"Nothing to add" and "Sit this one out" hold until something undoes them:** a second tap, speaking again, claiming a character, or an @-mention in the scene. So asking bob a direct question always leaves the game waiting on bob. Pressed, each is the green outline with "✓ (tap to undo)" ([Done, but you can still change it](done-but-you-can-still-change-it.md)). Someone who has just spoken sees the plain button, not the tick: they haven't said they are finished. The owner ruled out "Done" and "Ready" as the words.
- **None of it blocks End Scene.** The scene's owner can end it at any time, whoever it is waiting on, once the summary is written (required, as before; [Setting a scene](setting-a-scene-prompts-and-suggestions.md)).
- **If everyone sits out, nothing special happens:** no ping and no disabled button. The wait goes to whoever is in the scene, or the scene's owner if they are alone; the free peer's card says "Nobody is playing them", and they can still be claimed.
- Rejected: waiting on the scene's owner alone with a separate line naming the others in the scene, and changing only the pings (both leave the who-line saying the scene is one player's to play).

*What it sends*
- **The scene's own start ping goes.** The people it reached are now waited on from the start, so they get the ordinary reminders. Its wording ("alice began a scene with *Ser Ott*") moves to the first reminder of a wait that began with the scene, so the scene's owner never gets it; every other reminder about a scene mentions the scene. An @-mention still pings as anywhere.
- **A player's reminders start again when they speak, not when someone else does.** Otherwise a lively scene would keep putting off the reminder of the one player who is away.
- **The mark is the red badge on Play,** as for any move, in place of the red dot on Chat at the scene's start. The play area now has a button to the chat, so Play is the right door.

*What it shows*
- **One shared play area; only the part below the situation changes with the viewer.** The time, place, cast and situation are the same for all.
- **In the scene (`SW2-13`):** "Reply in chat" with "Nothing to add" beside it, and under them "alice decides when the scene ends." These players never see the ending section.
- **No character, and one is free (`SW2-15`):** "Claim a character" with "Sit this one out" beside it. The button opens the chat with the list of characters showing. Claiming itself stays in the chat's speaker list ([Setting a scene](setting-a-scene-prompts-and-suggestions.md)); rejected: a claim button per peer in the play area.
- **The scene's owner (`SW2-10` to `SW2-12`):** "Reply in chat", centred, then the ending.
- **The reply is a button, filled only while it is the viewer's move** ([The square buttons](the-square-buttons.md): filled is the step's next move, an outline is anything else). So for the scene's owner, nothing is filled when it isn't their move. When it is, End Scene is filled if every other player in the scene has pressed "Nothing to add" and nobody still owes an answer on a free character; otherwise "Reply in chat" is. Alone in a scene with nobody left to ask, End Scene is filled from the start. Players who are only watching don't count (carol, `SW2-12`). The owner worried that players would lean towards "Nothing to add" beside a plain chevron row. Rejected: the chevron row, with the button centred (`SW1-02`) or at the left (`SW2-02`); the way out is still the loudest thing there. The cost, accepted: no chevron says the button leads elsewhere, so the words "in chat" do.
- **The two buttons share one line, and neither label wraps.** With three characters present they then end just above the tab bar on a 375 × 812 phone. Once pressed, the longer green label takes a line of its own (`SW2-14`).
- **The ending is headed like "While you wait":** "When you're satisfied" in bright gold in the who-line's style, over "End the scene" at the step heading's size. It replaces FOR THE PUBLIC RECORD between hairlines, and it reads the same in every state. Once everyone else is finished, a line under it says so ("bob and dan have nothing to add."). The field's label is "A summary for the Public Record", with no colon, as every field label. Rejected: "While you wait" itself (ending the scene is the scene's owner's to do whether or not anyone is waited on).
- **End Scene is centred in both its looks,** so it doesn't move when it becomes the filled button.
- **A player in the scene keeps their own live screen even while the who-line names others** (`SW2-14`): they can speak at any time, so they are never a watcher.
- **A watcher's copy is always the scene owner's screen (`SW2-16`),** never the first-named player's. The board's recommendation, accepted: an exception to "Whose screen" in [Several players acting](several-players-acting.md): the players waited on change with every message, and a copy that followed them would keep changing under the watcher.
- **No motion of its own,** unless playtesting shows a need.

**Follows from the rules above, not drawn:** a player sitting out while a character is still free keeps their own live screen, with "Claim a character" as an outline and the green "Sit this one out ✓ (tap to undo)"; once no character is free they are a watcher. The line under the ending's heading names only the players who pressed "Nothing to add", and isn't drawn when there are none.

**Settled in review, after the owner signed the board off, and listed for them in PR #555:** a mention puts back a last speaker who had pressed nothing (the owner was shown only a mention clearing a press); claiming a character clears that player's answer; and only a wait that began with the scene gets the opening wording.
