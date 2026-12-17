<script lang="ts">
	import { inr } from '#lib/engine.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const pts = (n: number) => `${Math.round(n).toLocaleString('en-IN')} pts`;
</script>

<h1>Redeem points</h1>
<p class="muted">
	Enter each card's points balance. Untick options you don't want (e.g. merchandise). Add a planned booking/purchase
	amount if some options can only pay part of one.
</p>

{#if !data.cards.length}
	<p class="warn">No card lists <code>redemptions</code> in its rule file.</p>
{/if}

<form method="get">
	{#each data.cards as c (c.id)}
		<section class="panel">
			<header>
				<h2>{c.name}</h2>
				<small>valued at {inr(c.valuePerPoint)}/pt elsewhere</small>
			</header>
			<div class="row">
				<label>Points balance
					<input name="b.{c.id}" type="number" inputmode="numeric" min="0" value={c.balance || ''} />
				</label>
				<label>Planned purchase ₹ <small>(optional)</small>
					<input name="k.{c.id}" type="number" inputmode="decimal" min="0" value={c.booking ?? ''} />
				</label>
			</div>
			<div class="row" style="flex-wrap:wrap">
				{#each c.names as n (n)}
					<label style="display:flex;gap:0.3rem;align-items:center;flex:0 0 auto">
						<input type="checkbox" name="use.{c.id}" value={n} checked={c.use.includes(n)} />{n}
					</label>
				{/each}
			</div>

			{#if c.result}
				{#if c.result.plan.length}
					<p>
						<b>Plan: {inr(c.result.total)}</b>
						{#if c.result.left}<small>· {pts(c.result.left)} left over</small>{/if}
					</p>
					<ol>
						{#each c.result.plan as p (p.name)}
							<li>{p.name}: {pts(p.points)} → <b>{inr(p.rupees)}</b></li>
						{/each}
					</ol>
				{:else}
					<p class="warn">None of the ticked options can be used with this balance.</p>
				{/if}
				<details>
					<summary>All options, best ₹/point first</summary>
					<ul>
						{#each c.result.options as o (o.name)}
							<li>
								<b>{o.name}</b>: {o.points ? `${inr(o.perPoint)}/pt, ${pts(o.points)} → ${inr(o.rupees)}` : 'not usable now'}
								{#if o.limits.length}<br /><small>{o.limits.join(' · ')}</small>{/if}
								{#if o.note}<br /><small>{o.note}</small>{/if}
							</li>
						{/each}
					</ul>
				</details>
			{/if}
		</section>
	{/each}
	{#if data.cards.length}<button>Plan</button>{/if}
</form>
