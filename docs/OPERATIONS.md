# Operations runbook

> **Deployment status:** live at <https://uneasy.up.railway.app> since
> 2026-07-12 (Railway Free + Neon free tier, `aws-us-west-2`). Backup
> restore drill done 2026-07-13: workflow artifact downloaded, decrypted
> with `BACKUP_PASSPHRASE`, restored into a scratch DB, accounts verified.
> The restore commands below and in the workflow header are tested, not
> aspirational. Dev runs the same Postgres major as production (17), so a
> dump restores into the local container with no version mismatch.

This project has no admin UI and no automated moderation — at the scale
it's built for (a few concurrent games, ~100 accounts/year), the operator
does everything by hand with `psql` against the production database. This
document is that manual procedure.

All commands assume you have a `psql` shell open against prod. Grab the
connection string from the Neon dashboard (or `$PROD_DATABASE_URL` if you
already have it exported) and connect directly:

```bash
psql "$DATABASE_URL"
```

## Alerts: what reaches Discord, and what to do

The server posts to the same Discord channel that gets feedback and
reset requests (`DISCORD_WEBHOOK_URL`). It never emails or pages anyone else.
Two health alerts exist; each is described by what you'll see, why it exists
and what to do.

`/healthz` stays database-free on purpose (Neon bills awake time, so a probe
that queried the database would exhaust the free compute cap mid-month), which
means the uptime pinger cannot see a database outage. These alerts cover that
gap without waking the database.

### "Database failing" / "Database recovered"

- **Fires** when requests to the database start failing: connection refused,
  Neon suspended or over its quota, "too many connections", a server shutdown.
  Ordinary results from a working database (a missing row, a duplicate
  username) never count.
- **Rate:** one message on the first failure; while it keeps failing, at most
  one more an hour ("still failing", with how long and how many requests); one
  "recovered" message on the first request that works again. A database that
  flaps on and off still produces at most one failure message an hour.
- **How it knows:** a tracer on the connection pool (`ops/tracer.go`) watches
  every query and connection attempt the app makes anyway. It never queries
  the database itself, so it costs nothing while the database is idle, and
  with no traffic there is nothing to notice. A quiet table can therefore have
  an outage that only shows up at the next request or at the next 30-minute
  notify tick.
- **Expected now and then:** Neon occasionally restarts a compute for
  maintenance. A query in flight at that moment fails with SQLSTATE 57P01
  (admin shutdown), which produces one "failing" and one "recovered" message a
  few seconds apart. That is normal; don't chase it.
- **What to do:** read the error in the message. Quota or suspended: check the
  Neon dashboard. Then `psql "$PROD_DATABASE_URL"` to confirm.
- **Not covered:** a server that can't reach the database at startup exits
  rather than serving, so an alert posted at that moment is unlikely to get out. Railway's own
  crash notifications are the signal for that.

### "Database backup overdue"

- **Fires** when the last successful run of the weekly backup
  (`.github/workflows/db-backup.yml`) is more than 8 days old. At most one
  message a day while it stays overdue.
- **Why it exists:** GitHub switches scheduled workflows off after about 60
  days without repository activity, and a switched-off workflow can't report
  that it stopped. So the workflow's last step records its finish time in the
  production database (`ops_backup_status`, one row), and the server reads it.
- **How it runs:** inside the existing 30-minute notify tick
  (`ops/backupwatch.go`), only on ticks between 12:00 and 12:59 UTC and at most
  once per day: the tick was already waking the database, so this adds no extra
  wake-up. The fixed hour (rather than "24 hours since boot") is what stops a
  redeploy from repeating the message; only a restart inside that hour can.
- **Quiet when:** no backup has ever written the row (fresh database, or the
  first run after this shipped hasn't happened yet).
- **What to do:** GitHub → Actions → db-backup. If it says the workflow is
  disabled, enable it, then **Run workflow** once; that run writes a new time and
  the alert stops. See the restore instructions at the top of the workflow if
  you also need a dump. To see the row: `SELECT * FROM ops_backup_status;`.
- **Same gap elsewhere:** the nightly e2e and whole-games workflows have the
  same 60-day switch-off and nothing alerts on either.

## List accounts

```sql
SELECT id, username, email, created_at FROM accounts ORDER BY created_at DESC;
```

## List games

```sql
SELECT id, join_code, phase, current_row, created_at FROM games ORDER BY created_at DESC;
```

## Delete a game

Migration 041 made every foreign key in a game's ownership tree cascade off
`games`, so deleting a game is a single statement — no need to manually
clear child tables first:

```sql
DELETE FROM games WHERE id = <game_id>;
```

This removes the game and everything under it (players, assets, marginalia,
secrets, plans, dice rolls, chat posts, etc.) but leaves accounts intact —
a deleted player's account, and any other games they're in, are untouched.

## Delete an account

`players.account_id` does **not** cascade from `accounts` (deleting a game
must never be able to delete an account, so the FK runs the other
direction). If the account is still seated in any games, delete those games
first or the account delete will fail on the foreign key:

```sql
-- Find what they're in first:
SELECT g.id, g.join_code, g.phase
FROM games g JOIN players p ON p.game_id = g.id
WHERE p.account_id = <account_id>;

-- Delete each game found above (see "Delete a game"), then:
DELETE FROM accounts WHERE id = <account_id>;
```

Deleting the account cascades to its sessions automatically (`sessions`
does cascade off `accounts`), so there's nothing else to clean up.

## Reset a password

There's no self-service password reset at this scale. The "Forgot
password?" link on the login page sends the player to `/locked-out`, a
logged-out form that pings a private Discord channel
(`DISCORD_WEBHOOK_URL`) with their username and how to reach them
(`adr/FEEDBACK_AND_RESET_PLAN.md`). The loop from there:

1. **Discord ping arrives** with the typed username and the requester's
   stated contact channel (email, Discord handle, or "ask my facilitator to
   vouch for me").
2. **Verify the requester** via that contact channel — this is a small,
   facilitated-group game, so a quick "was that you?" over the same channel
   is enough. Don't skip this step; it's the only thing standing in for
   real identity verification.
3. **Generate a reset link**, run locally against the prod `DATABASE_URL`:

   ```bash
   DATABASE_URL="$PROD_DATABASE_URL" PUBLIC_ORIGIN="https://<railway-app>.up.railway.app" \
     go run ./cmd/resetlink '<their username>'
   ```

   This resolves the account case-insensitively, mints a single-use token
   good for 24 hours, stores only its hash, and prints a link:
   `<PUBLIC_ORIGIN>/reset-password?token=...`. The raw token is never stored
   or reprinted — if you lose the output, just run the command again (the
   unused, unexpired token from the first run is harmless to leave behind).
4. **Send the link** over the same contact channel you verified in step 2.
   The player opens it, sets their own new password, and is sent to the
   login page — no placeholder password ever exists, and redeeming the
   token signs out every existing session on that account.

### Break-glass fallback: `hashpw`

If `resetlink` is broken (migration issue, `cmd/resetlink` won't build,
etc.), fall back to setting a password by hand:

```bash
go run ./cmd/hashpw 'the-new-password'
```

This prints a bcrypt hash. Then, in `psql`:

```sql
UPDATE accounts SET password_hash = '<hash from above>', updated_at = now()
WHERE username = '<their username>';
```

This path involves a real plaintext password crossing whatever channel you
send it over — prefer `resetlink` whenever it's working. Tell the player
their new password out-of-band and have them change it immediately from
their profile page.

## Rolling back a deploy

Roll forward, never back past a migration. A migration applies when the server
starts and a redeploy of an older build never runs its down file, so the old
code meets the new schema; and a schema change lands in one step, with the code
reading only the new shape ([Hosting and operations](decisions/hosting-and-operations.md)).
The sharpest case is migration 067: once any account signs in by passkey alone,
its `password_hash` is NULL, and a build from before 067 can't read that row,
so those players are locked out. To undo a bad change, revert it in a new PR.

## A tab left open across a deploy

A player who kept the table open while a new build deployed can see two things:

- **Unstyled or broken panels**, with a console error like `Refused to apply
  style from '…/_app/immutable/assets/….css' because its MIME type
  ('text/html')…`. The tab asks for the old build's hashed files, which are
  gone, and the SPA fallback answers any unknown path with `index.html` and a
  200, so a missing asset never 404s. To confirm, fetch the asset with `curl -sI`
  and compare its `content-length` with `/`'s: equal means it was the fallback.
  A plan panel whose code is gone says so and offers **Reload the page**; the
  preparation forms are part of the table page, so they are unaffected.
- **A "Failed to fetch" banner**: the first request after the tab comes back
  reused a connection the deploy closed.

A reload fixes both, and SvelteKit offers one itself when it notices the new
build (`vite.config.ts` says how). `/_app/version.json` on the live site gives
the running build's time in milliseconds, to date the last deploy.

## A player says a notification never came

Search the server's logs for `push notify`. Each send writes a line, with one exception: the push after a save (below).

- **`push notify: accepted`**, with `push_host` (the push service's host name)
  and `duration_ms`: the push service took the message. That is as far as the
  server can see. Whether the phone showed it is for the phone and its browser:
  a phone asleep or restricted may still hold it.
- **`push notify: device gone, removed`**, with `push_host`: the push service
  answered 404 or 410, so the device's row is deleted, and the player has to
  turn notifications on again on that device. A reminder, a ping or a player's own test found it dead.
- **`push notify: send failed`**, with `err`: the cause, with the request
  address that Go's error wrapper carries removed. As far as the server knows,
  nothing got through. After a timeout the push service may still have taken
  the message.
- **`push notify: a just-saved device is unknown to the push service`**: the push service answered 404 or 410 for a device saved within the last minute. The row is kept, and this reminder, ping or test was not delivered or tried again. The push that follows a save works differently: it is sent up to three times in about 13 seconds, a 404 or 410 writes nothing, and it logs "gave up on a just-saved device" only if every try was answered that way.
- **No line for that device:** no send was tried in that window. The usual
  reasons:
  - the table was used in the last hour, so the reminder was skipped (a skip
    counts as sent);
  - it fell in quiet hours (23:00 to 08:00 in the player's time zone, sent at
    08:15);
  - every one of the player's devices was saved within the minute before the check, and no ping is due, so the reminder waits for the next check;
  - the wait has had its fifth and last reminder: it is not due again until the
    player restarts its reminders or the game moves;
  - the table is archived, and archived tables are left out of every push;
  - the wait was muted, or the device has no subscription.

`last_sent_at`, which the table's "Notified …" line is dated from, is written
before the send. A time there does not prove a push went out: check the log.

## Moderation

If someone posts something awful: delete the game (see above) if it's
scoped to one table, or delete the account if the abuse is coming from a
specific player across games. There is no report button or automated
filter — feedback submissions (pinged to the private Discord channel, see
`handler/notify.go`) are the only inbound signal, so keep an eye on it.
