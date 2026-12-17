#!/usr/bin/env bash
# Keep every session on the latest main, and tell it when PRs merge.
#
# Runs as two hooks (.claude/settings.json):
#   SessionStart       sync_main.sh             — at session start
#   UserPromptSubmit   sync_main.sh --on-prompt — each time the owner writes
#
# Each run:
# 1. Fetches origin (on prompts, at most every 30s) and fast-forwards the
#    main checkout, so the dev containers (which mount it) run the latest
#    main and new worktrees branch from it. Restarts the Vite container when
#    frontend dependencies changed, because it only runs `npm install` at
#    start-up, and the Go server containers when migrations changed, because
#    Air doesn't watch db/migrations and the migrations are embedded at build.
# 2. Tells this session which PRs merged since it last looked. Each session
#    remembers the last origin/main it saw, so it hears about a merge even
#    when another session's run did the fast-forward. If those merges changed
#    a skill, names it: a summarised session is handed the copy of a skill it
#    first loaded, so a coordinator worked from a review skill two days old.
# 3. In the main checkout (the coordinator's), also says which PRs merged into
#    a branch other than main (an integration branch) since the session last
#    asked GitHub: the merge commits in 2 only show what landed on main.
# 4. In the main checkout, says when a PR marked ready has failed CI, or has
#    had no CI run on its latest commit for ten minutes.
# 5. In a worktree whose branch has no commits of its own yet, fast-forwards
#    the branch too, so new work never starts from a stale main; a branch
#    with its own work is told to rebase.
#
# Only ever fast-forwards, and leaves anything with local changes alone.
# What it prints is added to the session's context; on prompts it prints
# only when something changed.

set -u
on_prompt=false
[ "${1:-}" = "--on-prompt" ] && on_prompt=true
input=$(cat 2>/dev/null || true)
session_id=$(sed -n 's/.*"session_id" *: *"\([^"]*\)".*/\1/p' <<<"$input" | head -1)

here=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
common=$(cd "$here" && cd "$(git rev-parse --git-common-dir)" && pwd)
main_checkout=$(dirname "$common")
state="$common/sync_main"
mkdir -p "$state/seen"

say() { echo "sync_main: $*"; }

# One run at a time: sessions started together would otherwise race on the
# fetch and the fast-forward. A prompt run just skips; a start-up run waits.
lock="$state/lock"
locked=false
for _ in $(seq 1 20); do
  if mkdir "$lock" 2>/dev/null; then locked=true; break; fi
  # A lock left by a killed run is stale after a minute.
  if [ -n "$(find "$lock" -maxdepth 0 -mmin +1 2>/dev/null)" ]; then
    rmdir "$lock" 2>/dev/null; continue
  fi
  $on_prompt && exit 0
  sleep 0.5
done
$locked || exit 0
trap 'rmdir "$lock" 2>/dev/null' EXIT

# ── Fetch ─────────────────────────────────────────────────────────────────────
fresh=""
$on_prompt && fresh=$(find "$common/FETCH_HEAD" -mtime -30s 2>/dev/null)
if [ -z "$fresh" ]; then
  # Give up on a stalled network rather than hanging until the hook timeout.
  if ! git -C "$main_checkout" -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=10 \
      fetch -q origin main 2>/dev/null; then
    $on_prompt || say "couldn't fetch origin; main may be stale."
    exit 0
  fi
fi
origin_main=$(git -C "$main_checkout" rev-parse -q --verify origin/main) || exit 0

# ── The main checkout ─────────────────────────────────────────────────────────
branch=$(git -C "$main_checkout" branch --show-current)
before=$(git -C "$main_checkout" rev-parse HEAD)
if [ "$before" = "$origin_main" ]; then
  :
elif [ "$branch" != main ]; then
  $on_prompt || say "the main checkout is on '${branch:-a detached HEAD}', not main; left alone."
elif [ -n "$(git -C "$main_checkout" status --porcelain --untracked-files=no)" ]; then
  say "the main checkout has uncommitted changes, so it wasn't updated to the latest main."
elif git -C "$main_checkout" merge -q --ff-only origin/main 2>/dev/null; then
  say "main checkout fast-forwarded to $(git -C "$main_checkout" log -1 --format='%h %s')."
  changed=$(git -C "$main_checkout" diff --name-only "$before" HEAD)
  if grep -q '^frontend/package-lock.json$' <<<"$changed"; then
    if docker restart uneasy-frontend-1 >/dev/null 2>&1; then
      say "frontend dependencies changed; restarted the Vite container."
    else
      say "frontend dependencies changed; restart the Vite container (docker restart uneasy-frontend-1)."
    fi
  fi
  if grep -q '^db/migrations/' <<<"$changed"; then
    if docker restart uneasy-server-1 uneasy-server-e2e-1 >/dev/null 2>&1; then
      say "migrations changed; restarted the Go server containers to apply them."
    else
      say "migrations changed; restart the Go server containers (docker restart uneasy-server-1 uneasy-server-e2e-1)."
    fi
  fi
  if grep -qE '^(Dockerfile\.dev|docker-compose\.yml|\.air.*\.toml)$' <<<"$changed"; then
    say "the dev stack's own config changed; tell the owner to rebuild it (docker compose up -d --build)."
  fi
else
  say "the main checkout can't fast-forward to origin/main; left alone."
fi

# ── What merged since this session last looked ────────────────────────────────
merged_news=false
if [ -n "$session_id" ]; then
  seen_file="$state/seen/$session_id"
  seen=$(cat "$seen_file" 2>/dev/null || true)
  if [ -n "$seen" ] && [ "$seen" != "$origin_main" ] &&
      git -C "$main_checkout" merge-base --is-ancestor "$seen" "$origin_main" 2>/dev/null; then
    # GitHub's merge commits read "Merge pull request #N from …", then the
    # PR title as the first line of the body.
    for c in $(git -C "$main_checkout" log --merges --reverse --format=%h "$seen..$origin_main"); do
      pr=$(git -C "$main_checkout" log -1 --format=%s "$c" | sed -n 's/^Merge pull request \(#[0-9]*\).*/\1/p')
      [ -n "$pr" ] || continue
      say "merged into main since this session last checked: $pr $(git -C "$main_checkout" log -1 --format=%b "$c" | head -1)"
      merged_news=true
    done
    skills=$(git -C "$main_checkout" diff --no-renames --name-only "$seen" "$origin_main" \
      -- .claude/skills | cut -d/ -f3 | sort -u | paste -sd, - | sed 's/,/, /g')
    if [ -n "$skills" ]; then
      say "skills changed on main since this session last checked: $skills. Reread each before you follow it again (git show origin/main:.claude/skills/<name>/SKILL.md); the copy already loaded is the old one."
    fi
  fi
  echo "$origin_main" >"$seen_file"
  # Forget sessions untouched for two weeks.
  find "$state/seen" -type f -mtime +14 -delete 2>/dev/null
fi

# ── PRs merged into a branch other than main (the main checkout only) ────────
# The merge commits above only show PRs that landed on main. A PR whose base is
# an integration branch (say claude/prologue-rounds) never shows up there, so
# the coordinator three times told the owner a PR was waiting to be merged
# after the owner had merged it. GitHub knows: one `gh pr list` call, at most
# every two minutes, for what merged since this session last asked.
#   - The time of the last ask is kept per session, next to its "seen" commit;
#     a first run only records it.
#   - GitHub's search index can lag a merge, so each ask reaches ten minutes
#     back past the last one, and the PR numbers already reported are kept and
#     skipped.
#   - A failed, slow or offline gh reports nothing and keeps the old time, but
#     touches the file so the two-minute throttle still holds.
if [ "$here" = "$main_checkout" ] && [ -n "$session_id" ] && command -v gh >/dev/null 2>&1; then
  asked_file="$state/asked/$session_id"
  reported_file="$state/asked/$session_id.prs"
  mkdir -p "$state/asked"
  asked=$(cat "$asked_file" 2>/dev/null || true)
  now_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  case "$asked" in
    '') echo "$now_utc" >"$asked_file" ;;
    # Only a timestamp we wrote ourselves goes into the search and the filter.
    [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z)
      if ! $on_prompt || [ -z "$(find "$asked_file" -mmin -2 2>/dev/null)" ]; then
        since=$(python3 -I -c 'import sys, datetime as d
t = d.datetime.strptime(sys.argv[1], "%Y-%m-%dT%H:%M:%SZ") - d.timedelta(minutes=10)
print(t.strftime("%Y-%m-%dT%H:%M:%SZ"))' "$asked" 2>/dev/null || true)
        out="$state/asked/.list.$session_id"
        ok=false
        if [ -n "$since" ]; then
          # `exec`, so the pid is gh's own and a timeout kills gh, not a wrapper.
          ( cd "$main_checkout" && exec gh pr list --state merged --search "merged:>=$since" --limit 50 \
              --json number,title,baseRefName,mergedAt \
              --jq ".[] | select(.baseRefName != \"main\" and .mergedAt > \"$since\")
                    | \"\(.number)\tmerged into \(.baseRefName) since this session last checked: #\(.number) \(.title)\"" \
              >"$out" 2>/dev/null ) &
          pid=$!
          for _ in $(seq 1 25); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
          if kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null
          elif wait "$pid"; then
            ok=true
          fi
        fi
        if $ok; then
          touch "$reported_file"
          while IFS="$(printf '\t')" read -r number line; do
            [ -n "$line" ] || continue
            grep -qx "$number" "$reported_file" && continue
            say "$line"
            echo "$number" >>"$reported_file"
            merged_news=true
          done <"$out"
          tail -n 200 "$reported_file" >"$reported_file.tmp" && mv "$reported_file.tmp" "$reported_file"
          echo "$now_utc" >"$asked_file"
        else
          touch "$asked_file"
        fi
        rm -f "$out"
      fi ;;
    *) echo "$now_utc" >"$asked_file" ;;
  esac
  # Forget sessions untouched for two weeks.
  find "$state/asked" -type f -mtime +14 -delete 2>/dev/null
fi

# ── CI on PRs marked ready (the main checkout only) ───────────────────────────
# The coordinator, in the main checkout, marks PRs ready while their CI is
# often still running. Twice the run then failed and the owner found it first;
# twice GitHub never started a run on a PR's latest commit. So: at most every
# two minutes, list the open non-draft PRs and say, once per commit, when one's
# CI has failed, or when its latest commit still has no run after ten minutes.
if [ "$here" = "$main_checkout" ] && command -v gh >/dev/null 2>&1; then
  ci="$state/ci"
  mkdir -p "$ci"
  stamp="$ci/.checked"
  if [ -z "$(find "$stamp" -mmin -2 2>/dev/null)" ]; then
    touch "$stamp"
    out="$ci/.list"
    # gh can hang on a bad network; give it five seconds, inside the hook's 15.
    # One commit can have two runs of a workflow, one of them cancelled by
    # GitHub as a duplicate (PR #535: a false alarm). Only each workflow's
    # newest run is judged, as a whole: the cancelled run's `check` job fails,
    # and it is the only `check` there is until the other run reaches its own.
    ( cd "$main_checkout" && gh pr list --state open --json number,isDraft,headRefOid,statusCheckRollup \
        --jq 'def run: (.detailsUrl // "") | (split("/actions/runs/")[1] // "") | split("/")[0];
          def newest_runs: [group_by(.workflowName // .context)[]
            | group_by(run) | max_by([(map(.startedAt // "") | max), (.[0] | run)])[]];
          .[] | select(.isDraft | not) | [(.number|tostring), .headRefOid[0:7],
          (if (.statusCheckRollup | length) == 0 then "none"
           elif any(.statusCheckRollup | newest_runs[]; ((.conclusion // .state) | tostring)
                    | test("FAILURE|CANCELLED|TIMED_OUT|ERROR")) then "fail"
           else "other" end)] | join(" ")' >"$out" 2>/dev/null ) &
    pid=$!
    for _ in $(seq 1 25); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
    kill "$pid" 2>/dev/null
    now=$(date +%s)
    while read -r pr sha status; do
      [ -n "$pr" ] || continue
      rec="$ci/$pr"
      old_sha=""
      [ -f "$rec" ] && read -r old_sha old_status first told <"$rec"
      [ "$old_sha" = "$sha" ] && [ "$old_status" = "$status" ] || { first=$now; told=no; }
      if [ "$status" = fail ] && [ "$told" != yes ]; then
        say "CI failed on ready PR #$pr at $sha. Read it (gh pr checks $pr), tell the owner, and send it back or mark it draft."
        told=yes
      elif [ "$status" = none ] && [ "$told" != yes ] && [ $((now - first)) -ge 600 ]; then
        say "ready PR #$pr has no CI run on its latest commit ($sha) after ten minutes. GitHub may have dropped the push event: ask its session to push again (an empty commit works) before the owner merges."
        told=yes
      fi
      echo "$sha $status $first $told" >"$rec"
    done <"$out"
  fi
fi

# ── This session's worktree ───────────────────────────────────────────────────
[ "$here" = "$main_checkout" ] && exit 0
own=$(git -C "$here" rev-list --count origin/main..HEAD 2>/dev/null) || exit 0
behind=$(git -C "$here" rev-list --count HEAD..origin/main 2>/dev/null) || exit 0
[ "$behind" -eq 0 ] && exit 0
# On prompts, speak only when main has just moved, not on every message.
$on_prompt && ! $merged_news && exit 0
dirty=$(git -C "$here" status --porcelain --untracked-files=no)
if [ "$own" -eq 0 ] && [ -z "$dirty" ]; then
  if git -C "$here" merge -q --ff-only origin/main 2>/dev/null; then
    say "this branch had no commits yet; fast-forwarded it to the latest main."
  else
    say "this branch is behind main but couldn't fast-forward (an untracked file in the way?). Run git merge --ff-only origin/main and read the error."
  fi
elif [ "$own" -eq 0 ]; then
  say "this branch is behind main and has uncommitted changes. Commit them, then git rebase origin/main."
else
  say "this branch is behind main by $behind commit(s). Rebase onto it (git rebase origin/main) before opening a PR."
fi
exit 0
