<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { inr, shortDate } from '#lib/engine.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let msg = $state<Record<string, string>>({});

	const reward = (units: number) =>
		data.card?.points ? `${Math.round(units).toLocaleString('en-IN')} pts` : inr(Math.round(units * 100) / 100);
	const money = (n: number) => (n < 0 ? `+${inr(-n)}` : inr(n)); // credits in, shown as +
	const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const cycles = ['this cycle', 'last cycle', ...[2, 3, 4, 5, 6].map((n) => `${n} cycles ago`)];

	async function fix(e: SubmitEvent, key: string, body: Record<string, unknown>) {
		e.preventDefault();
		const form = Object.fromEntries(new FormData(e.currentTarget as HTMLFormElement));
		const clean = Object.fromEntries(Object.entries({ ...body, ...form }).filter(([, v]) => v !== ''));
		const res = await fetch('/api/classify', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify(clean)
		});
		msg[key] = res.ok ? 'Saved to merchants.yaml' : ((await res.json().catch(() => null))?.message ?? res.statusText);
		if (res.ok) await invalidateAll();
	}
</script>

<h1>Transactions</h1>
{#each data.warnings as w (w)}<p class="warn">{w}</p>{/each}

{#if !data.card}
	<p class="warn">No card has an <code>actual_account</code>.</p>
{:else}
	<form method="get" class="row" onchange={(e) => e.currentTarget.requestSubmit()}>
		<select name="card" value={data.card.id}>
			{#each data.cards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
		</select>
		<select name="back" value={String(data.back)}>
			{#each cycles as label, i (i)}<option value={String(i)}>{label}</option>{/each}
		</select>
		<label style="display:flex;gap:0.3rem;align-items:center;flex:0 0 auto">
			<input type="checkbox" name="only" value="unclassified" checked={data.only} />unclassified only
		</label>
		<noscript><button>Show</button></noscript>
	</form>

	<section class="panel">
		<header>
			<h2>{shortDate(data.cycle.start)} – {shortDate(data.cycle.end)}</h2>
			<small>{data.unclassifiedCount} unclassified</small>
		</header>
		<div class="row">
			<span>Spend <b>{inr(Math.round(data.spend))}</b></span>
			<span style="text-align:right">
				App expects <b>{reward(data.units)}</b>
				{#if data.card.points}<small>≈ {inr(Math.round(data.units * data.card.perUnit))}</small>{/if}
			</span>
		</div>
		{#if data.credited === null}
			<p class="muted">Bank check: the statement for this cycle isn't out yet. Pick "last cycle" to compare.</p>
		{:else if data.card.points}
			<p class="muted">
				Bank check: this cycle's statement should show {reward(data.units - data.offStatement)}{data.offStatement
					? `; the other ${reward(data.offStatement)} is credited elsewhere`
					: ''}.
			</p>
		{:else if data.credited.length}
			<p>
				Bank credited <b>{inr(data.credited.reduce((s, t) => -t.amount + s, 0))}</b> in the next cycle
				<small>({data.credited.map((t) => `${shortDate(t.date)} ${t.payee}`).join(', ')})</small>
			</p>
		{:else}
			<p class="muted">
				Bank check: no cashback credit found in the next cycle (looks for payees mentioning cashback or reward).
			</p>
		{/if}
	</section>

	{#if data.match}
		<section class="panel">
			<header><h2>Which account rows are card spend</h2></header>
			<form method="get" class="row">
				<input type="hidden" name="card" value={data.card.id} />
				<input type="hidden" name="back" value={data.back} />
				<label>actual_match (regex) <input name="match" value={data.match.pattern} /></label>
				<button style="flex:0 0 auto">Test</button>
			</form>
			{#if data.match.error}<p class="warn">{data.match.error}</p>{/if}
			{#if data.match.pattern !== data.match.saved}
				<p>
					Testing, not saved. It would add {data.match.left.filter((t) => t.wouldCount).length} and drop
					{data.match.wouldDrop.length} rows this cycle. To keep it, edit <code>actual_match</code> in
					<a href="/rules?file=cards/{data.card.id}.yaml">the card file</a>.
				</p>
			{/if}
			<details>
				<summary>{data.match.left.length} account rows not counted this cycle (UPI, transfers in, …)</summary>
				<ul>
					{#each data.match.left as t, i (i)}
						<li>
							{#if t.wouldCount}<b>would count</b> ·{/if}
							{shortDate(t.date)} · {t.payee} · {money(t.amount)}
							{#if t.raw && t.raw !== t.payee}<br /><small>{t.raw}</small>{/if}
						</li>
					{/each}
				</ul>
			</details>
			{#if data.match.wouldDrop.length}
				<details>
					<summary>{data.match.wouldDrop.length} counted rows the test pattern would drop</summary>
					<ul>
						{#each data.match.wouldDrop as t, i (i)}<li>{shortDate(t.date)} · {t.payee} · {money(t.amount)}</li>{/each}
					</ul>
				</details>
			{/if}
		</section>
	{/if}

	{#if !data.rows.length}<p class="muted">No transactions.</p>{/if}
	<ul class="txns">
		{#each data.rows as t, i (t.id ?? i)}
			{const key = $derived(t.id ?? String(i))}
			<li class={{ unclassified: t.unclassified }}>
				<div class="row">
					<span>{shortDate(t.date)} · <b>{t.payee || '(no payee)'}</b></span>
					<span style="text-align:right">{money(t.amount)}</span>
				</div>
				{#if t.raw && t.raw !== t.payee}<small class="muted">{t.raw}</small><br />{/if}
				<small>
					{t.actualCategory ?? 'no Actual category'}{t.split ? ' (split)' : ''} → {t.merchant ?? 'no merchant'} · {t.category}{t.channel
						? ` · ${t.channel}`
						: ''}
				</small><br />
				<small><b>{reward(t.units)}</b> via {t.rules.join(' + ') || 'no rule'}</small>
				<details>
					<summary class="muted">Fix</summary>
					<form class="fix" onsubmit={(e) => fix(e, key, { kind: 'merchant' })}>
						<label>Merchant <small>(existing, or a new name)</small>
							<input name="merchant" list="merchants" value={t.merchant ?? ''} required />
						</label>
						<label>Payee pattern <small>(regex, matched against payee + bank text)</small>
							<input name="payee" value={esc(t.payee || t.raw || '')} required />
						</label>
						<div class="row">
							<label>Category <small>(new merchant)</small>
								<select name="category">
									<option value=""></option>
									{#each data.categories as c (c)}<option>{c}</option>{/each}
								</select>
							</label>
							<label>Channel <small>(new merchant)</small>
								<select name="channel">
									<option value=""></option>
									{#each data.channels as c (c)}<option>{c}</option>{/each}
								</select>
							</label>
						</div>
						<button>Save merchant</button>
					</form>
					{#if t.actualCategory && !data.mapped.includes(t.actualCategory)}
						<form class="row fix" onsubmit={(e) => fix(e, key, { kind: 'category', actual: t.actualCategory })}>
							<label>Map Actual category “{t.actualCategory}” to
								<select name="category" required>
									{#each data.categories as c (c)}<option>{c}</option>{/each}
								</select>
							</label>
							<button style="flex:0 0 auto">Save</button>
						</form>
					{/if}
					{#if msg[key]}<p class={msg[key].startsWith('Saved') ? 'muted' : 'warn'}>{msg[key]}</p>{/if}
				</details>
			</li>
		{/each}
	</ul>
	<datalist id="merchants">{#each data.merchants as m (m)}<option value={m}></option>{/each}</datalist>
{/if}

<style>
	.txns {
		list-style: none;
		padding: 0;
	}
	.txns > li {
		padding: 0.6rem 0;
		border-bottom: 1px solid #8883;
	}
	.unclassified {
		border-left: 3px solid #d97706;
		padding-left: 0.5rem !important;
	}
	.fix {
		margin: 0.5rem 0;
		display: grid;
		gap: 0.4rem;
	}
</style>
