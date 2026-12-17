<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	// svelte-ignore state_referenced_locally
	let f = $state({ ...data.prefill, payee: '', category: '', note: '', usedPoints: '', usedFrom: '' });
	let status = $state('');
	let busy = $state(false);
	// points/coins spent on this purchase come from the chosen pool; default: the card's own
	const usedFrom = $derived(f.usedFrom || data.cards.find((c) => c.id === f.card)?.pool || data.pointsCards[0]?.id || '');

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		status = '';
		const res = await fetch('/api/log', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({
				...f,
				amount: Number(f.amount),
				used: Number(f.usedPoints) > 0 ? { card: usedFrom, units: Number(f.usedPoints) } : undefined
			})
		});
		busy = false;
		if (res.ok) {
			status = `Logged ₹${f.amount} to Actual ✓`;
			f = { ...f, amount: '', payee: '', note: '', offers: [], usedPoints: '', usedFrom: '' };
		} else status = (await res.json().catch(() => null))?.message ?? res.statusText;
	}
</script>

<h1>Log a card purchase</h1>
<p class="muted">
	Writes the purchase into the card's Actual account right away, so caps stay current. When the bank statement is imported
	later, Actual matches it to this entry.
</p>
{#if data.warning}<p class="warn">{data.warning}</p>{/if}

<form class="panel" onsubmit={submit}>
	<div class="row">
		<label>Card
			<select bind:value={f.card} required>
				<option value="" disabled>choose…</option>
				{#each data.cards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
			</select>
		</label>
		<label>Amount ₹ <input type="number" inputmode="decimal" min="0.01" step="0.01" bind:value={f.amount} required /></label>
	</div>
	<div class="row">
		<label>Shop
			<select bind:value={f.merchant}>
				<option value="">(none)</option>
				{#each data.merchants as m (m)}<option value={m}>{m}</option>{/each}
			</select>
		</label>
		<label>Payee <input bind:value={f.payee} placeholder={f.merchant || 'who you paid'} /></label>
	</div>
	<div class="row">
		<label>Actual category
			<select bind:value={f.category}>
				<option value="">(let Actual rules decide)</option>
				{#each data.categories as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
			</select>
		</label>
		<label>Channel
			<select bind:value={f.channel}>
				<option value="">shop default</option>
				{#each data.channels as c (c)}<option value={c}>{c}</option>{/each}
			</select>
		</label>
		<label>Date <input type="date" bind:value={f.date} required /></label>
	</div>
	{#if data.offers.length}
		<label>Offers used <small>(counts toward each offer's usage limit)</small>
			<select multiple bind:value={f.offers}>
				{#each data.offers as o (o)}<option value={o}>{o}</option>{/each}
			</select>
		</label>
	{/if}
	{#if data.pointsCards.length}
		<div class="row">
			<label>Points/coins used <small>(paid part with rewards? amount = what the card paid)</small>
				<input type="number" inputmode="decimal" min="0" step="any" bind:value={f.usedPoints} placeholder="0" />
			</label>
			<label>…from
				<select value={usedFrom} onchange={(e) => (f.usedFrom = e.currentTarget.value)}>
					{#each data.pointsCards as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
				</select>
			</label>
		</div>
	{/if}
	<label>Note <input bind:value={f.note} placeholder="what was it?" /></label>
	<p><button disabled={busy || !!data.warning}>{busy ? 'Saving…' : 'Log to Actual'}</button></p>
	{#if status}<p role="status">{status}</p>{/if}
</form>
