package handler

// mentions.go — chat pings (owner, 2026-12-05, DECISIONS "Chat and the action
// log" → "Pings") and named assets (owner, 2026-12-27, DECISIONS "Naming an
// asset in chat"). Each is written into a message body as a token the composer
// builds:
//
//	<@p:ID>    a ping of a player (players.id)
//	<@a:ID>    a ping of a peer (assets.id)
//	#<@a:ID>   an asset only named: it pings nobody, ever
//
// The client renders each token as the current name, and the body is never
// otherwise parsed. The server reads the tokens to decide who to remind and
// refuses ids that don't belong to the game. A `#` before a player token is
// just a `#`.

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

// mentionTokenRE matches one token, with the `#` that may be part of it.
// Anything else shaped like "<@…>" (a letter where the id should be, say) is
// just text.
var mentionTokenRE = regexp.MustCompile(`(#?)<@([pa]):(\d+)>`)

// errUnknownMention is the 400 for a token naming nothing in this game.
const errUnknownMention = "Something you named with @ or # isn't at this table."

// errTooManyMentions is the 400 for a message over maxMentionTokens.
const errTooManyMentions = "That message has too many names with @ and #."

// maxMentionTokens bounds the distinct tokens one message may carry. Each costs
// a lookup, and 5,000 characters could hold close to a thousand.
const maxMentionTokens = 30

type mentionToken struct {
	kind byte // 'p' or 'a'
	id   int64
	// pings is false for an asset only ever named with `#`.
	pings bool
}

// parseMentionTokens returns the distinct players and assets body's tokens name,
// in order of first appearance. One named with `#` and also pinged with `@` is
// one token that pings. ok is false when a token's id overflows int64 (it cannot name
// anything, so it is refused as errUnknownMention).
func parseMentionTokens(body string) (tokens []mentionToken, ok bool) {
	for _, m := range mentionTokenRE.FindAllStringSubmatch(body, -1) {
		id, err := strconv.ParseInt(m[3], 10, 64)
		if err != nil {
			return nil, false
		}
		t := mentionToken{kind: m[2][0], id: id}
		t.pings = t.kind == 'p' || m[1] == ""
		i := slices.IndexFunc(tokens, func(o mentionToken) bool { return o.kind == t.kind && o.id == t.id })
		if i < 0 {
			tokens = append(tokens, t)
		} else if t.pings {
			tokens[i].pings = true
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
//   - An asset named with `#` pings nobody, a peer in the scene included, but
//     must still be an asset of this game.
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
			if !t.pings || asset.IsDestroyed {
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
