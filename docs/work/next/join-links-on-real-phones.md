---
title: "For the owner: join links on real phones and chat apps"
order: 97
---

Join links (branch `claude/join-links`) were verified only in desktop Chrome, with a stubbed
`navigator.share` standing in for a phone's share sheet. The share sheet, chat apps' handling of a
link, and in-app browsers can't be driven from here. Once it has deployed, check these and delete
this file (or edit what's left) in the coordinator's next setup PR.

- [ ] In a lobby on an iPhone, "Invite friends" opens the iOS share sheet with only the link in it;
      the same on an Android phone.
- [ ] Sent in Messages and WhatsApp, the link shows the Uneasy card, and tapping it opens the
      table's join page (not the homepage).
- [ ] Sent in Facebook Messenger, tapping the link opens it as pasted, `/join/<code>`, not the
      homepage.
- [ ] Opened inside a chat app's own browser (Messenger, Instagram) by a signed-out friend: Sign up
      works there, and they land seated. If a passkey can't be made in that browser, the password
      route still gets them in.
- [ ] On a laptop, "Invite friends" says "Link copied." and the clipboard holds the bare link.
