---
title: "Vite 8 stops loading on phones older than iOS 16.4: accept, or keep older phones?"
checked: "Read the decisions on screens, phones and installs, the design principles, and the style guide's browser notes: they settle sizes, layout and passkeys on current phones, never a minimum browser or OS, so this is open"
---

The SvelteKit 3 upgrade (`next/deps-sveltekit-3.md`) brings Vite 8, whose
default build target is Safari 16.4, Chrome 111 and Firefox 114. Today's Vite 6
targets Safari 14, Chrome 87 and Firefox 78. We set no `build.target`, so after
that PR iPhones on iOS 14.0 to 16.3 (16.4 shipped in March 2023), and Android
phones on Chrome 87 to 110, stop loading the app. Phones older still can't
load it today either.

- **Accept Vite's default** (recommended). It is the smallest, fastest
  bundle, and nothing tells us a player is on an older phone.
- **Keep older phones working.** Set `build.target` lower in
  `vite.config.ts`. The bundle grows a little, and the app may still use
  newer browser features the transpiler can't rewrite, so it would need
  testing on an old device.

The answer goes into the SvelteKit 3 PR.
