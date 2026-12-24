package handler

// handler/prologue_peer_track.go — the track a peer serves on, and who may see it.
//
// A heart a claim gains is a peer, and its gainer picks the track it serves on (RULINGS,
// "Points replace the ANY bidding" and the rulings after it). The pick is sealed until the end
// of the round it was made in (principle 5: a choice not yet in effect may stay sealed). The
// column is player_cards.peer_track, which sqlc's JSON tag would carry anywhere a raw row goes,
// so every path that sends player_cards rows to a client is gated here, and the tests read each
// as a second player (prologue_peer_track_integration_test.go):
//
//   - GET /prologue/cards: redactPeerTracks, per viewer;
//   - the prologue.choice_claimed broadcast: withoutPeerTracks, for everyone (the claimer's own
//     pick comes back in the HTTP reply, which is built from the unstripped rows).
//
// Nothing else sends the column: the log names a gained peer and never its track until the
// round's end line (EmitPrologueRoundEnded), and the dev routes drive the real claim route.
// The boundary that opens the next round (EmitPrologueRoundStarted) carries the round number only.

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
	"uneasy/hub"
	"uneasy/model"
)

// withoutPeerTracks copies cards with every peer track removed.
func withoutPeerTracks(cards []dbgen.PlayerCard) []dbgen.PlayerCard {
	out := make([]dbgen.PlayerCard, len(cards))
	for i, c := range cards {
		c.PeerTrack = nil
		out[i] = c
	}
	return out
}

// redactPeerTracks copies cards for one viewer: their own cards keep the track, and another
// player's keeps it only once the round it was picked in has ended. openRound is the open
// Prologue round, 0 once every player has claimed in all of them. A card's moved_round is the
// round its track was picked in (a claim that makes or takes it sets both), so a track is
// public when that round is before the open one. A card with no round is never public: its track
// stays hidden (no claim sets a track without a round, so this is the safe default, not a case
// the game produces).
func redactPeerTracks(cards []dbgen.PlayerCard, viewerID int64, openRound int) []dbgen.PlayerCard {
	out := make([]dbgen.PlayerCard, len(cards))
	for i, c := range cards {
		if c.PeerTrack != nil && c.PlayerID != viewerID {
			over := openRound == 0 || (c.MovedRound != nil && int(*c.MovedRound) < openRound)
			if !over {
				c.PeerTrack = nil
			}
		}
		out[i] = c
	}
	return out
}

// planPeer checks, before any write, what a slot that gains a peer must carry (a heart that makes
// or takes) and records it on the slot: the track it serves on, and for a make its serving marginalia.
// A body with no peer_tracks field at all is a tab from before this rule: it cannot have asked, so it
// is told to reload, like a claim with no expected outcomes. One that has the field and leaves this
// heart out is a client bug: 400. Only a made peer gets a serving marginalia: a taken one keeps its
// maker's and gets the take's own note alone, so no card asset can overflow its four (marginalia cap).
func planPeer(slot *prologueSlot, body *chooseRequestBody, key string) error {
	if slot.Card.Suit != gamepkg.SuitHearts || slot.Outcome == gamepkg.SlotAny {
		return nil
	}
	if body.PeerTracks == nil {
		return httpErr(http.StatusConflict, reloadToClaimMessage)
	}
	for _, p := range body.PeerTracks {
		if strings.ToUpper(p.Suit)+"|"+strings.ToUpper(p.Value) == key {
			slot.PeerTrack = strings.ToLower(strings.TrimSpace(p.Track))
		}
	}
	if !gamepkg.ValidPeerTrack(slot.PeerTrack) {
		return httpErr(
			http.StatusBadRequest,
			fmt.Sprintf("a track is required for the peer %s: power, knowledge or esteem", cardLabel(slot.Card)),
		)
	}
	if slot.Outcome == gamepkg.SlotMake {
		slot.PeerNote = buildCardTextLookup(body.PeerNotes)[key]
		if slot.PeerNote == "" {
			return httpErr(
				http.StatusBadRequest,
				fmt.Sprintf("a marginalia on how it serves is required for the new peer %s", cardLabel(slot.Card)),
			)
		}
	}
	return nil
}

// emitPrologueRoundEnd posts what follows the claim just made when it ended `round` (the open
// round in `turns` is not the same): the line revealing where the round's new peers serve, when
// there are any, then the boundary opening the next round, always. The last round's end has no
// next round, so no boundary (owner, 2026-12-24, "Points replace ANY: the screens"). It runs
// inside the claim's transaction, after the claim's own lines, and before the ranking entry that
// the last claim of round 3 goes on to do.
func emitPrologueRoundEnd(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64, turns *prologueTurns, round int,
) error {
	if turns.round == round {
		return nil
	}
	if err := revealPrologueRound(ctx, q, manager, gameID, turns, round); err != nil {
		return err
	}
	if !turns.done() {
		EmitPrologueRoundStarted(ctx, q, manager, gameID, turns.round)
	}
	return nil
}

// revealPrologueRound posts the round-end line for the peers gained in `round`, if there are any.
func revealPrologueRound(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64, turns *prologueTurns, round int,
) error {
	peers, err := q.ListPeersGainedInRound(ctx, dbgen.ListPeersGainedInRoundParams{
		GameID: gameID, MovedRound: new(int16(round)),
	})
	if err != nil {
		return fmt.Errorf("could not read the round's peers: %w", err)
	}
	ctx = withKnownPlayers(ctx, turns.players...)
	lines := make([]peerServes, 0, len(peers))
	for _, p := range peers {
		if p.PeerTrack == nil {
			continue
		}
		lines = append(lines, peerServes{
			PeerID: p.AssetID, Peer: p.AssetName, Holder: playerDisplayName(ctx, q, p.PlayerID), Track: *p.PeerTrack,
		})
	}
	EmitPrologueRoundEnded(ctx, q, manager, gameID, round, lines)
	return nil
}

// peerServes is one peer of the round-end line: its name, its holder's, and its track.
type peerServes struct {
	PeerID              int64
	Peer, Holder, Track string
}

// EmitPrologueRoundEnded writes the Important prologue.round_ended post: where each peer gained
// in the round serves, which stays sealed until now. No peers, no post. A claim's own line names a gained peer and
// never its track; this one is the reveal, and it wears the podium (chatFeed.ts).
func EmitPrologueRoundEnded(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64, round int, peers []peerServes,
) {
	if len(peers) == 0 {
		return
	}
	EmitSystemPost(ctx, q, manager, gameID, "prologue.round_ended",
		model.SeverityImportant, prologueRoundEndedBody(peers),
		nil, nil, nil, map[string]any{"round": round})
}

// prologueRoundEndedBody is the line's words: "**Lady Joan** serves carol in Power. **Brother
// Aldric** serves dave in Esteem." It doesn't say which round ended: the boundary after it opens
// the next one (owner, 2026-12-24, "Points replace ANY: the screens"). The wording of each
// sentence is the builder's (the owner ruled what it must carry: each peer, its holder and its
// track). A peer is an asset, so it takes the asset mark; the track is the tab's word for it
// (Power, Knowledge, Esteem).
func prologueRoundEndedBody(peers []peerServes) string {
	sentences := make([]string, 0, len(peers))
	for _, p := range peers {
		sentences = append(sentences, fmt.Sprintf(
			"%s serves %s in %s.", assetMark(p.PeerID, p.Peer), p.Holder, shakeUpCategoryTitle(p.Track),
		))
	}
	return strings.Join(sentences, " ")
}

// EmitPrologueRoundStarted writes the Boundary post that opens a round after the first
// ("Prologue begins" already opens round 1): "Round 2", "Round 3", which the feed draws as
// "Row 6 begins" is (owner, 2026-12-24, "Points replace ANY: the screens"). It is posted whether
// or not a peer was gained, and carries the round number only: nothing about any peer's track.
func EmitPrologueRoundStarted(
	ctx context.Context, q *dbgen.Queries, manager *hub.Manager, gameID int64, round int,
) {
	EmitSystemPost(ctx, q, manager, gameID, "prologue.round_started",
		model.SeverityBoundary, fmt.Sprintf("Round %d", round),
		nil, nil, nil, map[string]any{"round": round})
}
