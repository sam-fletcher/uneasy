package handler

// mentions.go — chat pings (owner, 2026-12-05, DECISIONS "Chat and the action
// log" → "Pings"). A ping is written into a message body as a token the
// composer builds:
//
//	<@p:ID>   a player (players.id)
//	<@a:ID>   a peer (assets.id)
//
// The client renders each token as the current name, and the body is never
// otherwise parsed. The server reads the tokens to decide who to remind and
// refuses ids that don't belong to the game.

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"slices"
	"strconv"

	"github.com/jackc/pgx/v5"

	dbgen "uneasy/db/gen"
)

// mentionTokenRE matches one token. Anything else shaped like "<@…>" (a letter
// where the id should be, say) is just text.
var mentionTokenRE = regexp.MustCompile(`<@([pa]):(\d+)>`)

// errUnknownMention is the 400 for a token naming nothing in this game.
const errUnknownMention = "Something you named with @ isn't at this table."

// errTooManyMentions is the 400 for a message over maxMentionTokens.
const errTooManyMentions = "That message names too many people with @."

// maxMentionTokens bounds the distinct tokens one message may carry. Each costs
// a lookup, and 5,000 characters could hold close to a thousand.
const maxMentionTokens = 30

type mentionToken struct {
	kind byte // 'p' or 'a'
	id   int64
}

// parseMentionTokens returns the distinct tokens in body, in order of first
// appearance. ok is false when a token's id overflows int64 (it cannot name
// anything, so it is refused as errUnknownMention).
func parseMentionTokens(body string) (tokens []mentionToken, ok bool) {
	for _, m := range mentionTokenRE.FindAllStringSubmatch(body, -1) {
		id, err := strconv.ParseInt(m[2], 10, 64)
		if err != nil {
			return nil, false
		}
		t := mentionToken{kind: m[1][0], id: id}
		if !slices.Contains(tokens, t) {
			tokens = append(tokens, t)
		}
	}
	return tokens, true
}

// resolveMentions turns the tokens in body into the players it pings, each once.
//
//   - A player token pings that player. A player outside this game is refused.
//   - A peer token pings whoever can speak for that peer right now
//     (sceneSpeakerOf: the same answer validateSpeakingAs gives). An asset
//     outside this game is refused. A peer with nobody to speak for it
//     (unclaimed, destroyed, or not in the active scene) is kept as text and
//     pings nobody.
//   - The author is never pinged by their own message.
//
// The persona-scoped lists ("as a peer you can ping the scene's peers") are the
// composer's affordance, not a rule enforced here. status is non-zero with msg
// when the body must be refused.
func resolveMentions(
	ctx context.Context,
	q *dbgen.Queries,
	gameID, authorID int64,
	scene *dbgen.Scene,
	body string,
) (recipients []int64, status int, msg string, err error) {
	tokens, ok := parseMentionTokens(body)
	if !ok {
		return nil, http.StatusBadRequest, errUnknownMention, nil
	}
	if len(tokens) > maxMentionTokens {
		return nil, http.StatusBadRequest, errTooManyMentions, nil
	}
	recipients = []int64{}
	add := func(id int64) {
		if id != 0 && id != authorID && !slices.Contains(recipients, id) {
			recipients = append(recipients, id)
		}
	}
	for _, t := range tokens {
		switch t.kind {
		case 'p':
			pl, perr := q.GetPlayerByID(ctx, t.id)
			switch {
			case errors.Is(perr, pgx.ErrNoRows):
				return nil, http.StatusBadRequest, errUnknownMention, nil
			case perr != nil:
				return nil, 0, "", perr
			case pl.GameID != gameID:
				return nil, http.StatusBadRequest, errUnknownMention, nil
			}
			add(pl.ID)
		case 'a':
			asset, aerr := q.GetAssetByID(ctx, t.id)
			switch {
			case errors.Is(aerr, pgx.ErrNoRows):
				return nil, http.StatusBadRequest, errUnknownMention, nil
			case aerr != nil:
				return nil, 0, "", aerr
			case asset.GameID != gameID:
				return nil, http.StatusBadRequest, errUnknownMention, nil
			}
			if asset.IsDestroyed {
				continue
			}
			if sp := sceneSpeakerOf(ctx, q, scene, asset); sp.present {
				add(sp.playerID)
			}
		}
	}
	return recipients, 0, "", nil
}

// parseVoice applies the Says/Does rule shared by create and edit. A voice that
// is given must be "says" or "does" and only on a post written as a peer. A peer
// post may omit it: it is then stored NULL and read as a plain in-character post,
// like every post from before the voice existed (the server deploys before the
// client that sends it; requiring it comes later, once that client is live).
// On an edit, omitting it keeps the stored value (EditPlayerMessage).
func parseVoice(voice string, asPeer bool) (*string, string) {
	switch {
	case voice == "":
		return nil, ""
	case !asPeer:
		return nil, "Only a message spoken as a character has a voice."
	case voice != "says" && voice != "does":
		return nil, `A voice is "says" or "does".`
	}
	return &voice, ""
}
