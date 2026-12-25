---
title: "Should Chronicle Histories' \"Set the scene\" field have the \"Laws, rumors and tones\" link?"
checked: "Decisions read: 'Laws, rumors and tones while writing' gives the link to a scene's situation, ruled on a turn scene's; it doesn't name a plan's own scene. 'Who, when and editing on the record' (2026-12-25) keeps Histories' scene off the record and says nothing of its field. The Chronicle Histories rulings don't mention the link."
---

The link opens the table's laws, rumors and tones while you write. A field gets it if it states something new that
later play has to agree with. A turn scene's situation has it; the field in which Chronicle Histories sets its scene
from the past (`plans/histories/PreRoll.svelte`) does not.

Suggestion: yes. The words do the same job as a turn scene's situation, and a scene from the past is where a player
most needs to check what is already said. It is a small change: wrap the field in `RecordField`.
