<!-- PrepareHelp.svelte
  The body of the "How preparing a plan works" help row on the plan preparation
  page. The row shows while an update is ahead (rows 1 to 12): its help is for
  the whole stage, not for the marks, so it says what preparing does and where
  the ranks are (the podium in the title bar). The legend at the foot explains
  the rank marks, with no heading.

  The wording is the owner's, ruled 2026-12-01 (Rankings, round 15, "Screen
  anatomy"). It states the rules as the server enforces them: a pick blocks
  players ranked below the preparer in its category (eligibility.go, the
  "blocked" code), and ranks update after rows 4, 8 and 12. Change the copy only
  with the owner. Never "token", "track" or "sheet" in it: the app never says
  those words to players.
-->
<script lang="ts">
	import LogMark from '#lib/components/LogMark.svelte';
	import RankMark from './RankMark.svelte';
</script>

<div class="prepare-help">
	<p>
		<strong>Prepare or refresh.</strong> Prepare one plan, or refresh your leveraged assets so they can be used again. The
		larger the row number, the more you can refresh.
	</p>
	<p>
		<strong>Delay.</strong> The number beside each plan is how many rows until it resolves.
	</p>
	<p>
		<strong>Blocking.</strong> Once you prepare a plan, players ranked below you in its category can't prepare it. It stays
		blocked until every plan in that category has been prepared and the ranks update.
	</p>
	<p>
		<strong>Rank changes.</strong> Ranks update after rows 4, 8 and 12. Each plan you prepare will gain you one rank in its
		category, but another player who prepares a plan listed higher in that category can still climb past you.
	</p>
	<p>
		Tap <span class="podium" role="img" aria-label="the Rankings button"><LogMark family="ranking" /></span>
		at the top right to see how the ranks will change.
	</p>
	<ul class="legend">
		<li><RankMark mark="up" /><span>You'll gain a rank</span></li>
		<li><RankMark mark="down" /><span>You're already losing a rank, and this plan won't help</span></li>
		<li><RankMark mark="hold" /><span>You'll keep the rank you'd otherwise lose</span></li>
	</ul>
</div>

<style>
	.prepare-help p {
		margin: 0 0 var(--space-3);
		color: var(--color-text);
		font-size: var(--text-body);
		line-height: 1.45;
	}
	.prepare-help strong {
		color: var(--color-text-gold);
		font-weight: 600;
	}
	/* The podium inline, as tall as the text it sits in and drawn in the house
	   colour. The LogMark inside owns the drawing; this box owns the size. */
	.podium {
		display: inline-block;
		width: 1.1em;
		height: 1.1em;
		vertical-align: -0.2em;
		color: var(--color-text-gold);
	}
	/* The legend: three lines, smaller and secondary, with no heading. */
	.legend {
		display: grid;
		gap: var(--space-2);
		margin: 0;
		padding: 0;
		list-style: none;
		color: var(--color-text-secondary);
		font-size: var(--text-small);
		line-height: 1.5;
	}
	.legend li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
</style>
