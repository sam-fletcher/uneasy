package game

import "testing"

// prologue_sheets_cards_test.go — the card structure every prologue sheet
// keeps. Each sheet is one loop: its 12 cards are the nodes and its 12 tiles
// are the edges. Every card sits on exactly two tiles, and one suit is left
// out. Across all 36 tiles, no two tiles share both cards, so claiming one
// tile takes at most one asset any other tile made.
//
// Laws & Rumors departs from its printed cards on purpose (three tiles); the
// reasoning is in the private rulings file, section "Prologue".

// cardKey names a card for comparison, e.g. "HJ" for the jack of hearts.
func cardKey(c Card) string { return string(c.Suit) + c.Value }

// tileKey names a tile's two cards in a fixed order, so the same pair in
// either order gets the same key.
func tileKey(tile PrologueChoice) string {
	a, b := cardKey(tile.Cards[0]), cardKey(tile.Cards[1])
	if b < a {
		a, b = b, a
	}
	return a + "|" + b
}

func TestPrologueSheetsHaveTwelveTilesWithTwoDistinctCards(t *testing.T) {
	for _, sheet := range PrologueSheets {
		if got := len(sheet.Choices); got != 12 {
			t.Errorf("%s: %d tiles, want 12", sheet.DisplayName, got)
		}
		for _, tile := range sheet.Choices {
			if tile.Cards[0] == tile.Cards[1] {
				t.Errorf("%s: %s carries %s twice", sheet.DisplayName, tile.Name, cardKey(tile.Cards[0]))
			}
		}
	}
}

func TestPrologueSheetsUseTwelveCardsOnTwoTilesEachAndOmitOneNonHeartSuit(t *testing.T) {
	for _, sheet := range PrologueSheets {
		uses := map[string]int{}
		suits := map[rune]bool{}
		for _, tile := range sheet.Choices {
			for _, c := range tile.Cards {
				uses[cardKey(c)]++
				suits[c.Suit] = true
			}
		}
		if got := len(uses); got != 12 {
			t.Errorf("%s: %d distinct cards, want 12", sheet.DisplayName, got)
		}
		for card, n := range uses {
			if n != 2 {
				t.Errorf("%s: %s on %d tiles, want 2", sheet.DisplayName, card, n)
			}
		}
		if len(suits) != 3 || !suits[SuitHearts] {
			t.Errorf("%s: suits %v, want hearts plus two other suits", sheet.DisplayName, suits)
		}
	}
}

func TestPrologueSheetsFormOneLoopThroughAllTwelveCards(t *testing.T) {
	for _, sheet := range PrologueSheets {
		adj := map[string][]string{}
		for _, tile := range sheet.Choices {
			a, b := cardKey(tile.Cards[0]), cardKey(tile.Cards[1])
			adj[a] = append(adj[a], b)
			adj[b] = append(adj[b], a)
		}
		for card, neighbours := range adj {
			if len(neighbours) != 2 {
				t.Errorf("%s: %s is on %d tiles, want 2", sheet.DisplayName, card, len(neighbours))
			}
		}
		// Every card has two tiles, so the graph is a union of cycles. It is
		// one 12-cycle exactly when a walk from any card reaches all 12.
		start := cardKey(sheet.Choices[0].Cards[0])
		seen := map[string]bool{start: true}
		queue := []string{start}
		for len(queue) > 0 {
			card := queue[0]
			queue = queue[1:]
			for _, next := range adj[card] {
				if !seen[next] {
					seen[next] = true
					queue = append(queue, next)
				}
			}
		}
		if len(seen) != 12 {
			t.Errorf("%s: the tiles reach %d of 12 cards from %s, want one loop through all 12",
				sheet.DisplayName, len(seen), start)
		}
	}
}

func TestNoTwoPrologueTilesShareBothCards(t *testing.T) {
	owner := map[string]string{}
	for _, sheet := range PrologueSheets {
		for _, tile := range sheet.Choices {
			where := sheet.DisplayName + ": " + tile.Name
			key := tileKey(tile)
			if prev, ok := owner[key]; ok {
				t.Errorf("%s and %s carry the same two cards (%s)", prev, where, key)
			}
			owner[key] = where
		}
	}
}
