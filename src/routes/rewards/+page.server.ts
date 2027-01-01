import { betterCards, cycleCheck, rewardRows, sumBy } from '#lib/engine.ts';
import { readDeliberate } from '#lib/server/config.ts';
import { getState } from '#lib/server/state.ts';
import type { PageServerLoad } from './$types';

const BEGINNING = '2000-01-01'; // all of Actual's history

/** GET form: months (calendar months including this one; 0 = all), card and cat (drill-down). */
export const load: PageServerLoad = async ({ url }) => {
	const { cfg, ctx, date, warnings, credits, received, opened } = await getState(undefined, BEGINNING);
	const q = url.searchParams;
	const months = [1, 3, 6, 12].find((m) => String(m) === q.get('months')) ?? 0;
	const [y, m] = date.split('-').map(Number);
	const start = months ? new Date(Date.UTC(y, m - months, 1)).toISOString().slice(0, 10) : BEGINNING;

	const every = rewardRows(cfg.cards, ctx, { start: BEGINNING, end: date });
	const rows = every.filter((r) => r.date >= start);
	const nameOf = (id: string) => cfg.cards.find((c) => c.id === id)?.name ?? id;
	// Paying a card bill with a debit card isn't new spend: kept out of the totals.
	const isBill = (r: { category: string }) => r.category === 'card-bill';
	const total = (rs: typeof rows) => sumBy(rs, () => 'all')[0] ?? { spend: 0, value: 0, lost: 0, n: 0 };

	const checks = cfg.cards
		.filter((c) => every.some((r) => r.card === c.id)) // leaves out the second card of a shared account
		.map((c) => ({
			id: c.id,
			name: c.name,
			points: c.reward.type === 'points',
			perUnit: c.reward.type === 'points' ? c.reward.value_per_point : 1,
			cycles: cycleCheck(c, ctx, date, credits[c.id], received[c.id])
		}));
	const bonuses = checks.flatMap((c) =>
		c.cycles.filter((x) => x.bonus && x.end >= start).map((x) => ({ card: c.name, value: x.bonus * c.perUnit }))
	);

	// Caps that filled up, and what the best card would have given instead.
	const caps = checks.flatMap((c) =>
		ctx.cards
			.get(c.id)!
			.capsHit.filter((h) => h.end >= start)
			.map((h) => ({ ...h, name: c.name, points: c.points, perUnit: c.perUnit }))
	);
	const deliberate = readDeliberate();
	const better = betterCards(cfg, ctx, opened, deliberate)
		.filter((b) => b.date >= start)
		.map((b) => ({ ...b, gain: b.bestValue - b.value }));
	const gain = better.reduce((s, b) => s + b.gain, 0);
	const habits = new Map<string, { category: string; from: string; to: string; n: number; spend: number; gain: number }>();
	for (const b of better) {
		if (b.best === b.card) continue;
		const k = `${b.category}|${b.card}|${b.best}`;
		const h = habits.get(k) ?? { category: b.category, from: nameOf(b.card), to: nameOf(b.best), n: 0, spend: 0, gain: 0 };
		h.n++;
		h.spend += b.amount;
		h.gain += b.gain;
		habits.set(k, h);
	}
	const moved = [...habits.values()].filter((h) => h.gain >= 10).sort((a, b) => b.gain - a.gain);

	const card = cfg.cards.find((c) => c.id === q.get('card'))?.id ?? '';
	const cat = rows.some((r) => r.category === q.get('cat')) ? q.get('cat')! : '';
	const picked = rows.filter((r) => (!card || r.card === card) && (!cat || r.category === cat));
	const withCard = (r: { card: string }, s: string) => (card ? s : `${nameOf(r.card)}: ${s}`);

	return {
		warnings,
		months,
		from: rows.reduce((a, r) => (r.date < a ? r.date : a), date),
		date,
		total: total(rows.filter((r) => !isBill(r))),
		bills: total(rows.filter(isBill)),
		bonuses,
		cards: sumBy(rows, (r) => r.card).map((s) => ({ ...s, name: nameOf(s.key) })),
		categories: sumBy(rows, (r) => r.category),
		cells: Object.fromEntries(sumBy(rows, (r) => `${r.card}|${r.category}`).map((s) => [s.key, s])),
		byMonth: sumBy(rows, (r) => r.date.slice(0, 7)).sort((a, b) => a.key.localeCompare(b.key)),
		checks,
		caps: caps.sort((a, b) => b.start.localeCompare(a.start) || b.lost * b.perUnit - a.lost * a.perUnit),
		better: {
			gain,
			moved,
			rest: gain - moved.reduce((s, h) => s + h.gain, 0), // small ones, and caps used differently after the moves
			deliberate: better
				.filter((b) => b.id && deliberate[b.id])
				.map((b) => ({ ...b, from: nameOf(b.card), reason: deliberate[b.id!] })),
			top: better
				.filter((b) => b.best !== b.card && b.gain >= 1)
				.sort((a, b) => b.gain - a.gain)
				.slice(0, 20)
				.map((b) => ({ ...b, from: nameOf(b.card), to: nameOf(b.best) }))
		},
		detail:
			card || cat
				? {
						card,
						cat,
						title: [card && nameOf(card), cat].filter(Boolean).join(' · '),
						total: total(picked),
						rules: sumBy(picked, (r) => withCard(r, r.rule)),
						payees: sumBy(picked, (r) => withCard(r, r.payee)).sort((a, b) => b.spend - a.spend)
					}
				: null
	};
};
