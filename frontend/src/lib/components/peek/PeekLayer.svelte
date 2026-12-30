<!--
  PeekLayer.svelte — draws the open peek for the surface it sits in (an asset's card, the
  laws, rumors and tones, a track's plans or one plan's summary), and owns every way it closes
  (DECISIONS "Asset peeks"): a tap outside, its name or link again, Escape, the phone's Back, the
  anchor scrolling away, and whatever unmounts either end. All of them go through closePeek().

  The table page renders one, and each sheet over it renders its own inside its dialog. A peek
  is not a sheet: it opens over one without closing it, so the claim sheet keeps the typing.

  The card is positioned against the screen (`position: fixed`) by measuring, because the
  centred claim sheet is transformed, which makes it the containing block of its fixed
  children.
-->
<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { peekWidth, placePeek, type PeekPlacement } from '#lib/peek/assetPeek.js';
	import { closePeek, openedPeek, useAssetPeek, type OpenPeek } from '#lib/peek/assetPeek.svelte.js';
	import { dismissOnBack } from '#lib/sheets/dismissOnBack.svelte.js';
	import { hiddenCount } from '#lib/assets/secretCounts.js';
	import { useSecretCounts } from '#lib/assets/secretCountsContext.js';
	import { isTextEntryTarget, openSheets } from '#lib/sheets/sheetEscape.js';
	import PeekCard from './PeekCard.svelte';
	import RecordCard from './RecordCard.svelte';
	import TrackCard from './TrackCard.svelte';
	import PlanCard from './PlanCard.svelte';
	import DemandCard from './DemandCard.svelte';
	import DiceCard from './DiceCard.svelte';
	import { demandLineFacts } from '#lib/components/plans/demand/demandLine.js';
	import { PLAN_SHORT } from '#lib/components/plans/shared.js';
	import { TRACK_LABEL } from '#lib/plans/planRows.js';

	interface Props {
		layer: symbol;
		/** The scrim of the sheet this layer is drawn in, if it has one. */
		scrim?: () => Element | undefined;
	}

	const { layer, scrim }: Props = $props();

	/** How long after a finger lifts its click can still be on the way. */
	const CLICK_WAIT_MS = 400;

	const data = useAssetPeek();
	const counts = useSecretCounts();

	const open = $derived(openedPeek()?.layer === layer ? openedPeek() : null);
	const asset = $derived.by(() => {
		if (open?.kind !== 'asset') return undefined;
		const id = open.assetID;
		return data?.assets().find((a) => a.id === id);
	});
	/** The table's lists, when the open card is the laws, rumors and tones. */
	const record = $derived(open?.kind === 'record' ? data : undefined);
	/** The track whose plans the open card lists: it needs none of the table's data. */
	const track = $derived(open?.kind === 'track' ? open.track : undefined);
	/** The plan whose summary the open card is: it needs none of the table's data either. */
	const plan = $derived(open?.kind === 'plan' ? open.planType : undefined);
	/** The demand the open card shows, read live from the table's plans: the plan it is on and its four
	 *  draws. Gone (the plan, or the demand against it), the card closes. */
	const demand = $derived.by(() => {
		if (open?.kind !== 'demand') return undefined;
		const id = open.planID;
		const target = data?.plans().find((p) => p.id === id);
		return target ? (demandLineFacts(target, data?.plans() ?? [], open.handPlanID) ?? undefined) : undefined;
	});
	/** Dice that share one place on the roll's sheet: the card carries what it lists. */
	const dice = $derived(open?.kind === 'dice' ? open : undefined);
	const shown = $derived(
		asset != null || record != null || track != null || plan != null || demand != null || dice != null,
	);
	const owner = $derived(asset ? (data?.players().find((p) => p.id === asset.owner_id) ?? null) : null);
	const secrets = $derived(
		asset && counts
			? (data?.secrets() ?? []).filter((s) => s.asset_id === asset.id).toSorted((a, b) => a.id - b.id)
			: [],
	);
	const hidden = $derived(asset ? hiddenCount(asset, counts?.known(asset.id) ?? 0) : 0);

	let pop = $state<HTMLElement>();
	/** Where the last measure put the card, which opening it was for (the same name opened again
	 *  is a new one), and where the name was then: a scroll that moves it closes the card. */
	let placed = $state.raw<(PeekPlacement & { of: OpenPeek; anchorAt: DOMRect }) | null>(null);
	const current = $derived(open && placed?.of === open ? placed : null);

	function measure() {
		const at = open;
		const el = pop;
		if (!at || !el) return;
		// A name that is gone, or hidden with what holds it, has no box to point at.
		const rects = Array.from(at.anchor.getClientRects());
		if (rects.length === 0) {
			closePeek();
			return;
		}
		const vv = window.visualViewport;
		const view = vv
			? { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height }
			: { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
		const layoutWidth = document.documentElement.clientWidth;
		// A track's card is drawn to its contents (four short names) and opens above its heading,
		// so the board under it stays in view (owner, 2026-12-14). Every other card spans the
		// column and opens below.
		const snug = at.kind === 'track';
		// The width first: the height depends on it. Then the card with nothing capping it: its
		// title line (an asset's card has one), the whole of its body, and its two border lines.
		let width = peekWidth(layoutWidth);
		if (snug) {
			el.style.width = 'max-content';
			width = Math.min(width, Math.ceil(el.getBoundingClientRect().width));
		}
		el.style.width = `${width}px`;
		const title = el.querySelector<HTMLElement>('[data-peek-title]');
		const body = el.querySelector<HTMLElement>('[data-peek-body]');
		if (!body) return;
		const next = placePeek({
			rects,
			height: (title?.offsetHeight ?? 0) + body.scrollHeight + 2,
			view,
			layoutWidth,
			width,
			prefer: snug ? 'above' : 'below',
		});
		el.style.left = '0px';
		el.style.top = '0px';
		const origin = el.getBoundingClientRect();
		el.style.left = `${next.left - origin.left}px`;
		el.style.top = `${next.top - origin.top}px`;
		const first = placed?.of !== at;
		placed = { ...next, of: at, anchorAt: at.anchor.getBoundingClientRect() };
		// Opened from the keyboard: focus goes into the card, once it can be seen. To the part that
		// scrolls when it is capped, so the keys reach it.
		if (first && at.keyboard) {
			const into = next.maxHeight == null ? el : body;
			void tick().then(() => into.focus({ preventScroll: true }));
		}
	}

	// Measure after each render of a new anchor or new contents, and again when the card's own size
	// changes (the title's face arriving).
	$effect(() => {
		const el = pop;
		if (!el || !open || !shown) return;
		// Read for the dependency: a note torn, a secret learned or a law written while the card is
		// open.
		void asset?.marginalia.length;
		void secrets.length;
		void record?.laws().length;
		void record?.treaties().length;
		void record?.rumors().length;
		void record?.truths().length;
		void record?.toneTopics().map((t) => t.status);
		void demand?.rows.map((r) => r.holderID);
		// Untracked: measuring reads and writes where the card is, and must not re-run itself.
		untrack(measure);
		const sizes = new ResizeObserver(() => measure());
		for (const part of el.querySelectorAll('[data-peek-title], [data-peek-body]')) sizes.observe(part);
		return () => sizes.disconnect();
	});

	$effect(() => {
		if (open?.kind === 'asset' && !asset) closePeek();
		if (open?.kind === 'demand' && !demand) closePeek();
	});

	dismissOnBack(() => shown, closePeek);

	const escapeToken = Symbol('peek');

	function onKeyDown(e: KeyboardEvent) {
		// Tab leaves the card, or the name it belongs to: the card goes. From inside it, focus goes
		// back to the name first, and the key moves on from there.
		if (e.key === 'Tab') {
			const focused = document.activeElement;
			if (pop?.contains(focused) || focused === open?.anchor) closePeek();
			return;
		}
		if (e.key !== 'Escape' || e.defaultPrevented || !openSheets.isTop(escapeToken)) return;
		// Only the card closes: not the sheet under it, and not the field being typed in.
		e.preventDefault();
		e.stopPropagation();
		closePeek();
	}

	function onPointerDown(e: PointerEvent) {
		const target = e.target as Element | null;
		// A press on a name or link is its own: it closes this card or moves it (togglePeek).
		if (
			!target ||
			pop?.contains(target) ||
			target.closest(
				'[data-asset-peek], [data-record-peek], [data-track-peek], [data-plan-peek], [data-demand-peek], [data-dice-peek]',
			)
		)
			return;
		const onScrim = target === scrim?.();
		closePeek();
		// A tap on a sheet's scrim, with a card open, is for the card: the sheet stays, as it does
		// for Escape and Back.
		if (onScrim) swallowNextClick();
	}

	// Only the click this very press makes. A drag away or a scroll makes none, and must not leave
	// a trap for whatever is pressed next.
	function swallowNextClick() {
		let giveUp: ReturnType<typeof setTimeout> | undefined;
		const stop = (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			done();
		};
		const done = () => {
			clearTimeout(giveUp);
			window.removeEventListener('click', stop, true);
			window.removeEventListener('pointerup', lifted, true);
			window.removeEventListener('pointercancel', done, true);
			window.removeEventListener('pointerdown', done, true);
		};
		const lifted = () => {
			giveUp = setTimeout(done, CLICK_WAIT_MS);
		};
		window.addEventListener('click', stop, true);
		window.addEventListener('pointerup', lifted, true);
		window.addEventListener('pointercancel', done, true);
		window.addEventListener('pointerdown', done, true);
	}

	// The pane under the name scrolls: close, rather than chase it. A scroll that leaves the name
	// where it was (another column's feed) is none of our business.
	function onScroll(e: Event) {
		if (pop && e.target instanceof Node && pop.contains(e.target)) return;
		const at = open?.anchor.getBoundingClientRect();
		const was = current?.anchorAt;
		if (!at || !was) return;
		if (Math.abs(at.top - was.top) > 1 || Math.abs(at.left - was.left) > 1) closePeek();
	}

	$effect(() => {
		if (!shown) return;
		openSheets.push(escapeToken);
		window.addEventListener('keydown', onKeyDown, true);
		window.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('scroll', onScroll, true);
		window.addEventListener('resize', measure);
		window.visualViewport?.addEventListener('resize', measure);
		window.visualViewport?.addEventListener('scroll', measure);
		return () => {
			openSheets.remove(escapeToken);
			window.removeEventListener('keydown', onKeyDown, true);
			window.removeEventListener('pointerdown', onPointerDown, true);
			window.removeEventListener('scroll', onScroll, true);
			window.removeEventListener('resize', measure);
			window.visualViewport?.removeEventListener('resize', measure);
			window.visualViewport?.removeEventListener('scroll', measure);
		};
	});

	// The surface goes (its sheet closes, the page is left) with a card open in it.
	onDestroy(() => {
		if (openedPeek()?.layer === layer) closePeek();
	});
</script>

{#if open && shown}
	{#key open.id}
		<!-- A press inside the card must not take the keyboard away from a field being typed in. -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			bind:this={pop}
			id={open.id}
			class="asset-peek"
			class:placed={current != null}
			role="group"
			aria-label={asset?.name ??
				dice?.title ??
				(plan
					? PLAN_SHORT[plan]
					: track
						? `${TRACK_LABEL[track]} plans`
						: demand
							? `${data?.players().find((p) => p.id === demand.demanderID)?.display_name ?? 'the Make Demands winner'}’s demand`
							: 'Laws, rumors and tones')}
			tabindex="-1"
			onmousedown={(e) => {
				if (isTextEntryTarget(document.activeElement)) e.preventDefault();
			}}
		>
			<span
				class="arrow"
				class:above={current?.side === 'above'}
				style:left={current ? `${current.arrowX}px` : undefined}
				aria-hidden="true"
			></span>
			{#if asset}
				<PeekCard {asset} {owner} {secrets} {hidden} maxHeight={current?.maxHeight ?? null} />
			{:else if record}
				<RecordCard
					laws={record.laws()}
					treaties={record.treaties()}
					rumors={record.rumors()}
					truths={record.truths()}
					toneTopics={record.toneTopics()}
					tonesLocked={record.tonesLocked()}
					assets={record.assets()}
					players={record.players()}
					maxHeight={current?.maxHeight ?? null}
				/>
			{:else if track}
				<TrackCard {track} maxHeight={current?.maxHeight ?? null} />
			{:else if plan}
				<PlanCard planType={plan} maxHeight={current?.maxHeight ?? null} />
			{:else if demand}
				<DemandCard facts={demand} players={data?.players() ?? []} maxHeight={current?.maxHeight ?? null} />
			{:else if dice}
				<DiceCard
					title={dice.title}
					dice={dice.dice}
					players={data?.players() ?? []}
					assets={data?.assets() ?? []}
					maxHeight={current?.maxHeight ?? null}
				/>
			{/if}
		</div>
	{/key}
{/if}

<style>
	.asset-peek {
		position: fixed;
		top: 0;
		left: 0;
		z-index: 120;
		visibility: hidden;
		border-radius: var(--radius-piece);
	}
	/* It fades in where it is, with no travel, so reduced motion needs nothing more. */
	.asset-peek.placed {
		visibility: visible;
		animation: peek-in 120ms ease-out;
	}
	.asset-peek:focus-visible {
		outline: 2px solid var(--color-you);
		outline-offset: 2px;
	}

	/* The arrow back to the name: a square on its corner, half under the card. */
	.arrow {
		position: absolute;
		z-index: 1;
		box-sizing: border-box;
		width: 12px;
		height: 12px;
		top: -6px;
		transform: translateX(-50%) rotate(45deg);
		background: var(--color-surface);
		border: 1px solid var(--color-border-piece);
		border-right-color: transparent;
		border-bottom-color: transparent;
		/* Only the half outside the card is drawn. */
		clip-path: polygon(0 0, 100% 0, 0 100%);
	}
	.arrow.above {
		top: auto;
		bottom: -6px;
		border-color: transparent var(--color-border-piece) var(--color-border-piece) transparent;
		clip-path: polygon(100% 0, 100% 100%, 0 100%);
	}

	@keyframes peek-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}
	/* The feedback stays, as a linear fade (docs/style/motion.md "Motion"). */
	@media (prefers-reduced-motion: reduce) {
		.asset-peek.placed {
			animation: peek-in 120ms linear;
		}
	}
</style>
