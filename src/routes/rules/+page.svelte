<script lang="ts">
	import { beforeNavigate, goto } from '$app/navigation';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let text = $state('');
	let saved = $state(''); // last saved/loaded text, to know when there are unsaved changes
	let version = $state('');
	let status = $state('');
	let ok = $state(false);
	let busy = $state(false);
	let newId = $state('');
	const dirty = $derived(text !== saved);

	$effect.pre(() => {
		// reset the editor whenever another file is loaded
		text = saved = data.content;
		version = data.version;
		status = '';
	});

	beforeNavigate(({ cancel }) => {
		if (dirty && !confirm('Discard unsaved changes?')) cancel();
	});

	async function save() {
		busy = true;
		const res = await fetch('/api/rules', {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json' },
			body: JSON.stringify({ file: data.file, content: text, version })
		});
		const body = await res.json().catch(() => null);
		busy = false;
		ok = res.ok;
		if (res.ok) {
			version = body.version;
			saved = text;
			status = 'Saved ✓ (applies on the next page load)';
			if (data.version === 'new') await goto(`?file=${encodeURIComponent(data.file)}`, { invalidateAll: true });
		} else status = body?.message ?? res.statusText;
	}

	function tab(e: KeyboardEvent) {
		if (e.key !== 'Tab') return;
		e.preventDefault(); // YAML needs spaces, not focus changes
		const t = e.currentTarget as HTMLTextAreaElement;
		t.setRangeText('  ', t.selectionStart, t.selectionEnd, 'end');
		text = t.value;
	}
</script>

<h1>Rules</h1>
<div class="row">
	<select value={data.file} onchange={(e) => goto(`?file=${encodeURIComponent(e.currentTarget.value)}`)}>
		{#each data.files as f (f)}<option value={f}>{f}</option>{/each}
		{#if data.version === 'new'}<option value={data.file}>{data.file} (new)</option>{/if}
	</select>
	<form
		class="row"
		style="margin:0"
		onsubmit={(e) => {
			e.preventDefault();
			goto(`?new=${newId}`);
		}}
	>
		<input bind:value={newId} placeholder="new-card-id" pattern="[\w-]+" required />
		<button>New card</button>
	</form>
</div>

<textarea bind:value={text} onkeydown={tab} spellcheck="false" autocapitalize="off" autocomplete="off" rows="28"></textarea>

<p class="row" style="align-items:center">
	<button onclick={save} disabled={busy || (!dirty && data.version !== 'new')}>{busy ? 'Saving…' : 'Save'}</button>
	<small>Checked against all rule files before writing; nothing is saved if there's a problem.</small>
</p>
{#if status}<pre class={ok ? '' : 'warn'} role="status">{status}</pre>{/if}

<style>
	textarea {
		width: 100%;
		box-sizing: border-box;
		font: 0.85rem/1.4 ui-monospace, monospace;
		white-space: pre;
		overflow-wrap: normal;
		overflow-x: auto;
		tab-size: 2;
	}
</style>
