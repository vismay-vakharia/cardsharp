import { addDays, belongsTo, channelsOf, periodRange } from '#lib/engine.ts';
import { categoriesOf } from '#lib/schema.ts';
import { getState } from '#lib/server/state.ts';
import type { PageServerLoad } from './$types';

/** GET form: card, back (statement cycles ago), only=unclassified, match (try another actual_match). */
export const load: PageServerLoad = async ({ url }) => {
	const { cfg, ctx, date, warnings, skipped, credits } = await getState();
	const q = url.searchParams;
	const cards = cfg.cards.filter((c) => c.actual_account);
	const card = cards.find((c) => c.id === q.get('card')) ?? cards[0];
	const base = { warnings, cards: cards.map((c) => ({ id: c.id, name: c.name })) };
	if (!card) return { ...base, card: null };

	const back = Math.min(12, Math.max(0, Math.floor(Number(q.get('back'))) || 0));
	let cycle = periodRange(card, 'statement', date);
	for (let i = 0; i < back; i++) cycle = periodRange(card, 'statement', addDays(cycle.start, -1));
	const next = periodRange(card, 'statement', addDays(cycle.end, 1));
	const within = (r: { start: string; end: string }) => (t: { date: string }) => t.date >= r.start && t.date <= r.end;

	const st = ctx.cards.get(card.id) ?? { txns: [], earned: [], offStatement: [], rules: [] };
	const all = st.txns
		.map((t, i) => ({ ...t, units: st.earned[i], off: st.offStatement[i], rules: st.rules[i] }))
		.filter(within(cycle))
		.reverse();
	const unclassified = (t: { merchant: string | null; category: string }) => !t.merchant && t.category === 'other';
	const only = q.get('only') === 'unclassified';

	// Debit card on a savings account: what its actual_match leaves out, and what a different pattern would catch.
	let match = null;
	if (card.actual_match) {
		const pattern = q.get('match') ?? card.actual_match;
		let error = '';
		try {
			new RegExp(pattern);
		} catch (e) {
			error = (e as Error).message;
		}
		const test = (t: { payee: string; raw?: string }) =>
			!error && belongsTo({ ...card, actual_match: pattern }, { payee: t.payee, importedPayee: t.raw });
		const left = (skipped[card.id] ?? []).filter(within(cycle)).reverse();
		match = {
			pattern,
			saved: card.actual_match,
			error,
			left: left.map((t) => ({ ...t, wouldCount: test(t) })),
			wouldDrop: pattern === card.actual_match ? [] : all.filter((t) => !test(t))
		};
	}

	const points = card.reward.type === 'points';
	const perUnit = card.reward.type === 'points' ? card.reward.value_per_point : 1;
	return {
		...base,
		card: { id: card.id, name: card.name, points, perUnit },
		back,
		only,
		cycle,
		date,
		spend: all.reduce((s, t) => s + t.amount, 0),
		units: all.reduce((s, t) => s + t.units, 0),
		offStatement: all.reduce((s, t) => s + t.off, 0),
		unclassifiedCount: all.filter(unclassified).length,
		rows: (only ? all.filter(unclassified) : all).map((t) => ({ ...t, unclassified: unclassified(t) })),
		// Cashback is usually credited in the next statement cycle.
		credited: next.start <= date ? (credits[card.id] ?? []).filter(within(next)) : null,
		match,
		merchants: Object.keys(cfg.merchants.merchants).sort(),
		mapped: Object.keys(cfg.merchants.categories_from_actual),
		categories: categoriesOf(cfg.merchants),
		channels: channelsOf(cfg)
	};
};
