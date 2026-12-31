<!-- MakeMarPicker.svelte
  Shared make/mar option picker used by every plan component. Renders each
  option as a tappable card (≥44px) rather than a native radio/checkbox:
  `single` plans pick exactly one (selecting deselects the rest); multi plans
  toggle independently. A pick is the card's bright gold border and a tick:
  the options wear no meaning colour (a choice is told apart by its words),
  though the RESULT above them does (Make green, Mar red, each beside its
  word). Options carrying a `level` show it as a signed number ("+1", "−2");
  the parent gates out-of-reach levels via `disabledKeys` and explains why via
  `lockReason`. Parent owns selected[].

  A watcher never gets this picker: their screen is a copy of the choice actor's
  (plans/copyContext.ts), drawn with this same picker.
-->
<script lang="ts">
	import './planPanel.css';
	import type { Snippet } from 'svelte';
	import type { Plan, Player } from '#lib/api/index.js';
	import type { PlanChoiceOption } from './shared';
	import DemandHandBeside from './demand/DemandHandBeside.svelte';
	import type { AssetGainKey } from './demand/assetGains';
	import EndsNote from './shared/EndsNote.svelte';
	import OptionCard from '#lib/components/shared/OptionCard.svelte';
	import SlotText from '#lib/components/shared/SlotText.svelte';

	interface Props {
		outcome: 'make' | 'mar';
		options: PlanChoiceOption[];
		selected: string[];
		busy: boolean;
		onToggle: (key: string) => void;
		onSubmit: () => void;
		/** Who the named slots in the options' descriptions are (lib/slotText.ts). A name drawn
		 *  from one reads "you" to the player it names. */
		slots?: { players: Player[]; ids: Record<string, number | null> };
		/** Optional per-plan note rendered above the option list. */
		header?: Snippet;
		/**
		 * When true, pick exactly one option. Otherwise options toggle
		 * independently (multi-select) and each card shows a check indicator.
		 */
		single?: boolean;
		/** Option keys to disable (e.g. beyond the dice-margin level cap). */
		disabledKeys?: string[];
		/** Short reason a disabled option is locked, e.g. "needs −3". */
		lockReason?: (key: string) => string | undefined;
		/** Shown under the submit button when applying the current picks ends the plan. */
		endsText?: string | null;
		/**
		 * The red demand hand (demand/DemandHand.svelte): `optionGain` names, per option key, the
		 * assetGains.ts entry that says picking it gives the preparer an asset; `stepGain` is the entry for
		 * a gain that comes from the step and not from one option (one hand, on the "Make options" line).
		 * Absent, or with no demand to show, the picker is exactly as it was.
		 */
		demand?: {
			plan: Plan;
			plans: Plan[];
			players: Player[];
			optionGain?: (key: string) => AssetGainKey | undefined;
			stepGain?: AssetGainKey;
		};
	}

	let {
		outcome,
		options,
		selected,
		busy,
		onToggle,
		onSubmit,
		header,
		slots,
		single = false,
		disabledKeys = [],
		lockReason,
		endsText = null,
		demand,
	}: Props = $props();

	const nothingSelected = $derived(selected.length === 0);
	// Makes count up from the difficulty (+0, +1, …); mars count down (−1, …).
	const sign = $derived(outcome === 'make' ? '+' : '−');
</script>

{#snippet picker()}
	<div class="choices-section">
		{#snippet heading()}
			<p class="choices-header">
				<span class="outcome-{outcome}">{outcome === 'make' ? 'Make' : 'Mar'}</span> options
			</p>
		{/snippet}
		{#if demand?.stepGain}
			<DemandHandBeside plan={demand.plan} plans={demand.plans} players={demand.players} gain={demand.stepGain}>
				{@render heading()}
			</DemandHandBeside>
		{:else}
			{@render heading()}
		{/if}

		{#if header}{@render header()}{/if}

		{#if options.length > 0}
			<p class="choices-note">{single ? 'Choose one option:' : 'Select options to apply:'}</p>
			<div class="option-list">
				{#each options as opt (opt.key)}
					{const isLocked = $derived(disabledKeys.includes(opt.key))}
					{#snippet desc()}{#if slots}<SlotText
								text={opt.desc ?? ''}
								players={slots.players}
								ids={slots.ids}
								reader
							/>{:else}{opt.desc}{/if}{/snippet}
					{#snippet card()}
						<OptionCard
							title={opt.label}
							badge={opt.level != null ? `${sign}${opt.level}` : undefined}
							description={opt.desc ? desc : undefined}
							reason={isLocked ? lockReason?.(opt.key) : undefined}
							selected={selected.includes(opt.key)}
							disabled={isLocked}
							onclick={() => onToggle(opt.key)}
						/>
					{/snippet}
					{const gain = $derived(demand?.optionGain?.(opt.key))}
					{#if demand && gain}
						<DemandHandBeside plan={demand.plan} plans={demand.plans} players={demand.players} {gain}>
							{@render card()}
						</DemandHandBeside>
					{:else}
						{@render card()}
					{/if}
				{/each}
			</div>
		{/if}

		<button class="action-btn primary" onclick={onSubmit} disabled={busy || (single && nothingSelected)}>
			{busy ? '…' : 'Apply choices'}
		</button>
		{#if endsText}<EndsNote text={endsText} />{/if}
	</div>
{/snippet}

{@render picker()}
