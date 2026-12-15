#!/usr/bin/env bash
# Builds the production image (the root Dockerfile) and starts it, as a deploy
# does: no dev settings, and an empty Postgres it must migrate. `make image-check`.
#
# Nothing else builds that Dockerfile before a deploy. The other checks run the
# same code on the runner's own Go and Node, so a base image that no longer
# builds, or a runtime stage missing a file the server reads, passes them all.
#
# It does not look at `Dockerfile.dev`, at scripts the page loads later (only the
# ones it names), or at anything a player does past the first page. On a Mac,
# Docker also runs a server built for another processor. And the build copies the
# folder as it is: a leftover local `cmd/server/frontend_dist` can stand in for a
# frontend the Dockerfile no longer copies. A clean checkout, as in CI, has none.
#
# Needs only Docker: it brings its own database and network, on a free port, and
# removes them when it ends. The image's layers stay in Docker's build cache.
set -euo pipefail
cd "$(dirname "$0")/.."

readonly WAIT_SECONDS=60
# Not 8080, the server's default: the host picks the port, so a server that
# ignores PORT must not pass.
readonly PORT=8437
name="uneasy-image-check-$$"
image="$name:latest"
scratch=$(mktemp -d)

cleanup() {
	docker rm -f -v "$name-app" "$name-db" >/dev/null 2>&1 || true
	docker network rm "$name" >/dev/null 2>&1 || true
	docker image rm "$image" >/dev/null 2>&1 || true
	rm -rf "$scratch"
}
trap cleanup EXIT
# Without these, bash can carry on after a Ctrl-C that only Docker heard.
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
	echo "image-check: $1" >&2
	if docker container inspect "$name-app" >/dev/null 2>&1; then
		echo "--- the server's log" >&2
		docker logs --tail 40 "$name-app" >&2 || true
	fi
	exit 1
}

# Runs the rest of its arguments once a second until they succeed.
wait_for() {
	local what=$1 deadline=$((SECONDS + WAIT_SECONDS))
	shift
	while ((SECONDS < deadline)); do
		if "$@" >/dev/null 2>&1; then return; fi
		sleep 1
	done
	fail "$what after ${WAIT_SECONDS}s"
}

# The Postgres the dev stack runs, so a major bump there is not missed here.
postgres=$(sed -n 's/^ *image: *\(postgres:[^ ]*\).*$/\1/p' docker-compose.yml | head -n 1)
[ -n "$postgres" ] || fail "no postgres image in docker-compose.yml"

docker build --tag "$image" . || fail "the production image does not build"

docker network create "$name" >/dev/null
docker run --detach --name "$name-db" --network "$name" \
	-e POSTGRES_USER=uneasy -e POSTGRES_PASSWORD=uneasy -e POSTGRES_DB=uneasy "$postgres" >/dev/null
# Over TCP: while the image sets the database up, its server answers only on the
# Unix socket, and then restarts.
wait_for "Postgres was not ready" docker exec "$name-db" pg_isready -h 127.0.0.1 -U uneasy -d uneasy

docker run --detach --name "$name-app" --network "$name" --publish "127.0.0.1::$PORT" \
	-e PORT="$PORT" -e PUBLIC_ORIGIN=https://uneasy.example \
	-e DATABASE_URL="postgres://uneasy:uneasy@$name-db:5432/uneasy?sslmode=disable" "$image" >/dev/null || fail "the server did not start"

# The server listens only once its migrations have run, and exits if one fails.
answers_or_stopped() {
	[ "$(docker inspect -f '{{.State.Running}}' "$name-app")" = true ] || return 0
	address=$(docker port "$name-app" "$PORT/tcp" | head -n 1)
	[ "$(curl -fsS --max-time 5 "http://$address/healthz")" = ok ]
}
wait_for "the server did not answer /healthz" answers_or_stopped
[ "$(docker inspect -f '{{.State.Running}}' "$name-app")" = true ] || fail "the server stopped as it started"

# The frontend is embedded in the binary. An unknown path answers with index.html
# and a 200, so ask for each script the page names and look at what came back.
curl -fsS --max-time 10 "http://$address/" -o "$scratch/index.html" || fail "the home page did not load"
scripts=$(grep -o '/_app/immutable/[^"]*\.js' "$scratch/index.html" | sort -u) || true
[ -n "$scripts" ] || fail "the home page names no script: is the frontend in the binary?"
for script in $scripts; do
	type=$(curl -fsS --max-time 10 -o /dev/null -w '%{content_type}' "http://$address$script") || fail "$script did not load"
	case $type in
	text/javascript* | application/javascript*) ;;
	*) fail "$script came back as '$type', not JavaScript" ;;
	esac
done

# UNEASY_DEV=1 in the image would open the dev routes and the profiler to anyone.
# Both are mounted together; without them this path is the page, like any other.
curl -fsS --max-time 10 "http://$address/debug/pprof/" -o "$scratch/pprof" || fail "/debug/pprof/ did not load"
cmp -s "$scratch/index.html" "$scratch/pprof" || fail "/debug/pprof/ is not the app's page: are the dev routes on?"

# The server starts without these and fails later, some of it silently: the time
# zones (a player's zone and quiet hours), and the certificates (every HTTPS call
# it makes: the push services and the Discord webhook).
for file in /usr/share/zoneinfo/Europe/London /etc/ssl/certs/ca-certificates.crt; do
	docker exec "$name-app" test -s "$file" || fail "$file is missing from the image"
done

echo "image-check: the production image builds, migrates an empty database and serves the app"
