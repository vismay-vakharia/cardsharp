<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { inr, shortDate, type Sum } from '#lib/engine.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let saveError = $state('');
	let markError = $state('');

	const rs = (n: number) => inr(Math.round(n));
	const rate = (s: Sum) => (s.spend > 0 ? (100 * s.value) / s.spend : 0);
	const pct = (s: Sum) => (s.spend > 0 ? `${rate(s).toFixed(1)}%` : '–');
	const bin = (s: Sum) => [0.05, 1.5, 3, 6].filter((t) => rate(s) >= t).length; // 0 = nothing earned
	const bins = ['0%', 'under 1.5%', '1.5–3%', '3–6%', '6% and up'];
	const month = (k: string) =>
		new Date(k + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' });
	const href = (card: string, cat: string) =>
		`?${new URLSearchParams({ months: String(data.months), card, cat })}#detail`;
	const tip = (s: Sum) =>
		`${rs(s.value)} on ${rs(s.spend)} (${pct(s)}), ${s.n} transactions${s.lost >= 1 ? `; ${rs(s.lost)} lost to caps` : ''}`;

	const maxCard = $derived(Math.max(1, ...data.cards.map((c) => c.value + c.lost)));
	const maxMonth = $derived(Math.max(1, ...data.byMonth.map((m) => m.value)));
	const bonus = $derived(data.bonuses.reduce((s, b) => s + b.value, 0));

	type Check = (typeof data.checks)[number];
	const units = (c: Check, n: number) =>
		c.points ? `${Math.round(n).toLocaleString('en-IN')} pts` : inr(Math.round(n * 100) / 100);
	const compared = (c: Check) => c.cycles.filter((x) => x.bank !== null && !x.open && !x.partial);
	const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
	const close = (expected: number, bank: number) => Math.abs(expected - bank) <= Math.max(2, bank * 0.005);

	async function mark(id: string | undefined, reason: string) {
		const res = await fetch('/api/deliberate', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ id, reason })
		});
		markError = res.ok ? '' : ((await res.json().catch(() => null))?.message ?? res.statusText);
		if (res.ok) await invalidateAll();
	}

	async function save(e: SubmitEvent, card: string, cycle: string) {
		e.preventDefault();
		const form = new FormData(e.currentTarget as HTMLFormElement);
		const num = (k: string) => (form.get(k) === '' ? undefined : Number(form.get(k)));
		const res = await fetch('/api/received', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ card, cycle, earned: num('earned'), bonus: num('bonus') })
		});
		saveError = res.ok ? '' : ((await res.json().catch(() => null))?.message ?? res.statusText);
		if (res.ok) await invalidateAll();
	}
</script>

{#snippet table(head: string, rows: (Sum & { key: string })[])}
	<div class="scroll">
		<table>
			<thead><tr><th>{head}</th><th>Spend</th><th>Reward</th><th>Rate</th><th>Lost to cap</th></tr></thead>
			<tbody>
				{#each rows as r (r.key)}
					<tr>
						<td>{r.key} <small>×{r.n}</small></td>
						<td>{rs(r.spend)}</td>
						<td><b>{inr(Math.round(r.value * 100) / 100)}</b></td>
						<td>{pct(r)}</td>
						<td>{r.lost >= 1 ? rs(r.lost) : ''}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{/snippet}

<div class="viz">
	<h1>Rewards</h1>
	{#each data.warnings as w (w)}<p class="warn">{w}</p>{/each}

	<form method="get" class="row" onchange={(e) => e.currentTarget.requestSubmit()}>
		<select name="months" value={String(data.months)} aria-label="Period">
			<option value="0">All history</option>
			<option value="12">Last 12 months</option>
			<option value="6">Last 6 months</option>
			<option value="3">Last 3 months</option>
			<option value="1">This month</option>
		</select>
		<noscript><button>Show</button></noscript>
	</form>

	<section class="panel tiles">
		<div>
			<small>Earned on spend</small>
			<strong>{rs(data.total.value)}</strong>
			<small>{pct(data.total)} of {rs(data.total.spend)}</small>
		</div>
		<div>
			<small>Missed by card choice</small>
			<strong>{rs(data.better.gain)}</strong>
			<small><a href="#better">if the best card had been used each time</a></small>
		</div>
		<div>
			<small>Lost to full caps</small>
			<strong>{rs(data.total.lost)}</strong>
			<small><a href="#caps">if the caps didn't exist</a></small>
		</div>
		<div>
			<small>One-off bonuses</small>
			<strong>{rs(bonus)}</strong>
			<small>{data.bonuses.map((b) => `${b.card} ${rs(b.value)}`).join(', ') || 'none recorded'}</small>
		</div>
	</section>
	<p class="muted">
		{shortDate(data.from)} to {shortDate(data.date)}, worked out from your card rules with points at their ₹ value.
		Milestone rewards and fees aren't included.
		{#if data.bills.spend}
			Card bills paid by debit card are left out of these totals; they earned another {rs(data.bills.value)}.
		{/if}
	</p>

	<section class="panel">
		<header><h2>By card</h2></header>
		<p class="legend">
			<span><i class="earned"></i>earned</span><span><i class="lost"></i>lost to a full cap</span>
		</p>
		{#each data.cards as c (c.key)}
			<a class="bar" href={href(c.key, '')} title={tip(c)}>
				<span class="label"><b>{c.name}</b><span>{rs(c.value)} <small>{pct(c)} of {rs(c.spend)}</small></span></span>
				<span class="track">
					<span class="earned" style:width="{(100 * Math.max(0, c.value)) / maxCard}%"></span>
					{#if c.lost >= 1}<span class="lost" style:width="{(100 * c.lost) / maxCard}%"></span>{/if}
				</span>
			</a>
		{/each}
	</section>

	<section class="panel">
		<header><h2>Category by card</h2></header>
		<p class="muted">₹ earned, and the rate on what you spent. Select a cell, card or category for the detail.</p>
		<p class="legend">{#each bins as b, i (b)}<span><i class="b{i}"></i>{b}</span>{/each}</p>
		<div class="scroll">
			<table class="heat">
				<thead>
					<tr>
						<th></th>
						{#each data.cards as c (c.key)}<th><a href={href(c.key, '')}>{c.name}</a></th>{/each}
					</tr>
				</thead>
				<tbody>
					{#each data.categories as k (k.key)}
						<tr>
							<th><a href={href('', k.key)}>{k.key}</a><br /><small>{rs(k.value)} · {pct(k)}</small></th>
							{#each data.cards as c (c.key)}
								{const s = $derived(data.cells[`${c.key}|${k.key}`])}
								<td>
									{#if s}
										<a class="b{bin(s)}" href={href(c.key, k.key)} title={tip(s)}>
											<b>{rs(s.value)}</b><span>{pct(s)}</span>
										</a>
									{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>

	{#if data.detail}
		<section class="panel" id="detail">
			<header>
				<h2>{data.detail.title}</h2>
				<small><a href="?months={data.months}">Close</a></small>
			</header>
			<p>{tip(data.detail.total)}</p>
			{@render table('Rule that applied', data.detail.rules)}
			{@render table('Where', data.detail.payees)}
		</section>
	{/if}

	<section class="panel" id="better">
		<header><h2>A better card was available</h2></header>
		<p class="muted">
			Every purchase replayed on the card that would have given the most at that moment, after fees such as forex markup.
			Caps fill up as purchases move, so this total was achievable: <b>{rs(data.better.gain)}</b> more. UPI stays on RuPay
			cards, and cards count only from their first entry in Actual. Milestones, fee waivers and credit limits are ignored.
		</p>
		{#if data.better.moved.length}
			<div class="scroll">
				<table>
					<thead><tr><th>Category</th><th>You used</th><th>Better</th><th>Spend</th><th>Missed</th></tr></thead>
					<tbody>
						{#each data.better.moved as h (`${h.category}|${h.from}|${h.to}`)}
							<tr>
								<td>{h.category} <small>×{h.n}</small></td>
								<td>{h.from}</td>
								<td><b>{h.to}</b></td>
								<td>{rs(h.spend)}</td>
								<td><b>{rs(h.gain)}</b></td>
							</tr>
						{/each}
						{#if Math.abs(data.better.rest) >= 1}
							<tr>
								<td colspan="4">Small differences, and caps used differently after those moves</td>
								<td><b>{rs(data.better.rest)}</b></td>
							</tr>
						{/if}
					</tbody>
				</table>
			</div>
			<details>
				<summary>Biggest single purchases</summary>
				<ul>
					{#each data.better.top as b, i (b.id ?? i)}
						<li>
							{shortDate(b.date)} · {b.payee} · {rs(b.amount)}<br />
							<small>{b.from} gave {rs(b.value)}, {b.to} would have given {rs(b.bestValue)}: <b>{rs(b.gain)} missed</b></small>
							{#if b.id}
								<details>
									<summary class="muted">It was deliberate</summary>
									<form
										class="row"
										onsubmit={(e) => {
											e.preventDefault();
											mark(b.id, String(new FormData(e.currentTarget).get('reason')));
										}}
									>
										<input name="reason" required maxlength="200" placeholder="why, e.g. bank offer" aria-label="Reason" />
										<button style="flex:0 0 auto">Save</button>
									</form>
								</details>
							{/if}
						</li>
					{/each}
				</ul>
			</details>
		{:else}<p>None: every purchase was on its best card.</p>{/if}
		{#if data.better.deliberate.length}
			<details>
				<summary>{data.better.deliberate.length} chosen on purpose, not counted</summary>
				<ul>
					{#each data.better.deliberate as b (b.id)}
						<li>
							{shortDate(b.date)} · {b.payee} · {rs(b.amount)} on {b.from}<br />
							<small>{b.reason} · <button class="link" onclick={() => mark(b.id, '')}>Count it again</button></small>
						</li>
					{/each}
				</ul>
			</details>
		{/if}
		{#if markError}<p class="warn">{markError}</p>{/if}
	</section>

	<section class="panel" id="caps">
		<header><h2>Caps that filled up</h2></header>
		{#if data.caps.length}
			<p class="muted">What the spend past each cap would have earned without it. Another card recovers only part of this.</p>
			<div class="scroll">
				<table>
					<thead><tr><th>Period</th><th>Card</th><th>Cap</th><th>Full on</th><th>Spend past it</th><th>Lost</th></tr></thead>
					<tbody>
						{#each data.caps as h, i (i)}
							<tr>
								<td>{shortDate(h.start)} – {shortDate(h.end)} {h.end.slice(0, 4)}</td>
								<td>{h.name}<br /><small>{h.rules.join(' + ')}</small></td>
								<td>{h.points ? `${h.cap.toLocaleString('en-IN')} pts` : inr(h.cap)}</td>
								<td>{shortDate(h.since)}</td>
								<td>{rs(h.spend)}</td>
								<td><b>{rs(h.lost * h.perUnit)}</b></td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}<p class="muted">No cap filled up in this period.</p>{/if}
	</section>

	<section class="panel">
		<header><h2>Earned by month</h2></header>
		<div class="months">
			{#each data.byMonth as m (m.key)}
				<div title="{m.key}: {tip(m)}">
					<small>{rs(m.value)}</small>
					<span class="earned" style:height="{(100 * Math.max(0, m.value)) / maxMonth}px"></span>
					<small>{month(m.key)}</small>
				</div>
			{/each}
		</div>
	</section>

	<h2 style="margin-top:1.5rem">Check against the bank</h2>
	<p class="muted">
		Cashback credited to the card is read from Actual. For coins, points and Amazon Pay balance, type the amount
		earned from each statement: coins you spent don't matter here, so no coin history is needed.
	</p>
	{#if saveError}<p class="warn">{saveError}</p>{/if}
	{#each data.checks as c (c.id)}
		{const done = $derived(compared(c))}
		<details class="panel">
			<summary>
				<b>{c.name}</b>
				{#if done.length}
					{const exp = $derived(sum(done.map((x) => x.expected)))}
					{const got = $derived(sum(done.map((x) => x.bank ?? 0)))}
					<small>
						{close(exp, got) ? '✓' : '⚠'}
						{units(c, got)} received, {units(c, exp)} expected over {done.length} cycle{done.length > 1 ? 's' : ''}
					</small>
				{:else}<small>not checked yet</small>{/if}
				{#if c.cycles.some((x) => x.elsewhere)}
					<br /><small>+ about {units(c, sum(c.cycles.map((x) => x.elsewhere)))} more credited outside the statement, not checked</small>
				{/if}
			</summary>
			<div class="scroll">
				<table>
					<thead><tr><th>Cycle</th><th>Expected</th><th>Bank gave</th><th>Difference</th><th></th></tr></thead>
					<tbody>
						{#each c.cycles as x (x.end)}
							<tr>
								<td>{shortDate(x.start)} – {shortDate(x.end)} {x.end.slice(0, 4)}</td>
								<td>
									{units(c, x.expected)}
									{#if x.elsewhere >= 0.5}<br /><small>+ {units(c, x.elsewhere)} elsewhere</small>{/if}
								</td>
								<td>
									{x.bank === null ? '–' : units(c, x.bank)}
									{#if x.bonus}<br /><small>+ {units(c, x.bonus)} one-off</small>{/if}
								</td>
								<td>
									{#if x.open}<small>cycle still open</small>
									{:else if x.partial}<small>history starts mid-cycle</small>
									{:else if x.bank === null}<small>–</small>
									{:else if close(x.expected, x.bank)}✓
									{:else}⚠ {x.bank > x.expected ? '+' : '−'}{units(c, Math.abs(x.bank - x.expected))}{/if}
								</td>
								<td>
									{#if !x.open}
										<details>
											<summary class="muted">Enter</summary>
											<form class="enter" onsubmit={(e) => save(e, c.id, x.end)}>
												<label>Earned <input name="earned" type="number" min="0" step="any" inputmode="decimal" /></label>
												<label>One-off bonus <input name="bonus" type="number" min="0" step="any" inputmode="decimal" /></label>
												<button>Save</button>
											</form>
										</details>
									{/if}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</details>
	{/each}
</div>

<style>
	.viz {
		--b0: #dedede;
		--b1: #cce3fd;
		--b2: #9dc8f7;
		--b3: #6aabf1;
		--b4: #338ced;
		--ink: #191919;
		--earned: #257de0;
		--lost: #b6d5f8;
	}
	@media (prefers-color-scheme: dark) {
		.viz {
			--b0: #383838;
			--b1: #0e3d7e;
			--b2: #0f4a96;
			--b3: #1757ac;
			--b4: #2370cd;
			--ink: #ffffff;
			--earned: #338ced;
			--lost: #0f4a96;
		}
	}
	.tiles {
		display: flex;
		flex-wrap: wrap;
		gap: 1rem;
	}
	.tiles > div {
		flex: 1 1 9rem;
		display: grid;
		align-content: start;
	}
	.tiles strong {
		font-size: 1.6rem;
	}
	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem 0.9rem;
		font-size: 0.8rem;
	}
	.legend i {
		display: inline-block;
		width: 0.8rem;
		height: 0.8rem;
		border-radius: 3px;
		margin-right: 0.3rem;
		vertical-align: -0.1rem;
	}
	.earned {
		background: var(--earned);
	}
	.lost {
		background: var(--lost);
	}
	.b0 {
		background: var(--b0);
	}
	.b1 {
		background: var(--b1);
	}
	.b2 {
		background: var(--b2);
	}
	.b3 {
		background: var(--b3);
	}
	.b4 {
		background: var(--b4);
	}
	.bar {
		display: block;
		color: inherit;
		text-decoration: none;
		padding: 0.35rem 0;
	}
	.bar .label {
		display: flex;
		justify-content: space-between;
		gap: 1rem;
	}
	.track {
		display: flex;
		gap: 2px;
		height: 0.7rem;
	}
	.track > :last-child {
		border-radius: 0 4px 4px 0;
	}
	.scroll {
		overflow-x: auto;
	}
	table {
		border-collapse: collapse;
		width: 100%;
		font-size: 0.85rem;
		font-variant-numeric: tabular-nums;
		margin: 0.5rem 0;
	}
	th {
		text-align: left;
		font-weight: 600;
	}
	td,
	thead th {
		padding: 0.3rem 0.4rem;
		vertical-align: top;
	}
	td:not(:first-child),
	thead th:not(:first-child) {
		text-align: right;
	}
	tbody tr {
		border-top: 1px solid var(--line);
	}
	.heat {
		border-collapse: separate;
		border-spacing: 2px;
		font-size: 0.78rem;
	}
	.heat th {
		min-width: 3.4rem;
		padding-inline: 0.1rem;
	}
	.heat tbody th {
		position: sticky;
		left: 0;
		background: color-mix(in srgb, CanvasText 4%, Canvas); /* --panel, but opaque */
		padding-right: 0.4rem;
	}
	.heat thead th {
		vertical-align: bottom;
	}
	.heat td {
		padding: 0;
		text-align: center;
	}
	.heat td a {
		display: grid;
		padding: 0.35rem 0.2rem;
		border-radius: 4px;
		color: var(--ink);
		text-decoration: none;
	}
	.months {
		display: flex;
		align-items: flex-end;
		gap: 0.4rem;
		overflow-x: auto;
		padding-top: 0.5rem;
	}
	.months > div {
		flex: 1 1 2.6rem;
		display: grid;
		justify-items: center;
	}
	.months span {
		width: 1.4rem;
		min-height: 1px;
		border-radius: 4px 4px 0 0;
	}
	.link {
		padding: 0;
		background: none;
		color: var(--accent);
		text-decoration: underline;
	}
	.enter {
		display: grid;
		gap: 0.3rem;
		min-width: 8rem;
		text-align: left;
	}
</style>
