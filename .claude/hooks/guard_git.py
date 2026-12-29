#!/usr/bin/env python3
"""PreToolUse hook: keep Claude sessions off `main` and away from merging.

Sessions push their own branches and open PRs; the owner merges. This blocks
the commands that would bypass that: `gh pr merge` (auto-merge included), a
merge through `gh api`, any push that targets `main` — including a force
push or a delete, and pushes that send every branch (`--all`, a matching `:`
or wildcard refspec) — and a commit made while on `main`. Force pushes to
other branches are fine: sessions tidy their own branch history.

It also keeps the main checkout on `main`: no `git checkout`, `git switch` or
`gh pr checkout` there to any other branch or commit. The dev containers mount
the main checkout, so a branch left checked out there is what they serve. A
reviewer subagent once detached its HEAD, and a session once left it on a
PR's branch. Restoring files (`git checkout -- <path>`) and switching back to
`main` are fine, and worktrees may check out anything.

Some git options run a command of their own (`rebase --exec`,
`fetch --upload-pack`, `push --receive-pack`). Those commands are checked
too, because the commit-to-PR commands are allowlisted and run unprompted.

Where a command runs decides which branch it lands on, so the hook follows
`cd` and `git -C`, and simple assignments made earlier in the same command line
(`W=/path/to/worktree; git -C $W commit`). A directory it can't work out (a
`$VAR` it never saw assigned, a command substitution) is "unknown": a commit,
a push with no named branch, or a checkout there is blocked with a message
saying which variable it couldn't resolve, rather than judged against the
session's own directory, which may be a different checkout on a different branch.

GitHub's branch protection on `main` is the real backstop for pushes — this
hook catches the mistake before it reaches GitHub and tells the session why.
It reads the command as a shell would (quotes, heredocs, `&&` chains), so
text that merely mentions a blocked command, in a commit message or a PR
body, isn't mistaken for one. It fails open: if it can't parse something it
allows it, and branch protection still applies.

Exit code 2 blocks the tool call and shows stderr to Claude.
"""

import io
import json
import os
import re
import shlex
import subprocess
import sys

PROTECTED = "main"

# Push flags that send every branch, main included.
ALL_REFS_FLAGS = ("--all", "--branches", "--mirror")
# Push flags that take a separate value, so the next token isn't a refspec.
PUSH_VALUE_FLAGS = ("-o", "--push-option", "--repo", "--receive-pack", "--exec")
# Options whose value git runs as a command, per subcommand.
EMBEDDED_COMMAND_FLAGS = {
    "rebase": ("-x", "--exec"),
    "push": ("--receive-pack", "--exec"),
    "fetch": ("--upload-pack",),
    "pull": ("--upload-pack",),
    "clone": ("-u", "--upload-pack"),
    "ls-remote": ("--upload-pack",),
}
# git's global options that take a separate value, before the subcommand.
GIT_VALUE_FLAGS = ("-C", "-c", "--git-dir", "--work-tree", "--namespace",
                   "--config-env", "--super-prefix")
# Words that can precede a command without changing what runs.
PREFIX_WORDS = ("command", "builtin", "exec", "env", "nohup", "time", "then",
                "do", "else", "!", "{")
OPERATORS = set(";&|()\n")
SHELLS = ("bash", "sh", "zsh")


MERGE_ADVICE = ("The owner merges, and main changes only through a reviewed PR. "
                "Push your own branch and open a PR (the `pr` skill).")
CHECKOUT_ADVICE = ("The dev containers serve whatever the main checkout has checked out. "
                   "Read another branch with `git show origin/<branch>:<path>` or "
                   "`git diff origin/main...origin/<branch>`, or work in a worktree.")


class Unknown:
    """A working directory the hook can't work out; `text` is what it couldn't read."""

    def __init__(self, text):
        self.text = text


UNKNOWN_ADVICE = ("Use a literal path (`git -C /path ...`, `cd /path && ...`), or assign it "
                  "earlier in the same command line (`W=/path; git -C \"$W\" ...`).")


class Blocked(Exception):
    def __init__(self, reason, advice=MERGE_ADVICE):
        super().__init__(reason)
        self.advice = advice


def block(reason, advice=MERGE_ADVICE):
    raise Blocked(reason, advice)


def need_known(cwd, what):
    """Blocks when the directory `what` runs in couldn't be worked out."""
    if isinstance(cwd, Unknown):
        block(f"can't tell which branch `{what}` runs on: it couldn't resolve `{cwd.text}`.",
              UNKNOWN_ADVICE)


VAR = re.compile(r"\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))")


def expand(text, env):
    """`text` with each `$NAME` / `${NAME}` that `env` knows replaced. A reference it
    doesn't know stays in the text, so a `$` left over means "couldn't resolve"."""
    return VAR.sub(lambda m: env.get(m.group(1) or m.group(2), m.group(0)), text)


def resolved(text):
    return "$" not in text and "`" not in text


def join_dir(cwd, target, env):
    """The directory `target` names from `cwd`, or Unknown if it can't be worked out."""
    target = expand(target, env)
    if not resolved(target):
        return Unknown(target)
    target = os.path.expanduser(target)
    if os.path.isabs(target):
        return target
    if isinstance(cwd, Unknown):
        return cwd
    return os.path.join(cwd, target)


def current_branch(cwd):
    try:
        out = subprocess.run(
            ["git", "-C", cwd, "branch", "--show-current"],
            capture_output=True, text=True, timeout=5,
        )
        return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def is_main_checkout(cwd):
    """True in the repository's main checkout, false in a linked worktree (or
    outside git, so the hook fails open)."""
    try:
        out = subprocess.run(
            ["git", "-C", cwd, "rev-parse", "--absolute-git-dir", "--git-common-dir"],
            capture_output=True, text=True, timeout=5,
        )
        lines = out.stdout.split("\n")
        if out.returncode != 0 or len(lines) < 2:
            return False
        git_dir = os.path.realpath(lines[0])
        common = os.path.realpath(os.path.join(cwd, lines[1]))
        return git_dir == common
    except (OSError, subprocess.SubprocessError):
        return False


def check_checkout(sub, rest, cwd):
    """`git checkout`/`git switch` in the main checkout may only go to main.
    rest: everything after the subcommand."""
    if sub == "checkout" and "--" in rest:
        return  # restoring paths, not moving HEAD
    positional = [t for t in rest if not t.startswith("-")]
    moving_flags = [t for t in rest if t in ("-b", "-B", "-c", "-C", "--detach", "-d", "--orphan")]
    if positional == [PROTECTED] and not moving_flags:
        return
    # Past here the command moves HEAD somewhere other than main: that is only
    # fine in a worktree, and an unknown directory might be the main checkout.
    need_known(cwd, f"git {' '.join([sub, *rest])}")
    if not is_main_checkout(cwd):
        return
    block(f"`git {' '.join([sub, *rest])}` would move the main checkout off `main`.",
          CHECKOUT_ADVICE)


def strip_heredocs(command):
    """Drops heredoc bodies, which are data, not commands."""
    lines = command.split("\n")
    out = []
    i = 0
    while i < len(lines):
        line = lines[i]
        out.append(line)
        i += 1
        for _, delim in re.findall(r"<<-?\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1", line):
            while i < len(lines) and lines[i].strip() != delim:
                i += 1
            i += 1
    return "\n".join(out)


CONTINUED = re.compile(r"(?<!\\)((?:\\\\)*)\\\n")
JOIN = "\ue001"  # stands for a backslash and its newline, which a comment ignores
# A "#" inside a word starts no comment (`a#b`, `$#`), though shlex thinks it does.
HASH_IN_WORD = re.compile(rf"(?<=[^\s;&|()<>{JOIN}])#")
HASH = "\ue000"


class CommentsEndTheLine(io.StringIO):
    """shlex skips a comment with readline(), which also eats the newline that ends the
    command: `make  # build` and the line below it came back as one command. This leaves
    the newline to be read, also where the comment's last character is a backslash."""

    def readline(self, *_):
        start = self.tell()
        rest = self.read()
        end = re.search(f"[\n{JOIN}]", rest)
        if not end:
            return rest
        self.seek(start + end.start())
        self.write("\n")
        self.seek(start + end.start())
        return rest[:end.start()]


def split_commands(command):
    """Yields each simple command as a token list, quotes respected, and a "(" or ")"
    string wherever a subshell opens or closes, so the caller can scope what it learns."""
    text = CONTINUED.sub(rf"\1{JOIN}", strip_heredocs(command))
    lex = shlex.shlex(CommentsEndTheLine(HASH_IN_WORD.sub(HASH, text)), posix=True,
                      punctuation_chars=";&|()\n<>")
    lex.whitespace = " \t\r" + JOIN
    lex.whitespace_split = True
    current = []
    skip_next = False
    for tok in lex:
        if skip_next:
            skip_next = False
            continue
        if tok and set(tok) <= OPERATORS:
            if current:
                yield current
            current = []
            for ch in tok:
                if ch in "()":
                    yield ch
        elif tok and set(tok) <= set("<>&"):
            skip_next = True  # a redirection's target
        else:
            current.append(tok.replace(HASH, "#").replace(JOIN, ""))
    if current:
        yield current


def embedded_commands(tokens, flags):
    """Yields the values of `flag value` and `flag=value` for the given flags."""
    for n, tok in enumerate(tokens):
        if tok in flags and n + 1 < len(tokens):
            yield tokens[n + 1]
        for flag in flags:
            if flag.startswith("--") and tok.startswith(flag + "="):
                yield tok[len(flag) + 1:]


def check_push(tokens, cwd):
    """tokens: everything after `push`."""
    positional = []
    skip_next = False
    for tok in tokens:
        if skip_next:
            skip_next = False
            continue
        if tok in ALL_REFS_FLAGS:
            block(f"`git push {tok}` pushes every branch, `main` included.")
        if tok in PUSH_VALUE_FLAGS:
            skip_next = True
            continue
        if tok.startswith("-"):
            continue
        positional.append(tok)

    refspecs = positional[1:]  # positional[0] is the remote
    if not refspecs:
        need_known(cwd, "git push")
        if current_branch(cwd) == PROTECTED:
            block("this push would update `main` (you are on main).")
        return
    for spec in refspecs:
        bare = spec.lstrip("+")
        if bare in ("", ":") or "*" in bare:
            block(f"`{spec}` pushes every matching branch, `main` included.")
        dest = bare.split(":")[-1]
        if dest in ("HEAD", "@") and ":" not in bare:
            need_known(cwd, f"git push {spec}")
            dest = current_branch(cwd)
        for prefix in ("refs/heads/", "heads/"):
            if dest.startswith(prefix):
                dest = dest[len(prefix):]
        if dest == PROTECTED:
            block(f"`{spec}` pushes to `main`.")


ASSIGNMENT = re.compile(r"^([A-Za-z_]\w*)=(.*)$", re.DOTALL)


def check_tokens(tokens, cwd, env):
    """Checks one simple command; returns the working directory after it. `env` holds
    the variables assigned so far in this command line; an assignment on a line of
    its own is added to it (one in front of a command only reaches that command, after
    its words are expanded, so it isn't)."""
    words = tokens[1:] if tokens[:1] == ["export"] else tokens
    if words and all(ASSIGNMENT.match(t) for t in words):
        for t in words:
            name, value = ASSIGNMENT.match(t).groups()
            value = expand(value, env)
            if resolved(value):
                env[name] = value
            else:
                # `W=$(...)`: unknown, so `$W` stays in the text and the block names it.
                env.pop(name, None)
        return cwd
    raw = tokens  # what was typed: a nested shell reads its own variables, not ours
    tokens = [expand(t, env) for t in tokens]
    while tokens and (tokens[0] in PREFIX_WORDS or ASSIGNMENT.match(tokens[0])):
        tokens, raw = tokens[1:], raw[1:]
    if not tokens:
        return cwd

    if tokens[0] == "cd":
        target = tokens[1] if len(tokens) > 1 else "~"
        if target == "-":
            return Unknown("cd -")
        return join_dir(cwd, target, env)

    if tokens[0] in SHELLS and "-c" in tokens[1:-1]:
        check_command(raw[tokens.index("-c") + 1], cwd)
        return cwd

    if tokens[0] == "gh":
        if tokens[1:3] == ["pr", "merge"]:
            block("`gh pr merge` is the owner's call.")
        if tokens[1:3] == ["pr", "checkout"]:
            need_known(cwd, "gh pr checkout")
        if tokens[1:3] == ["pr", "checkout"] and is_main_checkout(cwd):
            block("`gh pr checkout` would move the main checkout off `main`.", CHECKOUT_ADVICE)
        if tokens[1:2] == ["api"] and any(re.search(r"/pulls/\d+/merge\b", t) for t in tokens):
            if any(t.upper() in ("PUT", "-XPUT", "--METHOD=PUT") for t in tokens):
                block("merging a PR through `gh api` is the owner's call.")
        return cwd

    if tokens[0] != "git":
        return cwd
    i = 1
    git_cwd = cwd
    while i < len(tokens) and tokens[i].startswith("-"):
        if tokens[i] in GIT_VALUE_FLAGS and i + 1 < len(tokens):
            if tokens[i] == "-C":
                git_cwd = join_dir(git_cwd, tokens[i + 1], env)
            i += 2
        else:
            i += 1
    if i >= len(tokens):
        return cwd
    sub, rest = tokens[i], tokens[i + 1:]
    for embedded in embedded_commands(raw[i + 1:], EMBEDDED_COMMAND_FLAGS.get(sub, ())):
        check_command(embedded, git_cwd)
    if sub == "push":
        check_push(rest, git_cwd)
    if sub in ("checkout", "switch"):
        check_checkout(sub, rest, git_cwd)
    if sub == "commit":
        need_known(git_cwd, "git commit")
        if current_branch(git_cwd) == PROTECTED:
            block("this commit would land on `main` (you are on main). Work on a branch.")
    return cwd


# Variables whose value here is the Bash tool's too. Others can differ: Claude Code
# sets CLAUDE_PROJECT_DIR for hooks but not for the Bash tool, where
# `git -C "$CLAUDE_PROJECT_DIR"` becomes `git -C ""`, the current directory; and a
# sandbox may give the shell its own TMPDIR. A reference to any other counts as
# unresolved.
INHERITED = ("HOME",)


def check_command(command, cwd, env=None):
    if env is None:
        env = {name: os.environ[name] for name in INHERITED if os.environ.get(name)}
    scopes = []  # the (cwd, env) to return to when a subshell closes
    for item in split_commands(command):
        if item == "(":
            scopes.append((cwd, dict(env)))
        elif item == ")":
            if scopes:
                cwd, env = scopes.pop()
        else:
            cwd = check_tokens(item, cwd, env)


def main():
    try:
        event = json.load(sys.stdin)
        tool_input = event.get("tool_input") if isinstance(event, dict) else None
        command = tool_input.get("command") if isinstance(tool_input, dict) else None
        cwd = event.get("cwd") or "."
        if not isinstance(command, str) or not isinstance(cwd, str):
            return
        check_command(command, cwd)
    except Blocked as reason:
        print(f"Blocked by .claude/hooks/guard_git.py: {reason} {reason.advice}",
              file=sys.stderr)
        sys.exit(2)
    except Exception:  # noqa: BLE001 — fail open; branch protection still applies
        return


if __name__ == "__main__":
    main()
