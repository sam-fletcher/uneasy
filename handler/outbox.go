package handler

import (
	"net/http"

	"uneasy/hub"
)

// JoinOutbox makes the request a member of the outbox of every table it speaks to (hub/outbox.go,
// ADR-010): what a move says is kept until the move's work is done, and goes out as one message.
//
// It gives the request a place on its context and takes it away when the handler ends, however it
// ends: an answer, an error, a panic (the defer runs as the stack unwinds). A request cut loose
// from its client (middleware.MovesOutliveTheConnection) still ends here, so a dropped connection
// leaves nothing waiting. Joining happens at the first message the request sends, not here: a
// route carries no table id, and a request that sends nothing delays nobody.
//
// ORDER. It must sit outside AnnouncePlanChanges: that announces a plan's news after the route has
// returned, and an outbox that closed before it would send the route's messages and then the
// announcer's alone. It sits inside the compress layer, which holds the answer until its handler
// ends: the outbox then closes before the answer is written to a slow client rather than after, so
// a slow phone cannot keep everyone's news waiting. Mount puts it there; TestMountedRoutesJoinTheOutbox
// and TestOutboxClosesOutsideThePlanAnnouncer hold it to that.
func JoinOutbox(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, req := hub.WithRequest(r.Context(), r.Method+" "+r.URL.Path)
		defer req.Leave()
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
