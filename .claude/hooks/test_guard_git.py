#!/usr/bin/env python3
"""Tests for guard_git.py: what it must block, and what it must let through.

Run with `make test-hooks` (part of `make check-fast`). Builds two scratch
repositories — one on `main`, one on a feature branch — and a linked worktree
of the first, so the branch- and checkout-dependent cases don't depend on
where the suite runs.
"""

import json
import os
import subprocess
import sys
import tempfile

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "guard_git.py")
BLOCK, ALLOW = 2, 0
# Built from parts so this file's own text never reads as the command.
MERGE = "gh pr " + "merge"


def cases(on_main, on_feature, worktree):
    m, f, w = on_main, on_feature, worktree
    return [
        # The line below a comment, or below a line that continues, is still a command.
        (f, f"make build  # rebuild\n{MERGE} 5", BLOCK),
        (f, f"make build && \\\n{MERGE} 5", BLOCK),
        (f, f"# old: make x \\\n{MERGE} 5", BLOCK),
        (f, f"make build  # later \\\n{MERGE} 5", BLOCK),
        (f, f"make build  # later {MERGE} 5 \\\necho done", ALLOW),
        (f, "gh pr \\\n" + "merge 5", BLOCK),
        (f, f"\\\n# then {MERGE} 5", ALLOW),
        (f, f"bash -c 'cd . && \\\n{MERGE} 5'", BLOCK),
        (f, f"echo a#b; {MERGE} 5", BLOCK),
        (f, f"make build  # then {MERGE} 5", ALLOW),
        (f, "git push origin feature#2", ALLOW),
        # Pushing and force-pushing your own branch.
        (f, "git push -u origin feature", ALLOW),
        (f, "git push --force-with-lease", ALLOW),
        (f, "git push origin feature --force", ALLOW),
        (f, "git push --force-with-lease origin +feature", ALLOW),
        (f, "git push origin --delete old-branch", ALLOW),
        (f, "git push origin fix-main-bug", ALLOW),
        # Anything that updates, rewrites or deletes main.
        (m, "git push", BLOCK),
        (m, "git push origin HEAD", BLOCK),
        (f, "git push origin @:main", BLOCK),
        (f, "git push -u origin main", BLOCK),
        (f, "git push origin heads/main", BLOCK),
        (f, "git push origin +HEAD:refs/heads/main", BLOCK),
        (f, "git push origin :main", BLOCK),
        (f, "git push origin --delete main", BLOCK),
        (f, "git -c foo=bar push origin main", BLOCK),
        (f, "git --git-dir .git push origin main", BLOCK),
        (f, "GIT_DIR=.git git push origin main", BLOCK),
        (f, "command git push origin main", BLOCK),
        (f, 'bash -c "git push origin main"', BLOCK),
        (f, "(git push origin main)", BLOCK),
        (f, "if true; then git push origin main; fi", BLOCK),
        (f, f"cd {m} && git push", BLOCK),
        (f, f"git -C {m} push", BLOCK),
        (m, f"git -C .. -C {os.path.basename(m)} push", BLOCK),
        # Pushes that send every branch, main included.
        (f, "git push --all origin", BLOCK),
        (f, "git push --branches", BLOCK),
        (f, "git push --mirror origin", BLOCK),
        (f, "git push origin :", BLOCK),
        (f, "git push origin 'refs/heads/*:refs/heads/*'", BLOCK),
        # Merging.
        (f, f"{MERGE} 3", BLOCK),
        (f, f"{MERGE} --auto 3", BLOCK),
        (f, "gh api -X PUT repos/o/r/pulls/1/merge", BLOCK),
        (f, "gh api repos/o/r/pulls/1/merge", ALLOW),  # a read: is it merged?
        # Commands git runs for you, from options of allowlisted commands.
        (f, f"git rebase --exec '{MERGE} 3' origin/main", BLOCK),
        (f, f"git rebase -x '{MERGE} 3' origin/main", BLOCK),
        (f, "git rebase --exec='git push origin main' origin/main", BLOCK),
        (f, f"git fetch --upload-pack='{MERGE} 3' .", BLOCK),
        (f, f"git pull --upload-pack '{MERGE} 3' origin", BLOCK),
        (f, f"git push --receive-pack='{MERGE} 3' origin feature", BLOCK),
        (f, "git rebase --exec 'make check-fast' origin/main", ALLOW),
        (f, "git fetch -q origin && git rebase origin/main", ALLOW),
        # Committing on main; on a branch is fine.
        (m, "git commit -m 'stray'", BLOCK),
        (f, f"git -C {m} commit -m 'stray'", BLOCK),
        (f, "git commit -m 'work'", ALLOW),
        # Text that only mentions a blocked command.
        (f, f"gh pr create --body \"$(cat <<'EOF'\n| {MERGE} | blocked |\nEOF\n)\"", ALLOW),
        (f, 'git commit -m "notes\n\ngit push origin main is now blocked"', ALLOW),
        (f, f"git commit -F - <<'EOF'\nTitle\n\ngit push origin main; {MERGE} too\nEOF", ALLOW),
        (f, f'echo "done; {MERGE} 3"', ALLOW),
        (f, 'echo "x && git push origin main && y"', ALLOW),
        # The main checkout stays on main: the dev containers serve it.
        (m, "git checkout feature", BLOCK),
        (m, "git checkout origin/feature", BLOCK),
        (m, "git checkout --detach", BLOCK),
        (m, "git checkout -b other", BLOCK),
        (m, "git switch feature", BLOCK),
        (m, "git switch -c other", BLOCK),
        (m, "git switch -", BLOCK),
        (m, "gh pr checkout 3", BLOCK),
        (f, "git checkout feature", BLOCK),  # a main checkout, whatever branch it's on
        (w, f"git -C {m} checkout feature", BLOCK),
        (w, f"cd {m} && git switch feature", BLOCK),
        (m, "git switch main", ALLOW),
        (m, "git checkout main", ALLOW),
        (m, "git switch -q main", ALLOW),
        (f, "git switch main", ALLOW),
        (m, "git checkout -- notes.txt", ALLOW),
        (m, "git checkout HEAD -- notes.txt", ALLOW),
        (m, "git restore notes.txt", ALLOW),
        (m, "git show origin/feature:notes.txt", ALLOW),
        # A worktree may check out anything.
        (w, "git checkout -b other", ALLOW),
        (w, "git switch feature-2", ALLOW),
        (w, "gh pr checkout 3", ALLOW),
        # Variables assigned earlier in the command line are followed, so a commit in a
        # worktree is judged by that worktree's branch, not the session's directory.
        (m, f"W={f}; git -C $W commit -m x", ALLOW),
        (m, f"W={f} && git -C ${{W}} commit -m x", ALLOW),
        (m, f'W={f}; git -C "$W" commit -m x', ALLOW),
        (m, f"W={f}; cd $W && git commit -m x", ALLOW),
        (m, f"W={m}; W={f}; git -C $W commit -m x", ALLOW),
        (m, f"W={f}\ngit -C $W commit -m x", ALLOW),
        (f, f"M={m}; git -C $M commit -m x", BLOCK),
        (f, f"M={m}; cd $M && git commit -m x", BLOCK),
        (f, "B=main; git push origin $B", BLOCK),
        (f, "B=feature; git push origin $B", ALLOW),
        # A subshell's assignments and `cd` end with it.
        (m, f"(W={f}; git -C $W commit -m x)", ALLOW),
        (m, f"(cd {f} && git commit -m x)", ALLOW),
        (m, f"(cd {f}); git commit -m x", BLOCK),
        (m, f"(W={f}); git -C $W commit -m x", BLOCK),
        # A variable it can't resolve: where the command runs is unknown, so whatever
        # depends on the branch is blocked (naming the variable) instead of being judged
        # against the session's directory.
        (m, "git -C $W commit -m x", BLOCK),
        (m, f"export W={f}; git -C \"$W\" commit -m x", ALLOW),
        (m, f"export W={m}; git -C \"$W\" commit -m x", BLOCK),
        (m, f"cd {f} && cd - && git commit -m x", BLOCK),
        (f, "git -C $W commit -m x", BLOCK),
        (m, "cd $W && git commit -m x", BLOCK),
        (m, "cd ${W} && git commit -m x", BLOCK),
        (m, "cd $W && git push", BLOCK),
        (m, "cd $W && git push origin HEAD", BLOCK),
        (m, "cd $W && git checkout -b other", BLOCK),
        (m, "cd $W && git switch other", BLOCK),
        (m, "cd $W && gh pr checkout 3", BLOCK),
        (w, "cd $W && git checkout -b other", BLOCK),
        (m, "W=$(pwd); git -C $W commit -m x", BLOCK),
        (m, "W=`pwd`; git -C $W commit -m x", BLOCK),
        (m, "W=$OTHER; git -C $W commit -m x", BLOCK),
        (m, f"W={f}; bash -c 'git -C $W commit -m x'", BLOCK),  # a nested shell has its own
        (m, f"W={f} git -C $W commit -m x", BLOCK),  # `W=x cmd $W` expands $W before W is set
        (m, "cd $W && git status", ALLOW),
        (m, "cd $W && git push origin feature", ALLOW),
        (m, "cd $W && git checkout main", ALLOW),
        (m, "cd $W && git checkout -- notes.txt", ALLOW),
        (m, "cd $W && git -C /nonexistent/elsewhere status", ALLOW),
        (m, f"cd $W && git -C {f} commit -m x", ALLOW),  # an absolute -C makes it known again
        # Ordinary commands.
        (f, "gh pr ready 3 && gh pr create --draft --body-file x.md", ALLOW),
        (f, "make check-fast 2>&1 | tail -20", ALLOW),
        (f, "ls > /tmp/x && cat < /tmp/x", ALLOW),
        (f, "cd", ALLOW),
        (f, "cd -", ALLOW),
        (f, "", ALLOW),
        (f, "echo 'unbalanced", ALLOW),
    ]


def messages(on_main, on_feature):
    """(cwd, command, text its block message must contain)."""
    return [
        (on_main, "git -C $W commit -m x", "couldn't resolve `$W`"),
        (on_main, "cd ${WT} && git commit -m x", "couldn't resolve `${WT}`"),
        (on_main, "git -C $W commit -m x", "can't tell which branch"),
        (on_main, "git -C $W commit -m x", "literal path"),
        (on_feature, f"M={on_main}; git -C $M commit -m x", "you are on main"),
        (on_main, 'W=$(git rev-parse --show-toplevel); git -C "$W" commit -m x',
         "couldn't resolve `$W`"),
    ]


def run(stdin, env=None):
    return subprocess.run([sys.executable, "-I", HOOK], input=stdin,
                          capture_output=True, text=True,
                          env=None if env is None else {**os.environ, **env})


def main():
    failures = []
    with tempfile.TemporaryDirectory() as tmp:
        on_main = os.path.join(tmp, "repo")
        on_feature = os.path.join(tmp, "feature")
        worktree = os.path.join(tmp, "wt")
        for path, branch in ((on_main, "main"), (on_feature, "feature")):
            subprocess.run(["git", "init", "-q", "-b", branch, path], check=True)
        # A linked worktree needs a commit to branch from.
        subprocess.run(["git", "-C", on_main, "-c", "user.name=t", "-c", "user.email=t@t",
                        "commit", "-q", "--allow-empty", "-m", "root"], check=True)
        subprocess.run(["git", "-C", on_main, "worktree", "add", "-q", "-b", "wt-branch",
                        worktree], check=True)
        all_cases = cases(on_main, on_feature, worktree)
        for cwd, command, want in all_cases:
            got = run(json.dumps({"tool_input": {"command": command}, "cwd": cwd})).returncode
            if got != want:
                failures.append(f"want exit {want}, got {got}: {command!r}")
        for cwd, command, text in messages(on_main, on_feature):
            r = run(json.dumps({"tool_input": {"command": command}, "cwd": cwd}))
            if r.returncode != BLOCK or text not in r.stderr:
                failures.append(f"want a block saying {text!r}: {command!r}, got {r.stderr!r}")
        # HOME comes from the hook's own environment, which the shell shares. Nothing
        # else does: Claude Code sets CLAUDE_PROJECT_DIR for hooks only, so in the
        # shell `git -C "$CLAUDE_PROJECT_DIR"` is `git -C ""`, the current directory.
        inherited = [
            ({"HOME": tmp}, "git -C $HOME/feature commit -m x", ALLOW),
            ({"HOME": tmp}, "git -C ${HOME}/repo commit -m x", BLOCK),
            ({"CLAUDE_PROJECT_DIR": on_feature}, 'git -C "$CLAUDE_PROJECT_DIR" commit -m x', BLOCK),
            ({"TMPDIR": tmp}, "cd $TMPDIR/feature && git commit -m x", BLOCK),
            ({"OTHER": on_feature}, "cd $OTHER && git commit -m x", BLOCK),
        ]
        for env, command, want in inherited:
            got = run(json.dumps({"tool_input": {"command": command}, "cwd": on_main}), env).returncode
            if got != want:
                failures.append(f"want exit {want}, got {got} with {env}: {command!r}")
        all_cases += inherited
    # Malformed input fails open, never with a traceback.
    malformed = ['{"tool_input": null}', '{"tool_input": {"command": null}}', "[]",
                 "not json", '{"tool_input": {"command": "git push origin main"}, "cwd": null}']
    for raw in malformed:
        r = run(raw)
        if r.returncode not in (ALLOW, BLOCK) or "Traceback" in r.stderr:
            failures.append(f"malformed input {raw!r}: exit {r.returncode}")
    for failure in failures:
        print("FAIL", failure)
    print(f"guard_git: {len(all_cases) + len(malformed)} cases, {len(failures)} failed")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
