<script lang="ts">
	import { inr, shortDate } from '#lib/engine.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const logHref = (r: (typeof data.results)[number]) => {
		const q = new URLSearchParams({ card: r.card.id, amount: String(r.billed) });
		if (r.merchant && data.merchants.includes(r.merchant)) q.set('merchant', r.merchant);
		if (data.form.channel) q.set('channel', data.form.channel);
		for (const o of r.offers) q.append('offer', o);
		return `/log?${q}`;
	};
</script>

<h1>Best card</h1>
<p class="muted">
	One row: which card for this spend? Several rows: compare shops (each with its own price). Leave the merchant blank and
	pick a category for generic spend like groceries.
</p>

<form method="get" class="panel">
	{#each data.form.rows as r, i (i)}
		<div class="row">
			<input name="m" list="merchants" value={r.m} placeholder={i ? 'another shop (optional)' : 'shop, e.g. amazon'} />
			<input name="p" type="number" inputmode="decimal" min="0" step="any" value={r.p} placeholder="price ₹" />
		</div>
	{/each}
	<datalist id="merchants">
		{#each data.merchants as m (m)}<option value={m}></option>{/each}
	</datalist>
	<div class="row">
		<select name="category" value={data.form.category}>
			<option value="">category: from shop</option>
			{#each data.categories as c (c)}<option value={c}>{c}</option>{/each}
		</select>
		<select name="channel" value={data.form.channel}>
			<option value="">channel: shop default</option>
			{#each data.channels as c (c)}<option value={c}>{c}</option>{/each}
		</select>
		<input name="date" type="date" value={data.form.date} />
	</div>
	<button>Find best</button>
</form>

{#each data.warnings as w (w)}<p class="warn">{w}</p>{/each}
{#if data.unknown.length}
	<p class="warn">Unknown shop: {data.unknown.join(', ')}. Its category is "other" unless you pick one; add it to merchants.yaml.</p>
{/if}

{#each data.results as r, i (i)}
	<section class="panel" style={i === 0 ? 'border-color: var(--accent); border-width: 2px' : ''}>
		<header>
			<h2>{i + 1}. {r.card.name}{r.merchant ? ` @ ${r.merchant}` : ''}</h2>
			<strong title="effective cost">{inr(r.net)}</strong>
		</header>
		<p class="muted">
			Price {inr(r.price)}{#if r.billed !== r.price}, billed {inr(r.billed)}{/if} · you get back
			<b>{inr(r.price - r.net)}</b> ({((100 * (r.price - r.net)) / r.price).toFixed(1)}%)
			{#if r.card.kind === 'credit'}· pay by {shortDate(r.payBy)}{/if}
		</p>
		<details>
			<summary>Breakdown</summary>
			<ul>
				{#each r.lines as l, j (j)}<li>{l}</li>{/each}
			</ul>
		</details>
		<a href={logHref(r)}>Log this purchase →</a>
	</section>
{/each}
