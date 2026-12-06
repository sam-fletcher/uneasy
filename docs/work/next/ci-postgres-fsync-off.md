---
title: "CI: run the test Postgres with fsync off"
order: 50
---

The CI database is a throwaway service container, so durability buys nothing.
On the dev container, with the faster per-test reset in place, the whole
`handler` integration package took 132 s with Postgres's defaults and 96 s with
`fsync=off synchronous_commit=off full_page_writes=off` (315 s and 187 s before
that fix): 27% off what is left. The per-test reset used to be the cost
those settings halved; now the commits are.

A service container can't take command-line flags, but `fsync` reloads without
a restart. A step before `make test-integration` could run
`psql … -c "ALTER SYSTEM SET fsync = off" -c "SELECT pg_reload_conf()"` (the
same for the other two) against `uneasy_test`.

Not done because a local number isn't a CI number, and CI's own times swing
twofold. Do it once the faster-reset PR has merged and the next 15–20 runs of
`make test-integration` are in: `docs/work/notes/integration-suite-speed-d8983a.md`
has the recipe for sampling them. If most still take over about 150 s, add the
step and re-sample; if they sit near 100 s, drop this item.
