import { channelsOf, rank } from '#lib/engine.ts';
import { categoriesOf } from '#lib/schema.ts';
import { getState } from '#lib/server/state.ts';
import type { PageServerLoad } from './$types';

/** GET form, so a comparison is a shareable/bookmarkable URL. */
export const load: PageServerLoad = async ({ url }) => {
	const q = url.searchParams;
	const { cfg, ctx, warnings, date } = await getState(q.get('date') || undefined);
	const prices = q.getAll('p');
	const options = q
		.getAll('m')
		.map((m, i) => ({ merchant: m.trim() || null, price: Number(prices[i]) }))
		.filter((o) => o.price > 0);
	const form = {
		date,
		category: q.get('category') ?? '',
		channel: q.get('channel') ?? '',
		rows: [0, 1, 2].map((i) => ({ m: q.getAll('m')[i] ?? '', p: prices[i] ?? '' }))
	};
	const unknown = options.filter((o) => o.merchant && !cfg.merchants.merchants[o.merchant]).map((o) => o.merchant);
	const results = options.length
		? rank(cfg, ctx, options, { date, category: form.category, channel: form.channel }).map((o) => ({
				card: { id: o.card.id, name: o.card.name, kind: o.card.kind },
				merchant: o.merchant,
				price: o.price,
				billed: o.price - o.offers.filter((x) => x.mode === 'instant').reduce((s, x) => s + x.amount, 0),
				rewardValue: o.rewardValue,
				net: o.net,
				payBy: o.payBy,
				offers: o.offers.map((x) => x.id),
				lines: o.lines
			}))
		: [];
	const categories = categoriesOf(cfg.merchants).filter((c) => c !== 'card-bill');
	return {
		form,
		results,
		warnings,
		unknown,
		merchants: Object.keys(cfg.merchants.merchants),
		categories,
		channels: channelsOf(cfg)
	};
};
