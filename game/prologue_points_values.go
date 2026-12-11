package game

// prologue_points_values.go — every number the Prologue's points use, in one file:
// prologue_points_values.json, next to this one. Tuning the points economy is an edit of that file
// and nothing else, followed by `make points-values` (it rewrites the client's copy,
// frontend/src/lib/prologue/pointsValues.ts, and the Go suite fails until it has run).
//
// What each value means (the rule is RULINGS, "Points replace the ANY bidding"; the numbers are the
// file's, and nothing else in the code or its comments restates them):
//
//	cardFace             what a card asset scores on its suit's track, by face
//	peerFace             what a peer (a heart) scores, by face, on the track its holder picked
//	ownAsset             what a tile's own asset scores on its type's track
//	noAssetSlot          what a slot that brought no asset scores on every track, by kind:
//	                       "moved" for a card made or taken this round, "held" for one the claimer already held
//	takenFrom            what a player scores on every track each time an asset is taken from them
//	latenessTotal        what the last claim of round 3 pays on every track, spread over the claims before it
//	twoPlayerRound3Take  what an asset taken in round 3 scores for its taker at two players (instead of its face)
//	boardBase            the number every track starts from on screen; display only, so nobody reads a minus sign
//
// The database stores a slot's kind, never its score (migration 079), so changing noAssetSlot needs no
// migration and re-scores games in progress.

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"fmt"
	"reflect"
	"strings"
)

//go:embed prologue_points_values.json
var pointsValuesJSON []byte

// A slot with no asset is recorded by kind (prologue_slot_anys.kind); the values file says what each scores.
const (
	// SlotKindMoved: its card was made or taken this round.
	SlotKindMoved = "moved"
	// SlotKindHeld: the claimer already held its card.
	SlotKindHeld = "held"
)

// PointsValues is the values file, read.
type PointsValues struct {
	CardFace            map[string]int `json:"cardFace"`
	PeerFace            map[string]int `json:"peerFace"`
	OwnAsset            int            `json:"ownAsset"`
	NoAssetSlot         map[string]int `json:"noAssetSlot"`
	TakenFrom           int            `json:"takenFrom"`
	LatenessTotal       int            `json:"latenessTotal"`
	TwoPlayerRound3Take int            `json:"twoPlayerRound3Take"`
	BoardBase           int            `json:"boardBase"`
}

// Values is what the game scores by: the embedded file.
var Values = mustParsePointsValues(pointsValuesJSON)

// ParsePointsValues reads a values file, refusing a key it does not know and a table that lacks a face
// or a slot kind, so a typo fails at start-up rather than scoring a card as nothing.
func ParsePointsValues(raw []byte) (PointsValues, error) {
	var v PointsValues
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&v); err != nil {
		return PointsValues{}, fmt.Errorf("prologue points values: %w", err)
	}
	// A missing number would read as 0 and score nothing, so every key must be there. Reading the keys
	// from the file itself keeps this in step with the struct: it names none of them again.
	var present map[string]json.RawMessage
	if err := json.Unmarshal(raw, &present); err != nil {
		return PointsValues{}, fmt.Errorf("prologue points values: %w", err)
	}
	t := reflect.TypeFor[PointsValues]()
	for field := range t.Fields() {
		key, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if _, ok := present[key]; !ok {
			return PointsValues{}, fmt.Errorf("prologue points values: no %q", key)
		}
	}
	for _, f := range []string{"A", "K", "Q", "J"} {
		if _, ok := v.CardFace[f]; !ok {
			return PointsValues{}, fmt.Errorf("prologue points values: cardFace has no %q", f)
		}
		if _, ok := v.PeerFace[f]; !ok {
			return PointsValues{}, fmt.Errorf("prologue points values: peerFace has no %q", f)
		}
	}
	for _, k := range []string{SlotKindMoved, SlotKindHeld} {
		if _, ok := v.NoAssetSlot[k]; !ok {
			return PointsValues{}, fmt.Errorf("prologue points values: noAssetSlot has no %q", k)
		}
	}
	return v, nil
}

func mustParsePointsValues(raw []byte) PointsValues {
	v, err := ParsePointsValues(raw)
	if err != nil {
		panic(err)
	}
	return v
}

// Face is a card's face value: its asset's or, for a heart, its peer's. It reports false for a face the
// deck does not have.
func (v PointsValues) Face(suit rune, value string) (int, bool) {
	table := v.CardFace
	if suit == SuitHearts {
		table = v.PeerFace
	}
	p, ok := table[value]
	return p, ok
}

// NoAssetPoints is what a slot of this kind scores on every track; a kind the file does not know
// (a row from before the kind was kept has none) scores nothing.
func (v PointsValues) NoAssetPoints(kind string) int {
	return v.NoAssetSlot[kind]
}

// Lateness is what a claim made after `before` others in round 3 pays on every track:
// latenessTotal × before ÷ (players − 1), rounded down.
func (v PointsValues) Lateness(before, players int) int {
	if players < 2 {
		return 0
	}
	return v.LatenessTotal * before / (players - 1)
}
