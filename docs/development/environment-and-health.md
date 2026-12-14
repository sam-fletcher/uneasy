# Environment, health check and backups

## Environment variables

| Variable       | Default                                              | Notes                          |
|----------------|------------------------------------------------------|--------------------------------|
| `DATABASE_URL` | required                                             | Postgres connection string     |
| `PORT`         | `8080`                                               | HTTP listen port               |
| `DEV_MODE`     | `false`                                              | Proxy frontend to `VITE_URL`   |
| `VITE_URL`     | `http://localhost:5173`                              | Vite dev server address        |
| `UNEASY_DEV`   | unset                                                | If `1`, mounts `/api/dev/*` shortcuts (see [Dev testing workflow](dev-testing-workflow.md)) and Go profiling at `/debug/pprof/*`, and (like `DEV_MODE`) logs one `db trace` line per API request — `queries=N trips=T row_state_trips=R db_ms=X`, where `trips` is the serial chain of round trips, the number that decides latency against the remote production database, and `row_state_trips` is how much of it was spent before `row_state.changed` went out, which is what the table waits on for a turn's next step (`middleware/querytrace.go`) |
| `PUBLIC_ORIGIN`| unset                                                | Public URL the server is reachable at, e.g. `https://uneasy.example`. Unset = dev behavior (cookies without `Secure`, no HSTS, WebSocket accepts any Origin). When set with an `https://` scheme: session cookies get `Secure`, responses get HSTS, and the WebSocket handshake only accepts that host as Origin. Passkeys are bound to its host (the WebAuthn relying-party id), so changing it in production strands every passkey made before (`handler/passkeys.go`). Unset, passkeys work from any `http://localhost:<port>` page; open dev as `localhost`, not `127.0.0.1`, which WebAuthn refuses. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | unset | Web-push signing keypair (adr/NOTIFICATIONS_PLAN.md). Unset in dev: turn notifications are logged to stdout instead of sent. Generate once with the one-off snippet below. |
| `VAPID_SUBJECT`  | unset | Contact info sent to the push service (a `mailto:` address or an `https://` URL), e.g. `mailto:you@example.com`. |

One-off VAPID keypair generation — save as a scratch `main.go` inside `uneasy/` (it already depends on `webpush-go`) and `go run` it once:

```go
package main

import (
	"fmt"

	webpush "github.com/SherClockHolmes/webpush-go"
)

func main() {
	priv, pub, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		panic(err)
	}
	fmt.Println("VAPID_PUBLIC_KEY=" + pub)
	fmt.Println("VAPID_PRIVATE_KEY=" + priv)
}
```

## Health check & database backups

`GET /healthz` returns `200 ok` without touching the database — point hosting
platform health checks here. Keep it DB-free: a health check that queries
Postgres would keep a scale-to-zero database (e.g. Neon) awake around the
clock.

[.github/workflows/db-backup.yml](../../.github/workflows/db-backup.yml) takes a
weekly encrypted `pg_dump` of the production database and stores it as a
GitHub Actions artifact (90-day retention). It skips cleanly until two
repository secrets are configured — set these at deploy time:

| Secret | Purpose |
|---|---|
| `PROD_DATABASE_URL` | Postgres connection string for the production DB |
| `BACKUP_PASSPHRASE` | Encrypts dumps (artifacts are visible to anyone who can see the repo) |

Restore instructions are in a comment at the top of the workflow file.

The workflow's last step records its finish time in the production database
(`ops_backup_status`, one row, written with the same `PROD_DATABASE_URL`). A
disabled workflow can't report itself, so the server reads that row once a day
and posts to Discord if the last backup is over 8 days old.

### Alerts

Two server-health messages go to the Discord webhook (`DISCORD_WEBHOOK_URL`, the
one feedback uses); the runbook ([OPERATIONS.md](../OPERATIONS.md#alerts-what-reaches-discord-and-what-to-do))
says what to do about each:

- **Database failing / recovered** (`ops/dbfailure.go`, `ops/tracer.go`): a tracer on
  the pgx pool sees every query and connection attempt, so failures are noticed
  without any query of the monitor's own. One message at the first failure, at most
  one an hour while it continues, one on recovery.
- **Backup overdue** (`ops/backupwatch.go`): checked from the notify ticker in the
  12:00 UTC hour, at most one message a day, so it adds no database wake-ups and
  a redeploy can't repeat it.

Neither runs a query to find out whether the database is up: anything that did
would keep Neon awake. In dev, `DISCORD_WEBHOOK_URL` is unset and the messages
are logged instead. Tests use a fake clock and a fake poster, so none sends a real
message.

