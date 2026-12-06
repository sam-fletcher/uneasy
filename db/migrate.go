package db

import (
	"embed"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/source/iofs"

	// pgx driver for golang-migrate. It registers the "pgx5" URL scheme and
	// runs on pgx's database/sql adapter (pgx/v5/stdlib), the same driver
	// family the app's pool uses.
	_ "github.com/golang-migrate/migrate/v4/database/pgx/v5"
)

// migrations embeds the SQL files at compile time so the binary is
// self-contained — no need to ship the sql files alongside the binary.
//
//go:embed migrations/*.sql
var migrations embed.FS

// migrateScheme is the URL scheme the pgx/v5 migrate adapter registers.
const migrateScheme = "pgx5://"

// urlSchemeRE is RFC 3986's scheme grammar. Only text that matches is safe to
// quote back in an error: a key=value DSN with a later "://" would otherwise
// put its password in the "scheme".
var urlSchemeRE = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9+.-]*$`)

// migrateURL rewrites a Postgres URL (postgres:// or postgresql://, the two
// spellings the app accepts) to the pgx5:// scheme migrate's pgx adapter
// needs. Everything after the scheme — credentials, host, path, query — is
// kept byte for byte; the adapter turns the scheme back into postgres:// before
// connecting. An error never carries the URL, which holds the password: it
// quotes the scheme only when the text before "://" really is one.
func migrateURL(dbURL string) (string, error) {
	scheme, rest, ok := strings.Cut(dbURL, "://")
	if !ok {
		return "", errors.New("db: database URL has no scheme")
	}
	switch strings.ToLower(scheme) {
	case "postgres", "postgresql", "pgx5":
		return migrateScheme + rest, nil
	}
	if !urlSchemeRE.MatchString(scheme) {
		return "", errors.New("db: database URL has no valid scheme")
	}
	return "", fmt.Errorf("db: unsupported database URL scheme %q", scheme)
}

// RunMigrations applies any pending "up" migrations against the given
// Postgres URL and returns nil if the schema is already up to date.
func RunMigrations(dbURL string) (err error) {
	src, err := iofs.New(migrations, "migrations")
	if err != nil {
		return fmt.Errorf("db: open migration source: %w", err)
	}

	migURL, err := migrateURL(dbURL)
	if err != nil {
		return err
	}

	m, err := migrate.NewWithSourceInstance("iofs", src, migURL)
	if err != nil {
		return fmt.Errorf("db: create migrator: %w", err)
	}
	defer func() {
		errSource, errDB := m.Close()
		err = errors.Join(err, errSource, errDB)
	}()

	if err = m.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("db: run migrations: %w", err)
	}

	return nil
}
