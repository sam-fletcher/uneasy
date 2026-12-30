# Who the chat box speaks as

**In a scene the box starts on your first peer (owner, 2026-12-27).** "I think it'd be helpful if players with peers in a scene have their first peer automatically selected in the dropdown. It'll [help] teach new players about the existence of 'Says/Does'." The box started on yourself, and Says / Does shows only for a peer, so new players missed both. The first peer is the first in the list (the focus player's main character, then the peers you speak for). The rules are in `frontend/src/lib/chat/chatSpeaker.ts`.

**The coordinator's reading, not put to the owner:**

- The box starts with Says. With no peer you start as yourself.
- Your own pick wins for the rest of that scene, yourself included, through a reload and a switch of tabs. The next scene starts on your first peer again.
- Nothing changes who speaks under your typing: if a scene starts, or its peers load, while there are words in the box, the speaker stays until the box is empty. The same for a draft restored on load. A line sent in character by mistake passes the turn, and no edit can change who spoke.
- Every kind of scene. A claim, a scene ending and a destroyed peer move you as before.
- Says / Does is kept for the scene it was chosen in, and the next scene starts on Says.
- Words left in the box from an earlier scene speak as yourself: table talk by mistake is the cheaper one.

**The build session's reading, not put to the owner:**

- Words put back, or returned by a deleted message, speak as it did if they can, for those words only: your pick stands.
- The pick is kept on the device, like a draft: until 14 days after you last picked or started a message.
