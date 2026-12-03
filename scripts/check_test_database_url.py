#!/usr/bin/env python3
"""Refuse an integration run against a database it must not TRUNCATE.

`make test-integration` and `make test-integration-run` call this before
`go test`. The integration suite TRUNCATEs the database TEST_DATABASE_URL
names, so a URL that names the dev database `uneasy` must never reach it, and
neither must a URL with no database name: libpq then connects to the database
named after the user, which is `uneasy` again.

Exit 0 when the URL may be used. Otherwise exit 1 with one line on stderr
saying why. The reason never includes the URL, which carries a password.

The URL is read from the environment, not argv, so the password never shows
in `ps`.
"""

import os
import re
import sys
from urllib.parse import parse_qs, unquote, urlsplit

DEV_DATABASE = "uneasy"
URI_SCHEME = re.compile(r"postgres(ql)?://")
KEYWORD_DBNAME = re.compile(r"(?:^|\s)dbname\s*=\s*'?([^'\s]*)")


def database_names(url):
    """Every database name libpq would take from `url`, '' where it has none.

    A URI names its database in the path, and libpq also accepts ?dbname=,
    which can override it, so both are returned and either can be checked.
    A keyword string (host=... dbname=...) has only the dbname= entry.
    """
    if URI_SCHEME.match(url):
        parts = urlsplit(url)
        names = [unquote(parts.path.strip("/"))]
        names += parse_qs(parts.query, keep_blank_values=True).get("dbname", [])
        return names
    match = KEYWORD_DBNAME.search(url)
    return [match.group(1) if match else ""]


def refusal(url):
    """The reason to refuse `url`, or '' when it names a database it may use."""
    if not url.strip():
        return "TEST_DATABASE_URL is empty"
    names = database_names(url)
    if not any(names):
        return "TEST_DATABASE_URL names no database"
    if any(name.lower() == DEV_DATABASE for name in names):
        return f"TEST_DATABASE_URL names the dev database '{DEV_DATABASE}'"
    return ""


def main():
    reason = refusal(os.environ.get("TEST_DATABASE_URL", ""))
    if reason:
        print(
            f"refusing to run integration tests: {reason}; "
            "use a test database such as uneasy_test (see the test-worktree skill)",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
