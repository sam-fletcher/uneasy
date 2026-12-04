---
title: "For the owner: passkeys on a real iPhone"
order: 96
---

Passkey sign-in (PR for branch `claude/mystifying-lalande-e965fa`) was verified end to end only in
desktop Chrome, with its virtual authenticator standing in for Face ID. Safari, the iOS passkey
sheet and the home-screen app can't be driven from here. Once it has deployed, check on an iPhone
and delete this file (or edit what's left) in the coordinator's next setup PR.

- [ ] In Safari, Sign up leads with "Sign up with a passkey"; it shows the iOS "save a passkey" sheet
      and lands on Profile, where Password reads "Not set".
- [ ] Log out, then "Log in with a passkey" in Safari: one Face ID, no name typed.
- [ ] Add Uneasy to the Home Screen and open it (its own login, signed out): "Log in with a passkey"
      offers the same passkey, and one Face ID signs in.
- [ ] Profile → Add a passkey on an account that already has one on this phone says the device
      already has one, rather than making a second.
- [ ] On a Mac or a Windows laptop with no passkey of its own, "Log in with a passkey" offers the
      phone (a QR code), and scanning it signs in.
- [ ] On a slow connection, both passkey buttons still open the Face ID sheet. Each tap asks the
      server for a challenge before it asks the phone, and Safari may stop treating the tap as the
      player's own if that answer is slow. Try on weak mobile data, or with Settings → Developer →
      Network Link Conditioner set to "3G" (the Developer menu appears once the phone has been
      connected to Xcode). If a button says "No passkey was used" or "No passkey was made" without
      the sheet ever appearing, that's this: tell the coordinator. The fix is fetching the login
      challenge before the tap.
