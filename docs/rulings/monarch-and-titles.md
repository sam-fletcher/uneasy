# Monarch and titles

ADR-007 holds the full design. The rulings that matter day to day:

- **The monarch is a fictional role, not a power-track position.** A fallen monarch still signs, and a table that never claimed the monarchy never sees it. Power rank was faking the role, and rank drifts. [ADR-007]
- **The reigning monarch is computed on read, never stored:** the earliest-ranked live title. A stored pointer would go stale. Both the Go and TypeScript readers must keep the torn and destroyed filters, or a destroyed asset crowns a ghost. [ADR-007 §3]
- **`throne_established` is a stored one-way flag,** set the first time a monarch title is claimed. It's stored because a later destroy could erase the evidence. Until then there's no monarch, and Propose Decree falls back to power rank. A lone True Heir is a powerless pretender. [ADR-007 §2]
- **Line order: monarch, true heir, favored heir, claimant, consort, general.** Other titles (paramour, absolver, heretic, visiting royal, lawyer, spymaster) can be stamped but confer no place. The Go and TypeScript copies are synced by hand. [ADR-007 §4]
- **A title is a structured field on a marginalia, stamped once and immutable.** Letting text edits set titles would let players relabel an ordinary note into a crown. The Prologue artifact is only a symbol. [ADR-007 §1, §7]
- **Taking the monarch asset moves the owner, not the title.** Tearing the title note or destroying its asset ends the claim. A rival heir can depose by tearing. [ADR-007 §6]
- **Hoarding titles is allowed.** The limits are three Prologue rounds and title uniqueness; the rest is the table's social contract. [ADR-007 §4]
- **The General shows no waiting-successor crown.** They aren't in the official line, only positioned to take over when it collapses, so the crown appears as a reveal. [ADR-007 Phase D]
- **There are three title-claim sites:** the Prologue, the extra peer in games of three or fewer, and the Shake-Up. A new claim path must stamp the title and trip the gate. [ADR-007]
