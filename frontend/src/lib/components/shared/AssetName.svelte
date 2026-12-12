<!--
  AssetName.svelte — an asset's (or a peer's) name in text. Italic, in the
  colour of the text around it, never the owner's. Italic means an asset and
  nothing else, so this is the only place an `<em>` for a name is written; a
  test fails a panel that writes one by hand (inlineText.test.ts).

  Not for an asset's own card or sheet title (the card is the thing, not a
  mention of it: that stays upright), nor inside an <input> or <option>, which
  phone browsers don't reliably style.

      <AssetName name={a.name} />
      <AssetName {assets} id={assetID} />     looked up; "?" if it isn't there
      <AssetName name={p.name} setPiece />    the set piece's peers: deep gold, 18px

  `setPiece` is the one place an asset takes a colour of its own: a set piece
  (plans/shared/SetPiece.svelte) puts the two peers it stages in italic deep gold,
  at the heading size. Everywhere else an asset takes the colour around it.

  A NAME THAT PRESSES wears a dotted underline and opens a peek at its card (DECISIONS
  "Asset peeks", owner, 2026-12-11; #lib/assetPeek). It presses when the client knows which
  asset it is (`id`: names aren't unique, so a name alone is never looked up) on a table page,
  and it is not inside a control or a set piece. Inside a control, say `inControl` on a raw
  <button> or <label>; <Chip>, <OptionCard> and <InControl> say it for everything they hold.
  It is a <span role="button">, not a <button>, which would stay inline-block and could not
  wrap mid-sentence. Its `aria-expanded` is also what keeps it working in a watcher's copy
  (#lib/copyGuard blocks every other role=button).
-->
<script lang="ts">
	import '#lib/components/shared/inlineText.css';
	import type { Asset } from '#lib/api/index.js';
	import { isPressableName } from '#lib/assetPeek.js';
	import {
		closePeek,
		openedPeek,
		togglePeek,
		useAssetPeek,
		useAssetPeekLayer,
		useNameInControl,
	} from '#lib/assetPeek.svelte.js';
	import { isTextEntryTarget } from '#lib/sheetEscape.js';

	interface Props {
		name?: string | null;
		assets?: Pick<Asset, 'id' | 'name'>[];
		id?: number | null;
		/** The deep-gold, heading-size peers of a set piece. */
		setPiece?: boolean;
		/** The name is part of a control: it stays plain, and the press is the control's. */
		inControl?: boolean;
	}

	const { name, assets, id, setPiece = false, inControl = false }: Props = $props();

	const data = useAssetPeek();
	const layer = useAssetPeekLayer();
	const controlled = useNameInControl();

	const asset = $derived(id != null && data ? data.assets().find((a) => a.id === id) : undefined);
	const text = $derived(
		name ?? (id != null && assets ? assets.find((a) => a.id === id)?.name : undefined) ?? asset?.name ?? '?',
	);
	const pressable = $derived(
		layer != null &&
			isPressableName({ found: asset != null, inControl: inControl || (controlled?.() ?? false), setPiece }),
	);

	const uid = $props.id();
	const peekID = `${uid}-peek`;
	let el = $state<HTMLElement>();
	const expanded = $derived(el != null && openedPeek()?.anchor === el);

	function press(keyboard: boolean) {
		if (!el || layer == null || asset == null) return;
		togglePeek({ assetID: asset.id, layer, anchor: el, id: peekID, keyboard });
	}

	// The name goes (its step moves on, its line becomes a button, or the whole name is
	// unmounted) with its card open.
	$effect(() => {
		const node = el;
		if (!node) return;
		return () => {
			if (openedPeek()?.anchor === node) closePeek();
		};
	});
</script>

{#if pressable}<span
		bind:this={el}
		class="asset-press"
		class:open={expanded}
		role="button"
		tabindex="0"
		data-asset-peek
		aria-expanded={expanded}
		aria-controls={expanded ? peekID : undefined}
		onclick={(e) => {
			// The press is the name's: a chat message must not show its time under it.
			e.preventDefault();
			e.stopPropagation();
			press(e.detail === 0);
		}}
		onkeydown={(e) => {
			if (e.key !== 'Enter' && e.key !== ' ') return;
			e.preventDefault();
			e.stopPropagation();
			press(true);
		}}
		onmousedown={(e) => {
			// A tap while typing keeps the field's keyboard up.
			if (isTextEntryTarget(document.activeElement)) e.preventDefault();
		}}
	>
		<em class="asset-name">{text}</em>
	</span>{:else}<em class={['asset-name', setPiece && 'set-piece-peer']}>{text}</em>{/if}
