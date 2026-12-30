package handler

// chat_post.go — a chat post as its poster's page is sent it.

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgtype"

	dbgen "uneasy/db/gen"
)

// chatPost is a post with the request id it was sent under (its Idempotency-Key,
// move_requests.go). The page draws a message from the tap and keeps sending it until it sees
// a post with that id, in the answer, the live message or a list (frontend lib/chat/chatOutbox;
// DECISIONS "Your own chat message, from the tap"). Matching on the words would not do: the
// same words sent twice are two messages.
//
// The id may be known to anyone: a claim is only ever read under the caller's own player id,
// so another player sending it claims a key of their own. The live message carries it to the
// whole table, which saves building that message once per player; a list carries it on the
// reader's own posts only.
type chatPost struct {
	dbgen.ScenePost

	RequestID *pgtype.UUID `json:"request_id,omitempty"`
}

// ownRequestIDs is the request id of each post in lists that playerID wrote with one, by post
// id. A list holding nothing of theirs asks the database nothing.
func ownRequestIDs(
	ctx context.Context, q *dbgen.Queries, playerID int64, lists ...[]dbgen.ScenePost,
) (map[int64]pgtype.UUID, error) {
	var own []int64
	for _, posts := range lists {
		for _, p := range posts {
			if p.AuthorID != nil && *p.AuthorID == playerID {
				own = append(own, p.ID)
			}
		}
	}
	if len(own) == 0 {
		return nil, nil
	}
	rows, err := q.ListPostRequestIDs(ctx, dbgen.ListPostRequestIDsParams{PlayerID: playerID, PostIds: own})
	if err != nil {
		return nil, fmt.Errorf("could not read the request ids: %w", err)
	}
	ids := make(map[int64]pgtype.UUID, len(rows))
	for _, row := range rows {
		if row.RowID != nil {
			ids[*row.RowID] = row.RequestID
		}
	}
	return ids, nil
}

// chatPosts is posts, each with its id where ids has one.
func chatPosts(posts []dbgen.ScenePost, ids map[int64]pgtype.UUID) []chatPost {
	out := make([]chatPost, len(posts))
	for i, p := range posts {
		out[i] = chatPost{ScenePost: p}
		if id, ok := ids[p.ID]; ok {
			out[i].RequestID = &id
		}
	}
	return out
}
