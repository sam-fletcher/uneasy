# Rulings

What has been decided about how the game works in this app: rulings on ambiguous rules, deliberate deviations from the book, and the invariants that follow. It was distilled on 2026-11-07 from the plans and audits now in the owner's private archive, each checked against the code and against later rulings, and moved into this repo on 2026-12-13. Those sources are history; these files are the current word.

- **The book is the final word on what the rules say.** These files record how they were read and where the app departs from them.
- **[The design principles](../design-principles/README.md) hold the reasoning.** Where a principle already covers a ruling, these files give the one line and name the principle.
- **A bracket names the source:** a file in the private `archive/` (`_PLAN` and `_SPEC` left off), or an ADR in [docs/decisions/](../decisions/README.md). `FINDINGS Q5` is rules question 5 in the private `archive/audit/FINDINGS.md`.
- **Add a ruling here when it's made:** one line, and the reason the owner gave. Put it in the most general section it's true of; a plan's section points to it rather than restating it. A reason that is itself a way of reading the book (say, "no 'may' means 'must'") goes in only once the owner has ruled on that reading, and then in the principles. Memory gets at most a one-line pointer to the file, never a copy of the ruling: two copies drift apart.
- **Mark how the app happens to work `[as built]`,** so it isn't read as a decision.
- **A ruling settles only the case it names.** A nearby ruling can shape a recommendation, but a case no ruling covers goes to the book, then to the owner. Only the principles are written to extend, through their tests. (2026-11-20)
- **Open questions aren't here.** They're in [docs/work/questions/](../work/questions/).
- **Code cites these by name:** `RULINGS, <section>` means the file of that name here, or in `plans/` for a plan.
- **Keep every file under about 25 KB,** so it can be read in one go.

Paths starting `archive/` or `design/`, and a bracketed source such as `[PLANNING]`, name files in the owner's private folder (`adr/archive/`, `design/`), not in this repo. The rules files and the rulebook are private too: the private `CLAUDE.md` above the main checkout says where they are.

## Which file to read

- The lobby, joining, tones, or a facilitator's powers → [Lobby and table setup](lobby-and-table-setup.md)
- The Prologue: its closing, turn order, the extra peer, hearts → [Prologue](prologue.md)
- Creating, breaking or destroying an asset; marginalia counts; main characters → [Assets and main characters](assets-and-main-characters.md)
- The monarch, the line of succession, or titles → [Monarch and titles](monarch-and-titles.md)
- A peer that belongs to no retinue yet (drafts in a resolution) → [Limbo peers](limbo-peers.md)
- Plan rolls: the difficulty vote, aid and interference, leverage, ready → [Dice rolls](dice-rolls.md)
- Passing focus, turn and plan scenes, refreshes, the follow prompt → [Turns, scenes and the record](turns-scenes-and-the-record.md)
- Secrets, visibility, masked log lines, drafts → [Secrets and hidden information](secrets-and-hidden-information.md)
- Anything every plan shares: who resolves, who Waiting On names, one step at a time, forfeits → [Plans in general](plans-in-general.md)
- The Shake-Up: tokens, rolls, spends, reactions → [Shake-Up](shake-up.md)
- The ending vote → [Choosing the ending](choosing-the-ending.md)
- The two endings: bonus plans, row 13 → [Explosive Finale and Smooth Landing](explosive-finale-and-smooth-landing.md)
- A plan that falls through: reveals, re-picks, the log's wording → [Plans that fall through](plans-that-fall-through.md)
- Checking whether the app departs from the book → [Deliberate departures from the book](deliberate-departures-from-the-book.md)

## The twelve plans

One file per plan, in `plans/`. Read "Plans in general" first: where a plan's file doesn't cover a topic, the general files above do.

- Changing how Chronicle Histories behaves → [Chronicle Histories](plans/chronicle-histories.md)
- Changing how Clandestinely Liaise behaves → [Clandestinely Liaise](plans/clandestinely-liaise.md)
- Changing how Exchange Courtiers behaves → [Exchange Courtiers](plans/exchange-courtiers.md)
- Changing how Host Festivity behaves → [Host Festivity](plans/host-festivity.md)
- Changing how Make Demands behaves → [Make Demands](plans/make-demands.md)
- Changing how Make Introductions behaves → [Make Introductions](plans/make-introductions.md)
- Changing how Make War behaves → [Make War](plans/make-war.md)
- Changing how Propose Decree behaves → [Propose Decree](plans/propose-decree.md)
- Changing how Propose Duel behaves → [Propose Duel](plans/propose-duel.md)
- Changing how Seek Answers behaves → [Seek Answers](plans/seek-answers.md)
- Changing how Spread Propaganda behaves → [Spread Propaganda](plans/spread-propaganda.md)
- Changing how Spread Rumors behaves → [Spread Rumors](plans/spread-rumors.md)
