---
title: "Asset peeks everywhere: give every asset name in text its id"
order: 350
after: next/asset-peek.md
---

`asset-peek` makes a name pressable only where the client knows which asset
it is. These don't yet (found on the design board, 2026-12-11; checked again
at the coordinator's review):

- **The remaining `AssetName` call sites.** Most pass only a name (61 of 77
  `<AssetName` tags in `.svelte` files had no `id=` or `assets=` on
  2026-12-11). Names aren't unique in a game (two players can each have a
  "Steward"), so a name alone can't be looked up. Pass the asset or its id
  wherever the call site has it.
- **Log lines in the chat feed.** The server writes an asset as `**name**`
  with no id; `logMarkup.ts` turns it into `<em class="asset-name">`.

## How log lines should carry ids (build guidance)

**Leave log bodies untouched and put the ids in the post's `system_data`**
(for example a list of `{name, id}` in the order the names appear). A new
mark in the body, whether `<@a:id>` or an id suffix inside `**name**`, would
show the id as text in a tab still running old code across a redeploy
(`ASSET_MARK` in `logMarkup.ts` wouldn't match it). Things to know:

- about 84 `assetMark(` calls in the Go code (75 outside tests), so add the
  ids where a post is emitted, not at each call;
- Go tests that assert a body's `**Name**` keep passing, since the body
  doesn't change; add tests for the ids in `system_data`;
- log bodies render through `{@html renderBody(…)}` in `ChatPanel.svelte`, so
  a name there can't be a component: give the rendered `<em>` a data
  attribute and handle presses by event delegation on the feed;
- `stripLogMarkup` and the log guards must accept whatever form is chosen.

Old log rows have no ids: their names stay italic and plain. Don't guess an
old row's asset from its name: two assets can share one.

**Not the Public Record.** Its lines are buttons that open (plans and
players' entries, not log lines), and names inside a row that opens don't
press.

## Done when

The feed's log lines and the remaining `AssetName` call sites that know
their asset press. Check a two-player game where both players have an asset
with the same name, and a tab left open across the deploy (old code reading a
new post shows no stray ids).
