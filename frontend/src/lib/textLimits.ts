// Free-text length caps for `maxlength` attributes. Mirrors the tier
// constants in handler/helpers.go (maxUsernameLen, maxEmailLen,
// maxAssetNameLen, maxMarginaliaLen, maxRecordLineLen, maxNarrativeLen, maxLongTextLen), plus
// PASSWORD which mirrors handler/accounts.go's maxPasswordBytes (bcrypt's
// 72-byte hard limit — a byte count, not a rune count like the others, but
// close enough for a `maxlength` hint since honest passwords are ASCII-ish)
// so honest users get browser-side feedback instead of a 400.
//
// Every free-text field now imports from here.
export const TEXT_LIMITS = {
	// 20, not a generic "generous" cap: the player name is rendered in the
	// table header's pill strip, where every character is shared between up
	// to five players. 20 clears every real first name (the longest common
	// ones run 11-12) with room for a handle, and is the widest cap where
	// five max-length names still fit a laptop with no scrolling. Raising it
	// only trades header legibility for names nobody can read anyway.
	USERNAME: 20,
	EMAIL: 254,
	// 50, read off the expanded asset card. AssetCardSelectable's collapsed
	// rows ellipsize on one line (~31 chars on a phone) and that's intended —
	// they're a density surface and open on tap. The expanded card is where
	// the name is promised in full ("engaging with a card should reveal the
	// full name", AssetCardSelectable.svelte), so the cap is whatever its
	// 2-line clamp reliably holds.
	//
	// Measured in the real card (210px name box, 390px viewport) against
	// eight realistic long names: 45/48/50/52 all fit two lines 8 times out
	// of 8; 55 clips 2 of 8 and 60 clips 5 of 8. The boundary is 52 — where a
	// name lands depends on its word breaks, so the cap has to clear the
	// unluckiest breaks, not the luckiest. 50 sits just under it.
	//
	// Desktop doesn't relax this: the column band caps at 440
	// (docs/STYLE_GUIDE.md "Layout widths"), so the phone is the binding
	// case. For scale, the longest name in PROLOGUE_CARDS.md is 34 characters.
	NAME: 50,
	// 160, read off the same expanded card, where marginalia wrap freely
	// rather than clamp — so the cost of a long one is line count, not
	// clipping. 160 is the most that still fits 4 lines at 271px on a phone
	// (180 tips into 5, the old 300 took 8), and it keeps a chat log entry
	// for a marginalia edit down to ~5 lines instead of 7. Note this does NOT
	// make RetinueView's 2x2 tiles lossless — those clamp at ~47 chars on a
	// phone and are layout-bound, not cap-bound. For scale, the longest entry
	// in EXAMPLE_MARGINALIA.md is 34 characters.
	MARGINALIA: 160,
	// 65. A custom tone topic is allowed to grow its tile rather than clip, so
	// this bounds how tall it may get. Measured in the 114px tone-grid column:
	// 30 chars is 2 lines (46px — the tile's natural size, and every one of
	// the 41 built-in topics fits it; the longest, "Distressing medicine" and
	// "Real-world religions", are 20 each), 65 is 5 lines (95px, about double),
	// and the old 120 was 10 lines (176px, ~4x). Tiles share a row, so the whole
	// row grows with the tallest tile: this is a shared cost.
	TONE_TOPIC: 65,
	// 50, matching NAME and game.MaxCustomLocationLen. The public-record entry
	// reads "Scene: <main character> at <location>, <time>", so the where and
	// the when get the same budget as the who.
	//
	// This is a proportionality choice, not a line guarantee. Measured in the
	// record rail over 64 realistic combinations with the MC name at its cap:
	// at 252px (the 360+ overlay and the docked desktop panel) 50/50 runs to 5
	// lines and 40/40 would hold 4 — but at 236px (the 344 foldable-cover
	// floor that must not break) even 40/40 reaches 5. No cap buys four lines;
	// only clamping .entry-line would, and the rail is deliberately left to
	// wrap so a scene summary stays readable.
	SCENE_TIME_NOTE: 50,
	// 75: the line that ends a scene, shown on the Public Record on up to two lines
	// of 14px text (about 76 characters at 375px) and then cut. Mirrors
	// handler.maxRecordLineLen.
	RECORD_LINE: 75,
	NARRATIVE: 1000,
	LONG_TEXT: 5000,
	PASSWORD: 72,
} as const;
