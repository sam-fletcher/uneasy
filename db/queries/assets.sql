-- sqlc query file for assets, marginalia, and secrets.

-- ── Assets ───────────────────────────────────────────────────────────

-- name: CreateAsset :one
INSERT INTO assets (game_id, owner_id, creator_id, asset_type, name, is_main_character)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING *;

-- name: GetAssetByID :one
SELECT * FROM assets WHERE id = $1;

-- name: ListAssetsByGame :many
SELECT * FROM assets WHERE game_id = $1 AND is_destroyed = FALSE
ORDER BY created_at ASC;

-- name: ListAllAssetsByGame :many
-- Like ListAssetsByGame but INCLUDES destroyed assets. Used ONLY by the
-- retinue display handler so destroyed assets can render as read-only
-- "tombstone" cards. Never use this in gameplay logic — every mechanics
-- path (counts, plan targeting, roll staging) must stay on the filtered
-- ListAssetsByGame / ListAssetsByOwner so destroyed assets never leak in.
SELECT * FROM assets WHERE game_id = $1
ORDER BY created_at ASC;

-- name: ListAssetNamesByGame :many
-- Every asset name a game has ever used, INCLUDING destroyed assets, for
-- deduping the suggestion pools. Destroyed assets stay burnt on purpose: a
-- name that has been in the fiction shouldn't come back as a fresh idea
-- just because the asset died. Pairs with ListMarginaliaTextByGame, which
-- keeps torn marginalia for the same reason.
--
-- This is NOT the ListAllAssetsByGame escape hatch — it returns bare names,
-- so no destroyed asset can reach a mechanics path through it.
SELECT name FROM assets WHERE game_id = $1;

-- name: ListAssetsByIDs :many
-- The batched form of GetAssetByID, for the plan-resolution paths that
-- validate a caller-supplied list of asset ids (invoked artifacts, leveraged
-- assets, abandoned disagreement peers). Each of those looped GetAssetByID
-- once per id, which on Neon is ~25ms of round trip per element of a list the
-- client controls the length of.
--
-- Filters nothing, deliberately: this is the parity replacement for a
-- GetAssetByID loop, so it must return destroyed assets too — every caller
-- does its own is_destroyed check, and some of them (hfBreakAbandonedDisagreement
-- Peers) rely on seeing the destroyed row to skip it. Do NOT reach for this
-- where ListAssetsByGame would do; that one keeps destroyed assets out of
-- mechanics paths by construction.
--
-- Callers must handle a short result: an id that matches no row is simply
-- absent, which is the err != nil arm of the loop this replaces.
SELECT * FROM assets WHERE id = ANY(sqlc.arg(asset_ids)::BIGINT[])
ORDER BY id;

-- name: ListAssetsByOwner :many
SELECT * FROM assets WHERE owner_id = $1 AND is_destroyed = FALSE
ORDER BY created_at ASC;

-- name: UpdateAssetName :exec
UPDATE assets SET name = $2 WHERE id = $1;

-- name: SetMainCharacter :exec
UPDATE assets SET is_main_character = $2 WHERE id = $1;

-- name: GetMainCharacterByOwner :one
-- Returns the player's main-character asset in this game, if any. A player
-- should hold exactly one; ORDER BY id keeps the pick deterministic (oldest
-- wins) should the invariant ever be broken, rather than leaving it to
-- Postgres row order.
SELECT * FROM assets
WHERE game_id = $1 AND owner_id = $2 AND is_main_character = TRUE AND is_destroyed = FALSE
ORDER BY id
LIMIT 1;

-- name: ClearMainCharacter :exec
-- Unset main character for all of a player's assets in a game.
UPDATE assets SET is_main_character = FALSE
WHERE owner_id = $1 AND game_id = $2 AND is_main_character = TRUE;

-- name: SetAssetLeveraged :exec
UPDATE assets SET is_leveraged = $2 WHERE id = $1;

-- name: RefreshAssetsByIDs :many
-- Un-leverages every listed asset in one statement and returns the refreshed
-- rows, so the refresh action's per-asset UPDATE + re-read loop collapses to
-- one trip. Callers validate ownership and the leveraged state beforehand
-- (ListAssetsByIDs).
UPDATE assets SET is_leveraged = FALSE
WHERE id = ANY(sqlc.arg(asset_ids)::BIGINT[])
RETURNING *;

-- name: TransferAsset :exec
-- Reassign an asset to a new owner. Clearing is_main_character is part of the
-- transfer itself, not the caller's job: a main character is per-owner, so it
-- can never remain "main" across an ownership boundary. This single chokepoint
-- backs every take/trade/payment path (direct takes, Exchange Courtiers, Host
-- Festivity, Make War payments, Propose Duel, Spread Rumors/Propaganda, etc.),
-- guaranteeing a player can never end up holding two main characters. The
-- player who *lost* their main character then owes a replacement choice,
-- surfaced as RowStateAwaitMainCharacterChoice.
UPDATE assets SET owner_id = $2, is_main_character = FALSE WHERE id = $1;

-- name: LeverageAllPlayerAssets :exec
-- Mark every one of a player's non-destroyed assets in a game as leveraged.
-- Backs the "conscript a new main character" escape hatch: a player with no
-- peers left may create one, but the cost is that all of their assets
-- (including the new peer) become leveraged.
UPDATE assets SET is_leveraged = TRUE
WHERE owner_id = $1 AND game_id = $2 AND is_destroyed = FALSE;

-- name: ListPlayersMissingMainCharacter :many
-- Returns the ids of players in a game who have no non-destroyed main
-- character. In the main event every player must always have exactly one, so a
-- non-empty result means those players owe a replacement choice (their main
-- character was taken, traded, or destroyed). Drives
-- RowStateAwaitMainCharacterChoice.
--
-- Seat order (joined_at, then id for players who joined in one transaction and
-- share a timestamp): the first id is the one a watcher's copy of the step is
-- drawn as, so two loads must never list the same players differently.
SELECT p.id FROM players p
WHERE p.game_id = $1
  AND NOT EXISTS (
    SELECT 1 FROM assets a
    WHERE a.owner_id = p.id
      AND a.game_id = p.game_id
      AND a.is_main_character = TRUE
      AND a.is_destroyed = FALSE
  )
ORDER BY p.joined_at, p.id;

-- name: DestroyAsset :exec
UPDATE assets SET is_destroyed = TRUE, destroyed_at = now() WHERE id = $1;

-- name: DestroyIfAllMarginaliaTorn :execrows
-- Marks an asset destroyed iff none of its marginalia remain intact. The
-- caller (the TearMarginalia handler) invokes this after a tear; a return
-- of 1 means the tear completed the destruction, 0 means the asset still
-- has at least one intact marginalia and survives. Composing the rule in
-- a single statement keeps the "last tear destroys" invariant testable at
-- the queries layer instead of buried in handler logic.
UPDATE assets a
SET is_destroyed = TRUE, destroyed_at = now()
WHERE a.id = $1
  AND a.is_destroyed = FALSE
  AND EXISTS (SELECT 1 FROM marginalia m WHERE m.asset_id = a.id)
  AND NOT EXISTS (SELECT 1 FROM marginalia m WHERE m.asset_id = a.id AND m.is_torn = FALSE);

-- name: CountPeerAssets :one
-- Returns the number of non-destroyed peer assets owned by a player in a game.
-- Used to determine whether a player is eligible to be focus player or prepare plans.
SELECT count(*) FROM assets
WHERE game_id = $1 AND owner_id = $2 AND asset_type = 'peer' AND is_destroyed = FALSE;

-- name: CountBlankAssetsByOwner :one
-- Counts a player's live assets carrying no marginalia rows at all. Such an
-- asset has nothing to tear, so a break against it can't go through
-- DestroyIfAllMarginaliaTorn (above), whose EXISTS guard would never fire;
-- breakAsset destroys it outright instead (D3). The prologue's closing step
-- gates Ready on this reaching zero so new games never mint one — see
-- adr/DRAFT_PEERS_AND_BLANK_ASSETS_PLAN.md (D2). Note "no rows", not "no
-- intact rows": a fully-torn asset is already destroyed by the time this
-- could see it.
SELECT count(*) FROM assets a
WHERE a.game_id = $1
  AND a.owner_id = $2
  AND a.is_destroyed = FALSE
  AND NOT EXISTS (SELECT 1 FROM marginalia m WHERE m.asset_id = a.id);

-- ── Marginalia ───────────────────────────────────────────────────────

-- name: GetMarginaliaByID :one
SELECT * FROM marginalia WHERE id = $1;

-- name: CreateMarginalia :one
INSERT INTO marginalia (asset_id, position, text)
VALUES ($1, $2, $3)
RETURNING *;

-- name: CreateTitleMarginalia :one
-- Like CreateMarginalia but stamps the canonical title id (ADR-007). Used by the
-- title-claim paths: the Prologue's, and the Shake-Up's on a peer with a free slot.
-- The title is immutable after claim: UpdateMarginaliaText only touches text, so
-- an ordinary edit can never relabel a note into a title. The one other way a title
-- lands is SetMarginaliaTitle, below.
INSERT INTO marginalia (asset_id, position, text, title)
VALUES ($1, $2, $3, $4)
RETURNING *;

-- name: SetMarginaliaTitle :one
-- The Shake-Up's "Claim a new title" on a peer whose four slots are all taken: the
-- claimer picks one of its notes and it becomes the title's (owner, 2026-12-15). Sets
-- the words and the title together, and only on a note that is on this asset, intact
-- and bears no title yet. `marginalia.title` holds ONE title id, and overwriting it
-- would erase an older claim (ListClaimedTitleIDsByGame and the crown both read it).
-- No row means the note has changed since it was picked (torn, titled, or not this
-- asset's): the caller answers 409 and the transaction rolls back.
UPDATE marginalia
SET text = $3, title = $4
WHERE id = $1 AND asset_id = $2 AND is_torn = FALSE AND title IS NULL
RETURNING *;

-- name: ListMarginaliaByAsset :many
SELECT * FROM marginalia WHERE asset_id = $1 ORDER BY position;

-- name: ListMarginaliaByGame :many
-- Every marginalium in a game, for the enriched asset list. The sibling of
-- CountSecretsByGame, and there for the same reason: ListAssets used to call
-- ListMarginaliaByAsset once per asset, which is 20 extra round trips in a
-- five-player game and grows for as long as the game does.
--
-- Filters nothing — not torn marginalia, not destroyed assets' notes. This is
-- the display path, which renders both (tombstone cards, struck notes), so it
-- must match what per-asset ListMarginaliaByAsset returned. Ordered by asset
-- then position so the caller can group in one pass.
SELECT m.*
FROM marginalia m
JOIN assets a ON a.id = m.asset_id
WHERE a.game_id = $1
ORDER BY m.asset_id, m.position;

-- name: ListMarginaliaByAssets :many
-- Every marginalium on a set of assets, torn and intact alike, so a resolution
-- loop can prefetch once instead of calling ListIntactMarginalia (and then
-- CountMarginalia, via assetIsBlank) per asset.
--
-- It returns torn rows on purpose even though the callers want the intact ones:
-- blankness is "carries no marginalia rows at all" (see assetIsBlank), so a
-- filtered query could not tell a blank asset from an all-torn one, and those
-- two break differently. Callers filter is_torn themselves and read blankness
-- off the presence of any row.
--
-- Ordered by asset then position so the caller groups in one pass and each
-- group arrives in the same order ListIntactMarginalia returned.
SELECT * FROM marginalia
WHERE asset_id = ANY(sqlc.arg(asset_ids)::BIGINT[])
ORDER BY asset_id, position;

-- name: ListMarginaliaTextByGame :many
-- All marginalia text in a game (across every asset, torn or not), for
-- deduping suggestion pools so players aren't offered an example already in
-- play. Joins through assets to scope by game.
SELECT m.text
FROM marginalia m
JOIN assets a ON a.id = m.asset_id
WHERE a.game_id = $1;

-- name: ListLiveTitlesByGame :many
-- Title-bearing marginalia that still confer a live claim, for computing the
-- current monarch / line of succession (ADR-007). Returns the title id plus the
-- controlling asset and its owner so the caller picks the highest-ranked claim
-- per game.SuccessionOrder. Filters BOTH torn marginalia AND destroyed assets:
-- a direct DestroyAsset can orphan an un-torn title, so the asset filter is what
-- keeps us from crowning a ghost. Ordered by asset_id for a deterministic pick
-- when (abnormally) two assets bear the same title.
SELECT m.title, a.id AS asset_id, a.owner_id
FROM marginalia m
JOIN assets a ON a.id = m.asset_id
WHERE a.game_id = $1
  AND m.title IS NOT NULL
  AND m.is_torn = FALSE
  AND a.is_destroyed = FALSE
ORDER BY a.id;

-- name: ListClaimedTitleIDsByGame :many
-- Every title id ever stamped on a marginalia in the game, torn or not,
-- destroyed asset or not — the full set of titles already claimed at ANY claim
-- site (Prologue choosing-phase, ≤3-player extra-peer, prior Shake-Up claims).
-- Used to enforce game-wide title uniqueness for Shake-Up "Claim a new title":
-- a title is "already claimed" even if its bearer was later deposed, so torn /
-- destroyed claims still count.
SELECT DISTINCT m.title
FROM marginalia m
JOIN assets a ON a.id = m.asset_id
WHERE a.game_id = $1
  AND m.title IS NOT NULL;

-- name: UpdateMarginaliaText :one
-- Returns the row as it stands after the write, so a caller broadcasts what the table now
-- holds. Broadcasting the row it read before the write could send `title: null` after a
-- Shake-Up claim titled the same marginalia in between, and the crown would vanish until a reload.
UPDATE marginalia SET text = $2 WHERE id = $1
RETURNING *;

-- name: TearMarginalia :execrows
-- Tearing is one-shot — a torn marginalia cannot be torn again. The
-- WHERE-clause guard makes the update idempotent at the SQL layer; callers
-- treat a 0-row return as "already torn / no such marginalia". The
-- handler also checks before calling for a friendlier error, but this
-- guards direct query callers (tests, dev tooling) and races between two
-- concurrent tearers.
UPDATE marginalia
SET is_torn = TRUE, torn_at = now(), torn_by_id = $2
WHERE id = $1 AND is_torn = FALSE;

-- name: ListIntactMarginalia :many
SELECT * FROM marginalia WHERE asset_id = $1 AND is_torn = FALSE ORDER BY position;

-- name: CountIntactMarginalia :one
SELECT count(*) FROM marginalia WHERE asset_id = $1 AND is_torn = FALSE;

-- name: CountMarginalia :one
SELECT count(*) FROM marginalia WHERE asset_id = $1;

-- ── Secrets ──────────────────────────────────────────────────────────

-- name: CreateSecret :one
-- written_row is read here, from the asset's game, not passed by the caller:
-- some callers have no game row to hand and some run inside a plan's
-- transaction, and one statement can't straddle a row advance. The lobby and the
-- Prologue (row 0) count as row 1 (migration 082).
INSERT INTO secrets (asset_id, author_id, text, written_row)
SELECT a.id, sqlc.arg(author_id)::BIGINT, sqlc.arg(text)::TEXT, GREATEST(g.current_row, 1)
FROM assets a
JOIN games g ON g.id = a.game_id
WHERE a.id = sqlc.arg(asset_id)::BIGINT
RETURNING *;

-- name: GetSecretByID :one
-- For a repeated write-secret (move_requests.go), which answers without the text.
SELECT * FROM secrets WHERE id = $1;

-- name: LockSecretOnAsset :one
-- The first half of a revision, inside its transaction. FOR UPDATE, because a
-- grant's foreign-key check holds FOR KEY SHARE on this row until it commits: a
-- revision waits for a grant in flight, and its UPDATE (a new statement, so a new
-- snapshot) then sees it. A grant that starts later waits for the revision.
SELECT * FROM secrets
WHERE id = sqlc.arg(id) AND asset_id = sqlc.arg(asset_id)
FOR UPDATE;

-- name: ReviseSecret :one
-- Every condition is in this WHERE, through revisable_secrets (migration 082).
-- No row means the writer may not revise it now.
UPDATE secrets
SET text = sqlc.arg(text)
WHERE secrets.id = sqlc.arg(id)
  AND secrets.author_id = sqlc.arg(author_id)
  AND secrets.id IN (SELECT r.id FROM revisable_secrets r)
RETURNING *;

-- name: SecretHasOtherReaders :one
-- Whether anyone but its writer can read this secret. Only words a refusal; the
-- rule itself is revisable_secrets.
SELECT EXISTS (
  SELECT 1 FROM secret_visibility v
  JOIN secrets s ON s.id = v.secret_id
  WHERE v.secret_id = sqlc.arg(secret_id) AND v.player_id <> s.author_id
);

-- name: ListSecretsByAsset :many
SELECT s.* FROM secrets s
WHERE s.asset_id = $1
ORDER BY s.created_at ASC;

-- name: ListVisibleSecrets :many
-- Secrets the player can see: authored by them, or with a visibility row.
-- revisable is true only on the player's own, while they may still revise it: the
-- client can't work it out, since it can't see who else has learned a secret.
SELECT s.*,
  (s.author_id = sqlc.arg(player_id) AND EXISTS (SELECT 1 FROM revisable_secrets r WHERE r.id = s.id))::BOOLEAN AS revisable
FROM secrets s
LEFT JOIN secret_visibility sv ON s.id = sv.secret_id AND sv.player_id = sqlc.arg(player_id)
WHERE s.asset_id = sqlc.arg(asset_id) AND (s.author_id = sqlc.arg(player_id) OR sv.player_id IS NOT NULL)
ORDER BY s.created_at ASC;

-- name: ListVisibleSecretsByGame :many
-- All secrets in this game that the given player can see, with revisable as in
-- ListVisibleSecrets.
SELECT s.*,
  (s.author_id = sqlc.arg(player_id) AND EXISTS (SELECT 1 FROM revisable_secrets r WHERE r.id = s.id))::BOOLEAN AS revisable
FROM secrets s
JOIN assets a ON s.asset_id = a.id
LEFT JOIN secret_visibility sv ON s.id = sv.secret_id AND sv.player_id = sqlc.arg(player_id)
WHERE a.game_id = sqlc.arg(game_id) AND (s.author_id = sqlc.arg(player_id) OR sv.player_id IS NOT NULL)
ORDER BY s.created_at ASC;

-- name: AddSecretVisibility :exec
-- Lets a player read one secret. A grant that lets them read it for the first
-- time is also news to them (the blue dot, migration 069): the CTE records one
-- asset_news row per visibility row it really inserted, never for a secret they
-- wrote (they could always read it), and only from the Main Event on.
WITH granted AS (
  INSERT INTO secret_visibility (secret_id, player_id)
  VALUES (sqlc.arg(secret_id)::BIGINT, sqlc.arg(player_id)::BIGINT)
  ON CONFLICT DO NOTHING
  RETURNING secret_id, player_id
)
INSERT INTO asset_news (game_id, asset_id, kind, secret_id, for_player_id)
SELECT a.game_id, s.asset_id, 'secret_learned', s.id, gr.player_id
FROM granted gr
JOIN secrets s ON s.id = gr.secret_id
JOIN assets a ON a.id = s.asset_id
JOIN games g ON g.id = a.game_id
WHERE s.author_id <> gr.player_id
  AND g.phase IN ('main_event', 'shake_up');

-- name: GrantSecretVisibilityForAsset :exec
-- Give a player visibility on ALL secrets of an asset (used when taking/breaking).
-- Each secret they can read for the first time is news to them, as in
-- AddSecretVisibility (whose CTE this repeats: a grant from any route lights the
-- dot, so no route can forget to).
WITH granted AS (
  INSERT INTO secret_visibility (secret_id, player_id)
  SELECT sec.id, sqlc.arg(player_id)::BIGINT FROM secrets sec WHERE sec.asset_id = sqlc.arg(asset_id)::BIGINT
  ON CONFLICT DO NOTHING
  RETURNING secret_id, player_id
)
INSERT INTO asset_news (game_id, asset_id, kind, secret_id, for_player_id)
SELECT a.game_id, s.asset_id, 'secret_learned', s.id, gr.player_id
FROM granted gr
JOIN secrets s ON s.id = gr.secret_id
JOIN assets a ON a.id = s.asset_id
JOIN games g ON g.id = a.game_id
WHERE s.author_id <> gr.player_id
  AND g.phase IN ('main_event', 'shake_up');

-- name: CountSecretsByAsset :one
-- Total secrets on an asset (existence). Public to all players — only the
-- content stays gated by secret_visibility. See SECRETS_RULES.md.
SELECT COUNT(*) FROM secrets WHERE asset_id = $1;

-- name: CountSecretsByGame :many
-- Total secret count per asset across a game, for the enriched asset list.
-- Assets with no secrets are simply absent (callers default them to 0).
SELECT s.asset_id, COUNT(*) AS secret_count
FROM secrets s
JOIN assets a ON s.asset_id = a.id
WHERE a.game_id = $1
GROUP BY s.asset_id;

-- name: RefreshAllAssets :exec
-- Un-leverage every asset in a game. Used at Shake-Up entry per rules.
UPDATE assets SET is_leveraged = FALSE WHERE game_id = $1;

-- name: LockAssetsByOwner :exec
-- Holds a player's assets still while a transaction validates and then spends them
-- (a joiner's payments in Make War), so what was checked is what is changed.
SELECT id FROM assets WHERE owner_id = $1 ORDER BY id FOR UPDATE;

-- name: LockAssetsByIDs :many
-- Holds the listed assets until the transaction ends and returns them as they stand under
-- the lock, so a move checks and changes the same rows. Always in id order, the order
-- LockAssetsByOwner takes them in, so two moves locking several assets cannot deadlock.
-- The order everywhere is: the plan row, then assets (by id), then marginalia. FOR NO KEY
-- UPDATE, not FOR UPDATE: a foreign-key insert referencing the asset (a note, a secret,
-- its news) is not held up.
SELECT * FROM assets WHERE id = ANY(sqlc.arg(asset_ids)::BIGINT[]) ORDER BY id FOR NO KEY UPDATE;

-- name: LockAssetOfMarginalia :one
-- LockAssetsByIDs for the one asset a note is written on, found in the same query: a move
-- that is given a note's id takes its asset's lock first, then reads the note under it.
SELECT * FROM assets
WHERE id = (SELECT asset_id FROM marginalia WHERE marginalia.id = sqlc.arg(marginalia_id))
FOR NO KEY UPDATE;
