---
title: "Should a live draft be kept, so a watcher who arrives late still sees the actor's picks?"
checked: "ADR-006 (live drafts are ephemeral by design; resolution has none) and the private decisions file's 2026-11-30 'Several players acting' block, which deferred this; the live-draft secret rule of 2026-11-16 still applies. None decides whether drafts should be kept."
---

A watcher's copy of the acting player's screen shows their picks in grey as they make them, in plan
preparation and scene setup, through a live draft. The server relays each draft and keeps none
(`hub/hub.go`, `CmdPreparePlanDraft`, `CmdSceneSetupDraft`), and nothing asks for the latest one on
connect. So a watcher who opens the table after the actor has stopped typing sees an empty copy until
the actor next changes something. In an async game that is most of the time.

Found in round 12 (`r12`), which kept live drafts out of plan resolution partly for this reason.
Keeping the last draft per game (in memory, or a table row cleared on commit) would fill preparation's
copy for late arrivals, and would make live drafts in resolution worth building. The draft rule
stays: a draft never carries text that could become a secret.

Is a watcher seeing the focus player's half-made picks worth keeping a draft for?
