package game

import "encoding/json"

// prologue_sheets.go — Reference data for the structured prologue (Phase 4b).
//
// The 36 prologue boxes (12 titles + 12 origins + 12 laws-and-rumors) and
// their associated card pairs are static and game-rule-defined, so they
// live as Go constants rather than DB rows. SheetType ↔ ChoiceAssetType is
// 1:1, so we encode the asset type at the sheet level instead of duplicating
// it on every choice.
//
// Source for card pairs and title descriptions: PROLOGUE_CARDS.md.
// Hailing From and Laws & Rumors choices have no rulebook description; only
// titles do.

// Sheet type constants. Match the CHECK constraint on prologue_choices.sheet_type.
const (
	PrologueSheetTitles      = "titles"
	PrologueSheetHailingFrom = "hailing_from"
	PrologueSheetLawsRumors  = "laws_rumors"
)

// Track / suit constants used by the ranking algorithm.
const (
	PrologueTrackPower     = "power"
	PrologueTrackKnowledge = "knowledge"
	PrologueTrackEsteem    = "esteem"
)

const (
	SuitClubs    = 'C'
	SuitDiamonds = 'D'
	SuitSpades   = 'S'
	SuitHearts   = 'H'
)

// SuitForTrack returns the natural-fit suit for a given ranking track.
// Hearts are wild and must be assigned via player declarations; this
// helper returns only the non-wild correspondence.
func SuitForTrack(track string) rune {
	switch track {
	case PrologueTrackPower:
		return SuitClubs
	case PrologueTrackKnowledge:
		return SuitDiamonds
	case PrologueTrackEsteem:
		return SuitSpades
	}
	return 0
}

// PrologueRanking step constants for games.prologue_ranking_step.
const (
	PrologueStepDeclarePower         = "declare_power"
	PrologueStepPlaceSetAsidesPower  = "place_set_asides_power"
	PrologueStepDeclareKnowledge     = "declare_knowledge"
	PrologueStepPlaceSetAsidesKnow   = "place_set_asides_knowledge"
	PrologueStepDeclareEsteem        = "declare_esteem"
	PrologueStepPlaceSetAsidesEsteem = "place_set_asides_esteem"
	PrologueStepClosing              = "closing"
)

// Card represents a single playing card. Suit is one of 'C','D','S','H'.
// Value is "A","2"–"10","J","Q","K".
type Card struct {
	Suit  rune   `json:"suit"`
	Value string `json:"value"`
}

// MarshalJSON emits Suit as a single-character string (e.g. "H") rather than
// the rune's numeric code point, so JSON consumers see "H" not 72.
func (c Card) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Suit  string `json:"suit"`
		Value string `json:"value"`
	}{
		Suit:  string(c.Suit),
		Value: c.Value,
	})
}

// What a laws-and-rumors tile writes into the public record (PrologueChoice.Kind).
const (
	PrologueKindLaw   = "law"
	PrologueKindRumor = "rumor"
)

// PrologueChoice is one box on a prologue sheet. The two linked cards drive
// make-or-take of card-asset linkage; their order is presentation-only.
//
// ID is the tile's fixed identity, on all three sheets. It is never shown and
// never renamed: claims store it (prologue_choices.tile_id,
// prologue_extra_peers.tile_id, migration 074), so a tile's Name, Description
// and Cards may all change freely with no migration. Choose a new ID only for a
// genuinely new tile. IDs are unique within a sheet (TestPrologueTileIDs).
//
// On the titles sheet the ID is also the stable title id (ADR-007) stamped onto
// the claim marginalia, so those values live in succession.go and are on-disk
// contract too.
type PrologueChoice struct {
	Name string `json:"name"`
	ID   string `json:"id,omitempty"`
	// Kind is PrologueKindLaw or PrologueKindRumor on the laws-and-rumors sheet
	// and empty elsewhere. It says what the tile writes into the public record;
	// the ID carries no such meaning, so nothing may read it off the ID or name.
	Kind        string  `json:"kind,omitempty"`
	Description string  `json:"description"`
	Cards       [2]Card `json:"cards"`
}

// PrologueSheet groups 12 choices that share an asset type (titles →
// artifact, hailing_from → holding, laws_rumors → resource).
type PrologueSheet struct {
	Type            string           `json:"type"`
	DisplayName     string           `json:"display_name"`
	ChoiceAssetType string           `json:"choice_asset_type"`
	Choices         []PrologueChoice `json:"choices"`
}

// Asset-type constants used at the sheet level. Mirror model.AssetType
// values without a model import (game/ does not depend on model/ for these
// strings; sheets are pure rule data).
const (
	prologueAssetArtifact = "artifact"
	prologueAssetHolding  = "holding"
	prologueAssetResource = "resource"
)

// TILE IDs (all three sheets below): every tile's ID is stored in claims and is
// never renamed. A tile's Name, Description and Cards may change freely — that
// is a one-line edit here and needs no migration. (Hailing From and Laws &
// Rumors IDs were taken from the names of December 2026; an ID may drift from
// its name afterwards, e.g. "underground" was once "Deep Inland".)
//
// titlesSheet — 12 boxes, each creates an artifact representing a title.
// Card pairs and descriptions transcribed from PROLOGUE_CARDS.md.
var titlesSheet = []PrologueChoice{
	{
		Name: "The Monarch",
		ID:   TitleMonarch,
		Description: "You are the head of the kingdom. All members of the court are your subjects, " +
			"and all decisions are yours.",
		Cards: [2]Card{{SuitClubs, "K"}, {SuitDiamonds, "K"}},
	},
	{
		Name: "The Consort",
		ID:   TitleConsort,
		Description: "You are the legal spouse of the monarch or another member of the court, " +
			"but you hold greater ambition.",
		Cards: [2]Card{{SuitHearts, "K"}, {SuitDiamonds, "Q"}},
	},
	{
		Name: "The True Heir",
		ID:   TitleTrueHeir,
		Description: "By the law, you shall inherit the title of monarch whenever the time comes. " +
			"You will surely rule one day.",
		Cards: [2]Card{{SuitHearts, "K"}, {SuitClubs, "A"}},
	},
	{
		Name: "The Favored Heir",
		ID:   TitleFavoredHeir,
		Description: "You might not legally be first in line, but you are favored to inherit the throne " +
			"by the current monarch.",
		Cards: [2]Card{{SuitHearts, "J"}, {SuitDiamonds, "A"}},
	},
	{
		Name: "The Claimant",
		ID:   TitleClaimant,
		Description: "You have a legitimate claim to the title of monarch, but for some reason " +
			"you're on the outside looking in.",
		Cards: [2]Card{{SuitDiamonds, "K"}, {SuitClubs, "A"}},
	},
	{
		Name: "The Paramour",
		ID:   TitleParamour,
		Description: "You are having an affair with the monarch or another member of the court. " +
			"Perhaps it's love, perhaps it's not.",
		Cards: [2]Card{{SuitDiamonds, "Q"}, {SuitClubs, "Q"}},
	},
	{
		Name: "The Absolver",
		ID:   TitleAbsolver,
		Description: "You are the head of church. You speak for your religion and aim to ensure its practice " +
			"throughout the realm.",
		Cards: [2]Card{{SuitHearts, "A"}, {SuitDiamonds, "J"}},
	},
	{
		Name: "The Heretic",
		ID:   TitleHeretic,
		Description: "You don't abide the standard religion of the realm. You might practice another faith, " +
			"or reject religion completely.",
		Cards: [2]Card{{SuitHearts, "A"}, {SuitHearts, "Q"}},
	},
	{
		Name: "The Visiting Royal",
		ID:   TitleVisitingRoyal,
		Description: "You are the head of another kingdom. You might be visiting for peace talks, " +
			"or just as a show of good faith.",
		Cards: [2]Card{{SuitClubs, "J"}, {SuitHearts, "Q"}},
	},
	{
		Name: "The General",
		ID:   TitleGeneral,
		Description: "You are a master of arms and commander of armies. When things come to blows, " +
			"it's unwise to cross you.",
		Cards: [2]Card{{SuitClubs, "Q"}, {SuitClubs, "J"}},
	},
	{
		Name: "The Lawyer",
		ID:   TitleLawyer,
		Description: "You know the laws of the realm better than anybody. You will bend the law " +
			"to shape the realm.",
		Cards: [2]Card{{SuitClubs, "K"}, {SuitHearts, "J"}},
	},
	{
		Name: "The Spymaster",
		ID:   TitleSpymaster,
		Description: "You have an ear in every room, and eyes on every document. With knowledge, " +
			"all things are possible.",
		Cards: [2]Card{{SuitDiamonds, "A"}, {SuitDiamonds, "J"}},
	},
}

// hailingFromSheet — 12 boxes, each creates a holding in the chosen region.
// Card pairs transcribed from PROLOGUE_CARDS.md. This sheet has no rulebook
// descriptions.
//

var hailingFromSheet = []PrologueChoice{
	{Name: "In the Capital", ID: "capital", Cards: [2]Card{{SuitHearts, "K"}, {SuitDiamonds, "K"}}},
	{Name: "By the Seaside", ID: "seaside", Cards: [2]Card{{SuitHearts, "J"}, {SuitHearts, "A"}}},
	{Name: "Near the Enemy", ID: "near_enemy", Cards: [2]Card{{SuitDiamonds, "A"}, {SuitHearts, "Q"}}},
	{Name: "In the Woods", ID: "woods", Cards: [2]Card{{SuitDiamonds, "A"}, {SuitDiamonds, "Q"}}},
	{Name: "In the Mountains", ID: "mountains", Cards: [2]Card{{SuitSpades, "Q"}, {SuitDiamonds, "J"}}},
	{Name: "A Place Far Away", ID: "far_away", Cards: [2]Card{{SuitHearts, "K"}, {SuitHearts, "Q"}}},
	{Name: "In the Desert", ID: "desert", Cards: [2]Card{{SuitDiamonds, "Q"}, {SuitSpades, "K"}}},
	{Name: "Underground", ID: "underground", Cards: [2]Card{{SuitHearts, "J"}, {SuitSpades, "A"}}},
	{Name: "The Plains", ID: "plains", Cards: [2]Card{{SuitSpades, "Q"}, {SuitSpades, "J"}}},
	{Name: "The River Delta", ID: "river_delta", Cards: [2]Card{{SuitHearts, "A"}, {SuitSpades, "J"}}},
	{Name: "The Frozen Lands", ID: "frozen_lands", Cards: [2]Card{{SuitDiamonds, "K"}, {SuitSpades, "A"}}},
	{Name: "Upon the Cliffs", ID: "cliffs", Cards: [2]Card{{SuitDiamonds, "J"}, {SuitSpades, "K"}}},
}

// lawsRumorsSheet — 12 boxes (6 laws + 6 rumors), each creates a resource
// representing the benefit your character gains from the law/rumor. Card
// pairs transcribed from PROLOGUE_CARDS.md. No rulebook descriptions.
// True Rumor, Old Rumor and Fresh Rumor depart from the printed sheet on
// purpose, so no two tiles share both cards; see the private rulings, "Prologue".
//

var lawsRumorsSheet = []PrologueChoice{
	{
		Name:  "Selfish Law",
		ID:    "selfish_law",
		Kind:  PrologueKindLaw,
		Cards: [2]Card{{SuitHearts, "Q"}, {SuitSpades, "A"}},
	},
	{
		Name:  "Popular Law",
		ID:    "popular_law",
		Kind:  PrologueKindLaw,
		Cards: [2]Card{{SuitClubs, "Q"}, {SuitSpades, "Q"}},
	},
	{
		Name:  "Righteous Law",
		ID:    "righteous_law",
		Kind:  PrologueKindLaw,
		Cards: [2]Card{{SuitSpades, "K"}, {SuitSpades, "J"}},
	},
	{
		Name:  "Religious Law",
		ID:    "religious_law",
		Kind:  PrologueKindLaw,
		Cards: [2]Card{{SuitClubs, "K"}, {SuitHearts, "A"}},
	},
	{
		Name:  "Useless Law",
		ID:    "useless_law",
		Kind:  PrologueKindLaw,
		Cards: [2]Card{{SuitHearts, "K"}, {SuitHearts, "J"}},
	},
	{
		Name:  "Ancient Law",
		ID:    "ancient_law",
		Kind:  PrologueKindLaw,
		Cards: [2]Card{{SuitHearts, "J"}, {SuitClubs, "A"}},
	},
	{Name: "True Rumor", ID: "true_rumor", Kind: PrologueKindRumor, Cards: [2]Card{{SuitClubs, "A"}, {SuitClubs, "Q"}}},
	{
		Name:  "Flattering Rumor",
		ID:    "flattering_rumor",
		Kind:  PrologueKindRumor,
		Cards: [2]Card{{SuitHearts, "Q"}, {SuitSpades, "J"}},
	},
	{
		Name:  "Insulting Rumor",
		ID:    "insulting_rumor",
		Kind:  PrologueKindRumor,
		Cards: [2]Card{{SuitHearts, "A"}, {SuitHearts, "K"}},
	},
	{
		Name:  "False Rumor",
		ID:    "false_rumor",
		Kind:  PrologueKindRumor,
		Cards: [2]Card{{SuitSpades, "K"}, {SuitClubs, "K"}},
	},
	{Name: "Old Rumor", ID: "old_rumor", Kind: PrologueKindRumor, Cards: [2]Card{{SuitClubs, "J"}, {SuitSpades, "Q"}}},
	{
		Name:  "Fresh Rumor",
		ID:    "fresh_rumor",
		Kind:  PrologueKindRumor,
		Cards: [2]Card{{SuitSpades, "A"}, {SuitClubs, "J"}},
	},
}

// PrologueSheets is the canonical ordered list of all three sheets.
var PrologueSheets = []PrologueSheet{
	{Type: PrologueSheetTitles, DisplayName: "Titles", ChoiceAssetType: prologueAssetArtifact, Choices: titlesSheet},
	{
		Type:            PrologueSheetHailingFrom,
		DisplayName:     "Hailing From",
		ChoiceAssetType: prologueAssetHolding,
		Choices:         hailingFromSheet,
	},
	{
		Type:            PrologueSheetLawsRumors,
		DisplayName:     "Laws & Rumors",
		ChoiceAssetType: prologueAssetResource,
		Choices:         lawsRumorsSheet,
	},
}

// FindPrologueChoiceByID returns the choice with the given sheet and tile ID,
// or nil. This is how a claim is matched: by ID, never by name or cards.
func FindPrologueChoiceByID(sheetType, id string) *PrologueChoice {
	if id == "" {
		return nil
	}
	for _, s := range PrologueSheets {
		if s.Type != sheetType {
			continue
		}
		for i := range s.Choices {
			if s.Choices[i].ID == id {
				return &s.Choices[i]
			}
		}
	}
	return nil
}

// TitlesSheet returns the 12 title boxes (ADR-007: each carries a stable title
// id). Used by Shake-Up "Claim a new title" to offer the unclaimed titles.
func TitlesSheet() []PrologueChoice {
	return titlesSheet
}

// TitleChoiceByID returns the titles-sheet choice with the given stable title id
// (e.g. "monarch", "true_heir"), or nil if no title carries that id. The
// Shake-Up claim-title path uses this to validate the chosen id and to read the
// title's display name.
func TitleChoiceByID(id string) *PrologueChoice {
	if id == "" {
		return nil
	}
	for i := range titlesSheet {
		if titlesSheet[i].ID == id {
			return &titlesSheet[i]
		}
	}
	return nil
}

// AssetTypeForSheet returns the asset type a claim on the given sheet
// creates ("artifact"/"holding"/"resource"), or "" if unknown.
func AssetTypeForSheet(sheetType string) string {
	for _, s := range PrologueSheets {
		if s.Type == sheetType {
			return s.ChoiceAssetType
		}
	}
	return ""
}

// AssetTypeForSuit returns the asset type a card-claim of the given suit
// creates: ♣→holding, ♦→resource, ♠→artifact, ♥→peer.
func AssetTypeForSuit(suit rune) string {
	switch suit {
	case SuitClubs:
		return prologueAssetHolding
	case SuitDiamonds:
		return prologueAssetResource
	case SuitSpades:
		return prologueAssetArtifact
	case SuitHearts:
		return "peer"
	}
	return ""
}
