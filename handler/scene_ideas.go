package handler

// scene_ideas.go — the ideas the scene-setup form offers under SCENE IDEA.
//
// An idea only inspires: it is never stored on the scene and never fills a box
// (DECISIONS, "Setting a scene: prompts and suggestions"). The server builds the
// whole list for the current row in one response, like asset-suggestions, because
// the server owns the hidden-information filtering: every idea is drawn from
// PUBLIC table data only — live assets and their remaining marginalia, laws,
// rumors, green Tones, and the name and preparer of a plan not yet resolved.
// Never a secret, a destroyed asset, a torn note, a Tone that isn't `include`,
// or a resolved plan. The client shuffles and walks the list (lib/sceneIdeas.ts);
// it never filters, so it never has to be trusted to.
//
// The list is also mirrored to watchers through the scene-setup draft, so
// nothing here may be secret-capable text.

import (
	"fmt"
	"net/http"
	"strings"
	"unicode"

	"uneasy/db"
	dbgen "uneasy/db/gen"
	"uneasy/game"
	"uneasy/model"
)

// Scene-idea modes: which list the form is showing.
const (
	sceneIdeasRow1   = "row1"   // Row 1's two fixed ideas, no reroll
	sceneIdeasFollow = "follow" // the follow prompt of the latest plan resolved on the row
	sceneIdeasOpen   = "open"   // every idea the table yields; the client rerolls through them
)

// Idea kinds beyond the four asset types.
const (
	ideaKindLaw   = "law"
	ideaKindRumor = "rumor"
	ideaKindTone  = "tone"
	ideaKindPlan  = "plan"
)

// row1SceneIdeas are Row 1's two fixed ideas (owner, 2026-12-06): the record is
// empty on Row 1, so no idea can name anything on the table, and plans stay out of
// it because the book keeps the scene and the plan apart (p.6).
var row1SceneIdeas = []string{
	"Set a scene that shows what your character wants most, and why it's out of reach.",
	"Set a scene of your character confronting someone who took something from them.",
}

// SceneIdea is one idea. `Kind` is the asset's type (peer, holding, artifact,
// resource) or law, rumor, tone, plan — or row1 / follow in those modes. `Key` is
// unique within the response. An asset idea also carries AssetID (so the client
// can give every asset a turn before any gives a second) and AssetName (so the
// client can italicise that span of Text: asset names are italic by house rule,
// and the server never sends markup).
type SceneIdea struct {
	Kind      string `json:"kind"`
	Key       string `json:"key"`
	Text      string `json:"text"`
	AssetID   int64  `json:"asset_id,omitempty"`
	AssetName string `json:"asset_name,omitempty"`
	// PlayerID is a plan idea's preparer when it is not the focus player, so the client
	// draws their name in their colour (the house rule for a player's name in a sentence).
	PlayerID int64 `json:"player_id,omitempty"`
}

// SceneIdeas is the response of GET /api/tables/{id}/scene-ideas.
type SceneIdeas struct {
	Mode  string      `json:"mode"`
	Ideas []SceneIdea `json:"ideas"`
}

// sceneIdeaSource is the table data the open ideas are drawn from, as read from
// the database. buildOpenSceneIdeas does the filtering, so it is what the tests
// pin: a source holding a secret-bearing, destroyed, torn, unmarked or resolved
// row must yield none of them.
type sceneIdeaSource struct {
	Assets  []dbgen.Asset
	Notes   []dbgen.Marginalium
	Laws    []dbgen.Law
	Rumors  []dbgen.Rumor
	Tones   []dbgen.ToneTopic
	Plans   []dbgen.Plan
	Players []dbgen.Player
	FocusID int64 // the focus player: "your {plan}" reads for their own
}

// tidyIdeaPiece is what a template sees of a note, law, rumor or Tone topic: the
// words with the whitespace and full stops at either end taken off, so a note
// "Loyal, for now." reads “Loyal, for now”. with no doubled stop. Owner ruling
// (2026-12-07): text set into an idea is tidied in the sentence, never in
// storage, so nothing stored changes. A Tone is also lowercased where it is used
// (every Tone, player-added ones included). A piece that is only stops and
// spaces comes back empty, and its caller skips the idea rather than quote nothing.
func tidyIdeaPiece(s string) string {
	return strings.TrimFunc(s, func(r rune) bool { return r == '.' || unicode.IsSpace(r) })
}

// buildOpenSceneIdeas turns the table's public data into the open row's ideas.
// Order is the data's; the client shuffles.
func buildOpenSceneIdeas(src sceneIdeaSource) []SceneIdea {
	ideas := []SceneIdea{}

	// Assets: only live ones, one idea per remaining (not torn) note. An asset
	// with no remaining notes yields nothing.
	live := make(map[int64]dbgen.Asset, len(src.Assets))
	for _, a := range src.Assets {
		if !a.IsDestroyed {
			live[a.ID] = a
		}
	}
	for _, n := range src.Notes {
		a, ok := live[n.AssetID]
		text := tidyIdeaPiece(n.Text)
		if !ok || n.IsTorn || text == "" {
			continue
		}
		ideas = append(ideas, SceneIdea{
			Kind:      string(a.AssetType),
			Key:       fmt.Sprintf("asset:%d:%d", a.ID, n.ID),
			Text:      fmt.Sprintf("Set a scene that shows why %s is said to be “%s”.", a.Name, text),
			AssetID:   a.ID,
			AssetName: a.Name,
		})
	}

	for _, l := range src.Laws {
		text := tidyIdeaPiece(l.Text)
		if !l.IsActive || text == "" {
			continue
		}
		ideas = append(ideas, SceneIdea{
			Kind: ideaKindLaw,
			Key:  fmt.Sprintf("law:%d", l.ID),
			Text: fmt.Sprintf(
				"Set a scene of your character living under (or breaking) the law: “%s”", text),
		})
	}
	for _, r := range src.Rumors {
		text := tidyIdeaPiece(r.Text)
		if !r.IsActive || text == "" {
			continue
		}
		ideas = append(ideas, SceneIdea{
			Kind: ideaKindRumor,
			Key:  fmt.Sprintf("rumor:%d", r.ID),
			Text: fmt.Sprintf("Set a scene of your character reacting to the rumor: “%s”", text),
		})
	}
	for _, t := range src.Tones {
		// Green means include; "default", avoid-detail and never are not offered.
		topic := strings.ToLower(tidyIdeaPiece(t.Topic))
		if t.Status != model.ToneInclude || topic == "" {
			continue
		}
		ideas = append(ideas, SceneIdea{
			Kind: ideaKindTone,
			Key:  fmt.Sprintf("tone:%d", t.ID),
			Text: fmt.Sprintf("Set a scene that touches on %s.", topic),
		})
	}

	names := make(map[int64]string, len(src.Players))
	for _, p := range src.Players {
		names[p.ID] = p.DisplayName
	}
	for _, p := range src.Plans {
		// Not yet resolved, and on the record (a plan with no row isn't). Resolved
		// and cancelled plans are never offered.
		if p.RowNumber == nil || (p.Status != model.PlanPending && p.Status != model.PlanResolving) {
			continue
		}
		whose, preparer := "your", int64(0)
		if p.PreparerID != src.FocusID {
			whose, preparer = names[p.PreparerID]+"'s", p.PreparerID
		}
		ideas = append(ideas, SceneIdea{
			Kind:     ideaKindPlan,
			Key:      fmt.Sprintf("plan:%d", p.ID),
			PlayerID: preparer,
			Text: fmt.Sprintf("Set a scene where your character readies a long-laid scheme for %s %s.",
				whose, planLabel(p.PlanType)),
		})
	}
	return ideas
}

// GetSceneIdeas handles GET /api/tables/{id}/scene-ideas. Focus player only: it
// is their form, and "your {plan}" is worded for them. Watchers never call it;
// they see the idea the focus player is looking at in the scene-setup draft.
func GetSceneIdeas(s *db.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		gameRow, player, ok := requireFocusPlayer(w, r, s.Q)
		if !ok {
			return
		}
		if gameRow.Phase != model.PhaseMainEvent {
			respondErr(w, http.StatusConflict, "game is not in the main event phase")
			return
		}
		ctx := r.Context()

		// A plan resolved on this row: its follow prompt is the one idea, from the
		// server so a client can't offer a stale one (RULINGS, "The follow prompt
		// is an idea").
		if recent, err := s.Q.GetMostRecentResolvedPlanOnRow(ctx, dbgen.GetMostRecentResolvedPlanOnRowParams{
			GameID:    gameRow.ID,
			RowNumber: new(gameRow.CurrentRow),
		}); err == nil {
			ideas := []SceneIdea{}
			if p := game.FollowOnPrompt(recent.PlanType); p != "" {
				ideas = append(ideas, SceneIdea{Kind: "follow", Key: fmt.Sprintf("follow:%d", recent.ID), Text: p})
			}
			respond(w, http.StatusOK, SceneIdeas{Mode: sceneIdeasFollow, Ideas: ideas})
			return
		}

		if gameRow.CurrentRow == 1 {
			ideas := make([]SceneIdea, len(row1SceneIdeas))
			for i, t := range row1SceneIdeas {
				ideas[i] = SceneIdea{Kind: "row1", Key: fmt.Sprintf("row1:%d", i), Text: t}
			}
			respond(w, http.StatusOK, SceneIdeas{Mode: sceneIdeasRow1, Ideas: ideas})
			return
		}

		src := sceneIdeaSource{FocusID: player.ID}
		var err error
		if src.Assets, err = s.Q.ListAssetsByGame(ctx, gameRow.ID); err != nil {
			respondInternalErr(w, r, "could not load assets", err)
			return
		}
		assetIDs := make([]int64, len(src.Assets))
		for i, a := range src.Assets {
			assetIDs[i] = a.ID
		}
		if src.Notes, err = s.Q.ListMarginaliaByAssets(ctx, assetIDs); err != nil {
			respondInternalErr(w, r, "could not load notes", err)
			return
		}
		if src.Laws, err = s.Q.ListLaws(ctx, gameRow.ID); err != nil {
			respondInternalErr(w, r, "could not load laws", err)
			return
		}
		if src.Rumors, err = s.Q.ListRumors(ctx, gameRow.ID); err != nil {
			respondInternalErr(w, r, "could not load rumors", err)
			return
		}
		if src.Tones, err = s.Q.ListToneTopics(ctx, gameRow.ID); err != nil {
			respondInternalErr(w, r, "could not load tones", err)
			return
		}
		if src.Plans, err = s.Q.ListPlansByGame(ctx, gameRow.ID); err != nil {
			respondInternalErr(w, r, "could not load plans", err)
			return
		}
		if src.Players, err = s.Q.GetPlayersByGame(ctx, gameRow.ID); err != nil {
			respondInternalErr(w, r, "could not load players", err)
			return
		}
		respond(w, http.StatusOK, SceneIdeas{Mode: sceneIdeasOpen, Ideas: buildOpenSceneIdeas(src)})
	}
}
