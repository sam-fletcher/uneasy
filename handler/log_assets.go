package handler

import (
	"regexp"
	"strconv"
)

// Which asset each name in a log body is, so the chat can open its card (DECISIONS "Asset
// peeks"). The body itself stays `**name**`: a mark with an id in it would show as text in a
// tab still running old code across a redeploy. The ids ride in the post's system_data as
// "asset_refs", one entry per marked name in the order the body has them
// (frontend/src/lib/chat/logMarkup.ts reads them: keep the two in step).
//
// assetMark tags each name with its id between two invisible characters, and normalizeLogBody,
// the one path every log body takes, lifts the tags out again. So a call site only has to say
// which asset it is naming, and nothing tagged is ever stored.

// assetRefFence surrounds the id in a tag (U+2061 FUNCTION APPLICATION, default-ignorable).
// stripFences removes it from anything a player typed, so a tag can't be forged in a name or
// a quote.
const assetRefFence = "\u2061"

// assetRef is one name in a log body and the asset it names.
type assetRef struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// assetTag is what assetMark writes. The name is captured as the feed's ASSET_MARK captures
// it; (?s) only so that no line break could ever leave a tag behind.
var assetTag = regexp.MustCompile(`(?s)` + assetRefFence + `(\d+)` + assetRefFence + `\*\*(.+?)\*\*`)

// looseTag is a tag with no mark after it. Removing only its fences would leave its id to be
// read in the log, so the whole tag goes.
var looseTag = regexp.MustCompile(assetRefFence + `\d*` + assetRefFence)

// liftAssetRefs takes the tags out of a stretch of log body, leaving each name's mark, and
// appends what they said to refs.
func liftAssetRefs(text string, refs []assetRef) (string, []assetRef) {
	for _, m := range assetTag.FindAllStringSubmatch(text, -1) {
		id, err := strconv.ParseInt(m[1], 10, 64)
		if err != nil {
			continue
		}
		refs = append(refs, assetRef{ID: id, Name: m[2]})
	}
	return looseTag.ReplaceAllString(assetTag.ReplaceAllString(text, "**$2**"), ""), refs
}
