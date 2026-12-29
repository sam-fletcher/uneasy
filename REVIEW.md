# Reviewing a change to Uneasy

Uneasy is a play-by-post tabletop game with live games on it. The worst faults here are
a player's words or move lost, a game that can't go on, a secret shown to the wrong
player, and a screen that says something untrue. Look for those first.

**Find your own way in.** Read the brief, then the whole diff, then the code around it.
Work out for yourself where this change is most likely to be wrong, and spend your time
there. Usual places: two answers crossing, an answer lost or very late, a page restored
or left open for hours, a tab still on the old code, a second device or player, a component
rebuilt halfway, and a test's stand-in that is kinder than the real thing.

Judge these four axes, or only the ones you were given, and report them apart:
- **Brief:** what was asked for and is missing, partial or done wrong, and what was added
  unasked. Go line by line.
- **Rules and design:** the rulings and principles that apply (`docs/rulings/`,
  `docs/decisions/`, `docs/design-principles/`, `docs/STYLE_GUIDE.md`; each README says
  which file covers what), and the rules files if you were given any. Did the session read
  a rule in a way the owner hasn't ruled on, or stretch a ruling past the case it names? Is
  its own choice, or the coordinator's, written down as the owner's?
- **House rules:** `.claude/skills/work-session/SKILL.md` §3. Break the new code in the
  likeliest ways and see whether a test fails. Try to get past a new check or guard: write
  what it should catch in several other ways, and give it empty input.
- **Correctness:** what a player would run into, step by step.

**Must fix:**
- it misses the brief, or breaks a game rule, a ruling, or a house or public-repo rule;
- it leaks a secret (hidden information, a session token, a password), however rarely;
- at the everyday or occasional level (`docs/work/README.md`, "How likely a fault is"), it
  loses or wrongly changes something, leaves a game stuck, or is worse than `main` in a
  way a player would notice;
- a fix, or new behaviour that could plausibly break, has no test that fails without it
  and no reason given; or a check it adds or changes passes on what it claims to catch,
  written as someone might by accident;
- text it adds or makes false (a comment, a doc, the words players read, the PR's own
  body), or an instruction that contradicts another;
- a game rule or number is worked out on both the server and the client. The server
  computes; the client draws what it's sent.

Everything else is a judgement call, `main`'s own faults and code style included: at most
five, the ones most worth reading.

Each finding gives a file and line, its level, the steps that reach it, whether `main`
does it too, and whether you ran it or only read it. If it belongs to a pattern, say so.
Skip what CI checks (types, lint, formatting). Under 600 words in all, ending with what you
didn't check.
