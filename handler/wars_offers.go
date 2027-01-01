package handler

// handler/wars_offers.go — reading a war's peace offers as stored, for the moves and the
// war views (RULINGS, Make War, "Peace is one price per player"). Shared, as the views are:
// checking and carrying out a price is plan_make_war_terms.go.

import (
	"encoding/json"
	"fmt"

	dbgen "uneasy/db/gen"
	gamepkg "uneasy/game"
)

// mwOffer is one offer: the written terms and what each player pays.
type mwOffer struct {
	Terms  string               `json:"terms"`
	Prices []gamepkg.PeacePrice `json:"prices"`
}

// mwDecodePrices reads stored prices. NULL, as in an offer made before offers had
// prices, is nothing from anyone.
func mwDecodePrices(stored []byte) ([]gamepkg.PeacePrice, error) {
	prices := []gamepkg.PeacePrice{}
	if len(stored) == 0 {
		return prices, nil
	}
	if err := json.Unmarshal(stored, &prices); err != nil {
		return nil, fmt.Errorf("stored peace prices: %w", err)
	}
	return prices, nil
}

// mwFirstOffer is the offer the proposer made first.
func mwFirstOffer(prop dbgen.WarPeaceProposal) (mwOffer, error) {
	prices, err := mwDecodePrices(prop.Prices)
	return mwOffer{Terms: prop.Terms, Prices: prices}, err
}

// mwFinalOffer is the final offer, nil until one is sent.
func mwFinalOffer(prop dbgen.WarPeaceProposal) (*mwOffer, error) {
	if prop.FinalTerms == nil {
		return nil, nil
	}
	prices, err := mwDecodePrices(prop.FinalPrices)
	if err != nil {
		return nil, err
	}
	return &mwOffer{Terms: *prop.FinalTerms, Prices: prices}, nil
}

// mwStandingOffer is the offer on the table: the final one once sent, else the first.
func mwStandingOffer(prop dbgen.WarPeaceProposal) (mwOffer, error) {
	final, err := mwFinalOffer(prop)
	if err != nil || final != nil {
		if final == nil {
			return mwOffer{}, err
		}
		return *final, nil
	}
	return mwFirstOffer(prop)
}

// mwOfferNumber is the number an answer names for the offer on the table.
func mwOfferNumber(prop dbgen.WarPeaceProposal) int {
	if prop.Step == gamepkg.PeaceStepFinal {
		return 2
	}
	return 1
}

// mwAnswerPrices is the prices a player's answer to the first offer stands for: their own
// suggestion, or else the offer they accepted.
func mwAnswerPrices(prop dbgen.WarPeaceProposal, ans dbgen.WarPeaceAnswer) ([]gamepkg.PeacePrice, error) {
	if ans.Kind == gamepkg.PeaceAnswerChanges {
		return mwDecodePrices(ans.Prices)
	}
	return mwDecodePrices(prop.Prices)
}
