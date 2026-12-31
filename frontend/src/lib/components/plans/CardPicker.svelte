<!-- CardPicker.svelte
  Wraps the recurring pattern:

      <FormField label="...">
          {#if items.length === 0}
              <p class="choices-note muted">EMPTY</p>
          {:else}
              <div class="peer-cards">
                  {#each items as a (a.id)}
                      <AssetCardSelectable
                          asset={a}
                          ownerColor={playerColor(players.find(p => p.id === a.owner_id))}
                          selectable / marginaliaSelectable
                          selected / selectedMarginaliaID
                          onToggle / onMarginaliaToggle
                      />
                  {/each}
              </div>
          {/if}
      </FormField>

  Three modes, picked by which selection prop is passed:

    SINGLE (default)     selected: number | null
                         onSelect: (id: number | null) => void
                         — tapping the selected card calls onSelect(null).

    MULTI (set `multi`)  selected: number[]
                         onSelect: (ids: number[]) => void
                         — toggles membership. Optional `max` caps the set;
                           taps on un-selected cards beyond the cap are no-ops.

    MARGINALIA           marginaliaMode + selectedMarginaliaID + onSelectMarginalia
                         (mID: number | null, asset: Asset | null) => void
                         — items should be assets with intact marginalia
                           (use shared.ts:assetsWithIntactMarginalia), or, for
                           break-target pickers, shared.ts:breakableAssets,
                           which also admits blank assets. A blank card picks
                           with the sentinel mID 0 (breaking destroys it
                           outright); pass selectedAssetID so two blank cards
                           don't both read as picked.

  `ownerLabel` is either a static string (rare; usually omitted) or a per-item
  function returning the subtitle to render under the asset name — used for
  "hidden d3", "already leveraged", "Your own", etc. A subtitle that names the
  owner is not a string: `showOwner` draws "Owned by <PlayerName>" under any card
  `ownerLabel` gave no words for (`ownerVerb` swaps "Owned by", as Re-Aim's "held by").

  Modes are mutually exclusive at call sites. The component does not enforce
  that statically; in practice each consumer uses one mode at a time.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Asset, Player } from '#lib/api/index.js';
	import OwnerLine from '#lib/components/shared/OwnerLine.svelte';
	import { playerColorByID } from '#lib/players/playerColor.js';
	import { useSecretCounts } from '#lib/assets/secretCountsContext.js';
	import { useScreenPlayer } from '#lib/plans/screenPlayerContext.js';
	import AssetCardSelectable from '../AssetCardSelectable.svelte';
	import FormField from './FormField.svelte';

	interface Props {
		/** A string, or a snippet for a label that names a player (FormField draws either). */
		label: string | Snippet;
		/** Keep the label for screen readers only (the text above already says it). */
		labelHidden?: boolean;
		items: Asset[];
		players: Player[];
		/** Shown when items is empty. Default: "No eligible assets." A snippet when it
		 *  names a player ("<name> has no peers"): a component can't go inside a string. */
		emptyMessage?: string | Snippet;
		/** Per-card subtitle. String or function of the asset. */
		ownerLabel?: string | ((a: Asset) => string | undefined);
		/**
		 * "Owned by <the owner, in their colour>" under any card `ownerLabel` gave no
		 * words for: so a picker says whose each card is, and still lets a card of its
		 * own say "Your own" or "New to court". `ownerVerb` swaps the words ("held by").
		 */
		showOwner?: boolean;
		ownerVerb?: string;
		/** A line under a card that needs one, given as a snippet because it can name a player: return
		 *  undefined for the cards that need none. Takes the place of `showOwner`'s line on that card. */
		noteFor?: (a: Asset) => Snippet | undefined;

		// SINGLE-select (default).
		selected?: number | null;
		onSelect?: (id: number | null) => void;

		// MULTI-select — pass `multi`, use selectedMulti + onSelectMulti instead.
		multi?: boolean;
		max?: number;
		selectedMulti?: number[];
		onSelectMulti?: (ids: number[]) => void;

		// MARGINALIA mode
		marginaliaMode?: boolean;
		selectedMarginaliaID?: number | null;
		/** Asset the current marginalia pick belongs to. Only needed to tell two
		 *  blank cards apart — they share the sentinel id 0. */
		selectedAssetID?: number | null;
		onSelectMarginalia?: (mID: number | null, asset: Asset | null) => void;

		/** When true, render selection state but block all interaction
		 *  (used by non-focus prep viewers mirroring the focus player). */
		readOnly?: boolean;
		/** Whose the picks are: `true` greys them (someone else's pick). Defaults to `readOnly`; a
		 *  preparation form passes it alone, since a watcher's copy is made inert by copyGuard and
		 *  must not also be `disabled`, which would grey the card's own look (the at-risk red). */
		theirs?: boolean;
		/** The screen's player, whose own cards are drawn red when at risk. Omit it
		 *  inside a plan panel: the plan root's screen player is used. Pass it where
		 *  the picker sits outside one (the main-event and shake-up pages). */
		viewerID?: number | null;
		/** A card that is shown but can't be picked, drawn disabled. Say why with `ownerLabel`. */
		unavailable?: (a: Asset) => boolean;
	}

	let {
		label,
		labelHidden = false,
		items,
		players,
		emptyMessage = 'No eligible assets.',
		ownerLabel,
		showOwner = false,
		ownerVerb = 'Owned by',
		noteFor,
		selected,
		onSelect,
		multi = false,
		max,
		selectedMulti,
		onSelectMulti,
		marginaliaMode = false,
		selectedMarginaliaID,
		selectedAssetID,
		onSelectMarginalia,
		readOnly = false,
		theirs,
		viewerID,
		unavailable,
	}: Props = $props();

	// Whose own cards these are: the explicit viewer, else the plan root's screen
	// player (a watcher's copy draws the copied player's own cards).
	const screenPlayer = useScreenPlayer();
	const screenViewer = $derived(viewerID !== undefined ? viewerID : (screenPlayer?.() ?? null));

	function resolveOwnerLabel(a: Asset): string | undefined {
		return typeof ownerLabel === 'function' ? ownerLabel(a) : ownerLabel;
	}

	// This is the asset-card seam for plan pickers: read the per-viewer known
	// counts here so the leaf card can show the secret eyes without every plan
	// panel threading the data. Undefined outside a provider → no eyes.
	const secretCounts = useSecretCounts();

	// playerColorByID, not playerColor: an owner who resolves to nobody must read
	// as nobody (grey), not fall through to the first palette slot — which is a
	// real player's colour, and would paint an unowned card as theirs. Host
	// Festivity's centered drafts are the live case (owner_id 0 until claimed).
	function ownerColorFor(a: Asset): string {
		return playerColorByID(a.owner_id, players);
	}

	function isPickedSingle(a: Asset): boolean {
		return selected === a.id;
	}

	function isPickedMulti(a: Asset): boolean {
		return selectedMulti?.includes(a.id) ?? false;
	}

	function disabledMulti(a: Asset): boolean {
		// Cap-reached: un-picked cards become disabled until the user
		// deselects something. Avoids silent rotation.
		return multi && max != null && (selectedMulti?.length ?? 0) >= max && !(selectedMulti?.includes(a.id) ?? false);
	}

	function handleToggle(a: Asset) {
		if (multi) {
			const cur = selectedMulti ?? [];
			const next = cur.includes(a.id)
				? cur.filter((id) => id !== a.id)
				: max == null || cur.length < max
					? [...cur, a.id]
					: cur;
			if (next !== cur) onSelectMulti?.(next);
			return;
		}
		// single-select with tap-again-deselect
		onSelect?.(selected === a.id ? null : a.id);
	}

	function handleMarginaliaToggle(mID: number, asset: Asset) {
		// mID 0 is the blank-asset sentinel, shared by every blank card, so
		// "tap the picked row again to clear it" must also match the asset.
		const same = selectedMarginaliaID === mID && (mID !== 0 || selectedAssetID === asset.id);
		if (same) {
			onSelectMarginalia?.(null, null);
		} else {
			onSelectMarginalia?.(mID, asset);
		}
	}
</script>

<FormField {label} {labelHidden}>
	{#if items.length === 0}
		<p class="choices-note muted">
			{#if typeof emptyMessage === 'string'}{emptyMessage}{:else}{@render emptyMessage()}{/if}
		</p>
	{:else}
		<div class="peer-cards">
			{#each items as a (a.id)}
				{const ownerWords = $derived(resolveOwnerLabel(a))}
				<!-- A snippet, not a string, because the owner's name is a component. -->
				{#snippet ownedBy()}<OwnerLine {players} id={a.owner_id} verb={ownerVerb} />{/snippet}
				{#if marginaliaMode}
					<AssetCardSelectable
						asset={a}
						ownerColor={ownerColorFor(a)}
						ownerLabel={ownerWords}
						ownerNote={noteFor?.(a) ?? (showOwner && !ownerWords ? ownedBy : undefined)}
						knownSecretCount={secretCounts?.known(a.id)}
						viewerID={screenViewer}
						marginaliaSelectable
						selectedMarginaliaID={selectedMarginaliaID ?? null}
						selectedAssetID={selectedAssetID ?? null}
						theirs={theirs ?? readOnly}
						disabled={readOnly}
						onMarginaliaToggle={handleMarginaliaToggle}
					/>
				{:else}
					<AssetCardSelectable
						asset={a}
						ownerColor={ownerColorFor(a)}
						ownerLabel={ownerWords}
						ownerNote={noteFor?.(a) ?? (showOwner && !ownerWords ? ownedBy : undefined)}
						knownSecretCount={secretCounts?.known(a.id)}
						viewerID={screenViewer}
						selectable
						selected={multi ? isPickedMulti(a) : isPickedSingle(a)}
						theirs={theirs ?? readOnly}
						disabled={readOnly || disabledMulti(a) || unavailable?.(a)}
						onToggle={() => handleToggle(a)}
					/>
				{/if}
			{/each}
		</div>
	{/if}
</FormField>
