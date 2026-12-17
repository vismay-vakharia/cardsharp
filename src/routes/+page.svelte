<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { daysBetween, inr, shortDate } from '#lib/engine.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const amt = (n: number, unit: string) => (unit === 'pts' ? `${Math.round(n)} pts` : inr(n));
	const num = (n: number) => Math.round(n).toLocaleString('en-IN');
	let saveError = $state('');

	async function saveBalance(e: SubmitEvent, card: string) {
		e.preventDefault();
		const form = new FormData(e.currentTarget as HTMLFormElement);
		const res = await fetch('/api/balance', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ card, points: Number(form.get('points')), as_of: form.get('as_of') })
		});
		saveError = res.ok ? '' : ((await res.json().catch(() => null))?.message ?? res.statusText);
		if (res.ok) await invalidateAll();
	}
</script>

<h1>Cards</h1>
{#each data.warnings as w (w)}<p class="warn">{w}</p>{/each}

{#each data.cards as s (s.card.id)}
	<section class="panel">
		<header>
			<h2>{s.card.name}</h2>
			<small>{s.card.kind} · {s.card.network}</small>
		</header>
		<p class="muted">
			{shortDate(s.cycle.start)} – {shortDate(s.cycle.end)}
			{#if s.card.kind === 'credit'}
				· statement in {daysBetween(data.date, s.cycle.end)}d · buy today, pay by <b>{shortDate(s.payBy)}</b>
			{/if}
		</p>
		<p>Spent this cycle: <strong>{inr(s.spend)}</strong></p>

		{#if s.limit?.limit}
			<div class="row">
				<span>Limit <small>{s.limit.sharedWith.length ? `shared with ${s.limit.sharedWith.join(', ')}` : ''}</small></span>
				<span style="text-align:right"><b>{inr(s.limit.available)}</b> available of {inr(s.limit.limit)}</span>
			</div>
			<meter min="0" max={s.limit.limit} value={s.limit.used} low={s.limit.limit * 0.5} high={s.limit.limit * 0.8} optimum="0"></meter>
		{:else if s.limit}
			<p>Account balance: <b>{inr(s.limit.available)}</b></p>
		{/if}

		{#if s.points && s.points.pool !== s.card.id}
			<p class="muted">Points: one pool with {s.points.poolName}</p>
		{:else if s.points}
			<p>
				Points:
				{#if s.points.est}
					<b>≈ {num(s.points.est.estimate)}</b>
					<small>
						({num(s.points.est.points)} on {shortDate(s.points.est.as_of)} + {num(s.points.est.earned)} earned − {num(s.points.est.used)} used)
					</small>
				{:else}<small>balance not set</small>{/if}
			</p>
			<details>
				<summary class="muted">Update points balance</summary>
				<form class="row" onsubmit={(e) => saveBalance(e, s.card.id)}>
					<input name="points" type="number" inputmode="numeric" min="0" step="any" required placeholder="balance from statement/app" />
					<input name="as_of" type="date" value={data.date} required />
					<button>Save</button>
				</form>
				{#if saveError}<p class="warn">{saveError}</p>{/if}
			</details>
		{/if}

		{#each s.caps as c (c.label)}
			<div class="row">
				<span>{c.label} <small>cap / {c.period.replace('_', ' ')}</small></span>
				<span style="text-align:right">
					<b>{amt(Math.max(0, c.amount - c.used), s.unit)}</b> left of {amt(c.amount, s.unit)}
				</span>
			</div>
			<meter min="0" max={c.amount} value={c.used} low={c.amount * 0.6} high={c.amount * 0.9} optimum="0"></meter>
		{/each}

		{#each s.milestones as m (m.name)}
			<div class="row">
				<span>🎯 {m.name} <small>by {shortDate(m.end)}</small></span>
				<span style="text-align:right">{inr(m.spend)} / {inr(m.target)}</span>
			</div>
			<progress max={m.target} value={Math.min(m.spend, m.target)}></progress>
		{/each}

		{#if s.unclassified.length}
			<details>
				<summary class="muted">{s.unclassified.length} unclassified this cycle (earning base rate)</summary>
				<ul>
					{#each s.unclassified as t, i (i)}<li>{t.date} · {t.payee || '(no payee)'} · {inr(t.amount)}</li>{/each}
				</ul>
				<small><a href="/txns?card={s.card.id}&only=unclassified">Classify them</a></small>
			</details>
		{/if}
	</section>
{/each}
