#!/usr/bin/env python3
"""Print the work tracker, or check that its files are well formed.

The tracker is one file per item (docs/work/next/, or docs/work/later/ for a rare
fault that isn't queued), one per cause of small findings (docs/work/seen/), one per
open owner question (docs/work/questions/) and one per coordinator hand-over waiting to be
taken over (docs/work/coord/), plus the record of the last code-health look
(docs/work/health-look.md), so parallel PRs never edit the same file. This
script assembles the overview a single TRACKER.md used to give.

    python3 docs/work/tracker.py          # print it (make tracker)
    python3 docs/work/tracker.py --check  # fail on a malformed file (make check-fast)

Every question file must say what its writer checked (`checked:`) before
filing it, except the files frozen in LEGACY_QUESTIONS.
"""

import datetime
import pathlib
import re
import sys

WORK = pathlib.Path(__file__).resolve().parent

# coord/ holds coordinator hand-overs only, one per topic, named
# <date>-<topic>.md with a `title` naming the topic. Several coordinators run at
# once, each on its own topic, so a coordinator finds its own hand-over by the
# topic in the name and title, and leaves the others for theirs.
#
# The name check also matters because notes/ was retired by a branch that moved
# its coordinator files to coord/: git's directory-rename detection then moves a
# note that a later PR adds to notes/ into coord/, silently, where a coordinator
# would read it as a hand-over.
COORD_NAME = re.compile(r"\d{4}-\d{2}-\d{2}-[a-z0-9]+(-[a-z0-9]+)*\.md")

# A finding too small to queue is one line under its cause's `## Sightings` heading. The
# date comes first, so the script can count what is new since the owner last left it.
SIGHTINGS_HEADING = "## Sightings"
SIGHTING = re.compile(r"- (\d{4}-\d{2}-\d{2}) \((?:#\d+|this PR), (?:open|fixed)\): \S")
# What finds a sighting written in the wrong place: its mark, or a bullet that starts with
# a date. One with neither passes: prose can start with a date, and items cite PRs.
SIGHTING_MARK = re.compile(
    r"\((?:#\d+|this PR), (?:open|fixed)\)|^\s*[-*+]\s*\d{4}-\d{2}-\d{2}")
SEEN_ENOUGH = 3

# The last time the owner was shown `make health` (scripts/health.py), and what they picked.
HEALTH_LOOK = "health-look.md"
HEALTH_DAYS = 30

# Question files already on origin/main when the `checked:` rule landed. They
# predate the rule, so they are exempt from `checked:` (they still need a
# title). This set never grows: every new question must say what it checked,
# because about a third of the questions filed before the rule were already
# answered by a ruling. It is a literal list, not a git lookup, because CI
# checks out shallow. A name here whose file has since been deleted is
# harmless.
LEGACY_QUESTIONS = frozenset({
    "break-importance-owner-only.md",
    "chat-scenes-and-speech.md",
    "chat-speaking-as-outside-scenes.md",
    "chronicle-mar-announcement.md",
    "ci-e2e-cadence.md",
    "closing-stage-length.md",
    "connection-notice-look.md",
    "declined-counter-propaganda-pick.md",
    "decree-blank-addendum.md",
    "decree-buffet-wording.md",
    "decree-join-mirror-length.md",
    "delete-set-endgame-mode.md",
    "duel-call-and-tray.md",
    "duel-stand-in-bouts.md",
    "ended-standings-layout.md",
    "festivity-abandoned-peer-break-severity.md",
    "festivity-duel-type-and-place.md",
    "festivity-insist-two-step.md",
    "festivity-peer-edge-cases.md",
    "giving-away-a-main-character.md",
    "kept-secret-line.md",
    "landing-kicker-size.md",
    "liaise-buffet-wording.md",
    "make-demands-held-winner-ready.md",
    "make-demands-pre-roll.md",
    "make-war-peace-proposal-loose-ends.md",
    "marginalia-checkbox-size.md",
    "mi-mar-post-lists-fates.md",
    "notice-marks.md",
    "option-card-lock-reason.md",
    "own-writes-not-new.md",
    "plan-grid-redesign.md",
    "plan-meter-after-the-dice.md",
    "plan-panel-stays-after-resolve.md",
    "plan-panels-b-main-button.md",
    "player-row-details.md",
    "profile-desktop-width.md",
    "profile-finished-unread.md",
    "profile-other-buttons.md",
    "push-blocked-rule.md",
    "push-body-names-the-table.md",
    "real-device-checks.md",
    "record-shakeup-pips.md",
    "record-war-liaise-resolving.md",
    "rename-an-asset-affordance.md",
    "render-crash-report.md",
    "retinue-owner-shape-placement.md",
    "riposte-last-marginalia.md",
    "scene-labels-and-fields.md",
    "scene-panel-focus-line.md",
    "scene-place-mark.md",
    "scene-watcher-picks.md",
    "seen-across-devices-choices.md",
    "shake-up-act-track.md",
    "shake-up-lost-main-character.md",
    "shake-up-notice-tones.md",
    "shake-up-repeated-words.md",
    "spread-propaganda-interferer-tie.md",
    "spread-propaganda-short-mar.md",
    "spread-rumors-blank-prep.md",
    "star-mark.md",
    "step-ask-heading-lobby-shakeup-vote.md",
    "step-label-liaise-phases.md",
    "step-label-several-picks.md",
    "step-label-two-asks.md",
    "styleguide-crawlers.md",
    "table-title-wording.md",
    "tombstone-cross.md",
    "tone-setting-stray-rows.md",
    "tones-chip-wording.md",
    "update-banner-tint.md",
    "war-buffet-wording.md",
    "war-stay-out-reversible.md",
    "war-takeover-layout.md",
})

CHECKED_HINT = (
    " (say what you read: the rulings, principles, decisions, ADR or style-guide"
    " sections, and why none of them settles the question)"
)


def front_matter(path):
    """The key: value pairs between the opening --- lines, or None."""
    lines = path.read_text(encoding="utf-8").splitlines()
    if not lines or lines[0] != "---":
        return None
    fields = {}
    for line in lines[1:]:
        if line == "---":
            return fields
        key, sep, value = line.partition(":")
        if sep:
            fields[key.strip()] = value.strip().strip('"')
    return None


def load(folder, required, legacy=frozenset(), legacy_exempt=()):
    """Parses each file in a folder. Files named in `legacy` may omit the keys
    in `legacy_exempt`; every other file must have all of `required`."""
    items, problems = [], []
    for path in sorted((WORK / folder).glob("*.md")):
        fields = front_matter(path)
        rel = f"{folder}/{path.name}"
        if fields is None:
            problems.append(f"{rel}: no front matter (--- title: ... ---)")
            continue
        exempt = path.name in legacy
        for key in required:
            if exempt and key in legacy_exempt:
                continue
            if not fields.get(key):
                hint = CHECKED_HINT if key == "checked" else ""
                problems.append(f"{rel}: missing '{key}'{hint}")
        if "order" in required and fields.get("order") and not fields["order"].isdigit():
            problems.append(f"{rel}: 'order' must be a whole number")
        # A missing target is not a problem: an item's file is deleted when the
        # item is done, and a question's when it is answered, so "gone" means
        # the dependency is met. Failing on it broke check-fast for the PR that
        # finished the first item, unless that PR also edited the second
        # item's file, which the one-file-per-entry rule forbids. Only the
        # shape is checked, to catch a pointer that could never have existed.
        for key in ("after", "blocked"):
            target = fields.get(key)
            if target and not (target.startswith(("next/", "later/", "questions/"))
                               and target.endswith(".md")):
                problems.append(
                    f"{rel}: '{key}' must name next/<item>.md, later/<item>.md or "
                    f"questions/<question>.md, not {target}")
        items.append((rel, fields))
    return items, problems


def real_date(text):
    """True for a date written YYYY-MM-DD that has come (a day's grace for time zones)."""
    try:
        day = datetime.date.fromisoformat(text)
    except ValueError:
        return False
    return day.isoformat() == text and day <= datetime.date.today() + datetime.timedelta(days=1)


def sightings(items, required):
    """(rel, fields, total, newer than `left`) for each item with a Sightings heading, and
    what is wrong. Everything under the heading is a sighting, so none is passed over;
    `required` is for seen/, where a file is nothing but its sightings."""
    causes, problems = [], []
    for rel, fields in items:
        left = fields.get("left", "")
        if left and not real_date(left):
            problems.append(f"{rel}: 'left' must be a past date, YYYY-MM-DD")
        lines = (WORK / rel).read_text(encoding="utf-8").splitlines()
        above = lines[:lines.index(SIGHTINGS_HEADING)] if SIGHTINGS_HEADING in lines else lines
        for line in filter(SIGHTING_MARK.search, above):
            problems.append(f"{rel}: a sighting goes under '{SIGHTINGS_HEADING}': {line[:60]!r}")
        if SIGHTINGS_HEADING not in lines:
            if required:
                problems.append(f"{rel}: no '{SIGHTINGS_HEADING}' heading")
            continue
        dates = []
        for line in filter(str.strip, lines[lines.index(SIGHTINGS_HEADING) + 1:]):
            match = SIGHTING.match(line)
            if match and real_date(match.group(1)):
                dates.append(match.group(1))
            else:
                problems.append(
                    f"{rel}: under '{SIGHTINGS_HEADING}' each line is one sighting, "
                    "'- YYYY-MM-DD (#<PR> or this PR, open|fixed): where, and what a "
                    f"player or developer meets', not {line[:60]!r}")
        if not dates:
            problems.append(f"{rel}: no sightings under '{SIGHTINGS_HEADING}'")
        causes.append((rel, fields, len(dates), sum(d > left for d in dates)))
    return causes, problems


def marked_causes():
    """The causes `make tracker` marks: (rel, fields, total, new). `make health` lists them."""
    causes = []
    for folder, required in (("seen", True), ("later", False)):
        causes += sightings(load(folder, ("title",))[0], required=required)[0]
    return sorted((c for c in causes if is_marked(c[3])), key=lambda c: (-c[3], c[0]))


def is_marked(new):
    return new >= SEEN_ENOUGH


def health_look():
    """(date, picked, problems) from the record of the last `make health` look."""
    path = WORK / HEALTH_LOOK
    fields = front_matter(path) if path.exists() else None
    if fields is None:
        return None, "", [f"{HEALTH_LOOK}: missing, or no front matter (--- looked: ... ---)"]
    looked, picked = fields.get("looked", ""), fields.get("picked", "")
    problems = []
    if not real_date(looked):
        problems.append(f"{HEALTH_LOOK}: 'looked' must be a past date, YYYY-MM-DD")
        looked = None
    if not picked:
        problems.append(f"{HEALTH_LOOK}: missing 'picked' (what the owner chose, or 'nothing')")
    return looked and datetime.date.fromisoformat(looked), picked, problems


def main():
    next_items, p1 = load("next", ("title", "order"))
    later_items, p3 = load("later", ("title", "order"))
    questions, p2 = load("questions", ("title", "checked"),
                         legacy=LEGACY_QUESTIONS, legacy_exempt=("checked",))
    seen_items, p4 = load("seen", ("title",))
    seen, p5 = sightings(seen_items, required=True)
    later_seen, p6 = sightings(later_items, required=False)
    _, p7 = sightings(next_items, required=False)
    looked, picked, p8 = health_look()
    problems = p1 + p2 + p3 + p4 + p5 + p6 + p7 + p8
    handovers = []
    if (WORK / "TRACKER.md").exists():
        problems.append(
            "TRACKER.md is back: the tracker is one file per item now "
            "(see docs/work/README.md). Move its entries into next/ or questions/."
        )
    coord = WORK / "coord"
    for path in sorted(coord.iterdir()) if coord.is_dir() else ():
        if not COORD_NAME.fullmatch(path.name):
            problems.append(
                f"coord/{path.name} is not a coordinator hand-over "
                "(coord/<date>-<topic>.md, the topic in a word or a few, hyphenated). "
                "A work session's hand-over note is retired: put what it says in the "
                "PR body (the pr skill), and delete the file."
            )
            continue
        fields = front_matter(path)
        if not fields or not fields.get("title"):
            problems.append(
                f"coord/{path.name}: missing 'title' (front matter naming the topic, "
                "so the coordinator on that topic finds it in make tracker)")
            continue
        handovers.append((f"coord/{path.name}", fields))

    if "--check" in sys.argv:
        for p in problems:
            print(f"tracker: {p}", file=sys.stderr)
        return 1 if problems else 0

    if looked:
        due = (datetime.date.today() - looked).days > HEALTH_DAYS
        mark = f"  <- over {HEALTH_DAYS} days ago: run `make health` (coordinate skill)" if due else ""
        print(f"Code health last looked at {looked} (picked: {picked}){mark}\n")
    print("Next (by order):")
    for rel, f in sorted(next_items, key=lambda i: (int(i[1].get("order") or 0), i[0])):
        extra = ""
        for key, label in (("blocked", "blocked on"), ("after", "after")):
            target = f.get(key)
            if target:
                done = "" if (WORK / target).exists() else ", done"
                extra = f"  [{label} {target}{done}]"
                break
        print(f"  {f.get('order', '?'):>4}  {f.get('title', rel)}{extra}")
        print(f"        {rel}")
    print(f"\nLater (rare faults, not queued): {len(later_items)}")
    if later_items:
        print("  list them: grep '^title:' docs/work/later/*.md")
    print("\nSeen (small findings, by cause):")
    for rel, f, total, new in sorted(seen + later_seen, key=lambda c: (-c[3], c[0])):
        since = f", {new} since the owner left it on {f['left']}" if f.get("left") else ""
        mark = "  <- look at the cause" if is_marked(new) else ""
        print(f"  {total}x  {f.get('title', rel)}{since}{mark}")
        print(f"       {rel}")
    if not seen + later_seen:
        print("  none")
    print("\nWaiting on the owner:")
    for rel, f in questions:
        print(f"  - {f.get('title', rel)}")
        print(f"    {rel}")
    print("\nCoordinator hand-overs waiting (read only your own topic's):")
    for rel, f in handovers:
        print(f"  - {f['title']}")
        print(f"    {rel}")
    if not handovers:
        print("  none")
    print("\nIn flight: gh pr list")
    for p in problems:
        print(f"\ntracker: {p}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
