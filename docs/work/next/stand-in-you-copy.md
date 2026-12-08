---
title: "Fix the copy where a stand-in or keep-assets winner reads \"you\" for the preparer"
order: 73
---

From the "you" audit (`notes/dazzling-proskuriakova-fdc894.md`, 2026-12-08). Each case below is copy a
stand-in (the Make Demands perform-steps winner) or a keep-assets winner reads, where "you"/"your" names
the preparer. The Propaganda, Things We Share and Secrets We Keep cases were rendered from the stand-in's seat
(`standInFixture.ts`, seat 2) and read as quoted; the two buffets were read from source (their tabs sit in a closed
disclosure).
Fix each with `planActors(plan, plans)` or the neutral wording the plan's other lines already use, and add
the case to `plans/standInLines.test.ts` (render every seat, with and without the demand).

**Spread Propaganda** (make and mar, post-roll)
- `propaganda/PickOptions.svelte:197`: `optLabel = amChoiceActor ? opt.label : (opt.summary ?? opt.label)`.
  A stand-in is `amChoiceActor`, so they get the second-person labels from `plans/shared.ts:130,135,140`: "A peer
  leaves your retinue (give to another player)", "Keep your head down — next plan cannot involve esteem", "Word of
  your laughable ideas gets around — break yourself". Each "your" is the preparer's. Use the `summary` unless the
  viewer is the preparer (the Seek and Rumors panels do it as `isActor && scene.isPreparer`). Reader: the stand-in,
  on the mar's picker.
- `propaganda/CreateArtifact.svelte:55`: the heading "Your message sets society ablaze". Reader: the stand-in on a
  make; the message is the preparer's. The form also never says who receives the artifact, though
  `plan_spread_propaganda.go:456` hands it to the keep-assets winner. Name the recipient the way `decree/Enact.svelte`
  does ("the resource it creates for ...").

**Exchange Courtiers** (the "What can happen?" reference, read by every player on the resolve panel)
- `courtiers/shared.ts:31-60` (`EC_BUFFET_TABS`) is the one buffet still in the preparer's second person: "You take
  the targeted peer.", "based on how much you beat the difficulty by", "They break one of your assets.", "based on
  how much you missed the difficulty by". It names the preparer to everyone who isn't the preparer: the stand-in, the
  keep-assets winner (who actually receives the peer), the target, other players. Rewrite it viewer-neutral, as the
  other plans' buffets are (Spread Rumors' says so in a comment; `plans/buffets.ts` is third person throughout).
  The make list the stand-in picks from already has a neutral twin (`neutralDesc`), so the two should agree.
  The same tab text is drawn in `courtiers/PrepForm.svelte:188`, where the reader is the preparer, so leave the
  preparer's own screen as it is if that is simpler.

**Chronicle Histories**
- `histories/shared.ts:32`: the Make tab's "Choose X options equal to your result:" (the shared buffet). Reader: any
  player but the preparer, including the stand-in who picks. "the preparer's result", or "the dice result" as Seek's
  and Spread Rumors' buffets say.

**Clandestinely Liaise** (Things We Share, Secrets We Keep: a stand-in holds the preparer's seat)
- `liaise/ThingsWeShare.svelte:286`: the empty picker for "Look at secret": "Your partner has no assets with
  secrets you can't already read." Reader: the stand-in, who fills the preparer's seat (verified in the render). The
  "partner" and the "you" are both the preparer's. The sibling labels already avoid "your partner's"
  (`ThingsWeShare.svelte:93`, and the test "names no 'your partner'"); this message was missed.
- `liaise/SecretsWeKeep.svelte:127`: "Each of you picks one of your own assets to hold the secret of this meeting".
  The stand-in reads this directly above "You hold ravi's side of this meeting — pick one of ravi's assets", which
  contradicts it. And the ends note at `:191`, "When you have both kept a secret, Things We Share begins.", reads
  as the stand-in keeping two secrets. Reword both for the stand-in's seat (`seats.actingForPreparerSeat`).

Not in this item: the wording questions the audit left to the owner are in
`questions/stand-in-writes-in-first-person.md`, and the server refusals are in `stand-in-you-server-refusals.md`.
