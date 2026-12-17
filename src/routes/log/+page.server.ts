import { channelsOf, rewardPools, today } from '#lib/engine.ts';
import { actualConfigured, listCategories } from '#lib/server/actual.ts';
import { config } from '#lib/server/state.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ url }) => {
	const cfg = config();
	const pools = rewardPools(cfg.cards);
	const q = url.searchParams;
	let categories: { id: string; name: string }[] = [];
	let warning = actualConfigured() ? '' : 'Actual is not configured, so purchases cannot be logged.';
	if (!warning)
		categories = await listCategories().catch((e) => {
			warning = `Could not read Actual: ${(e as Error).message}`;
			return [];
		});
	return {
		warning,
		categories,
		cards: cfg.cards.filter((c) => c.actual_account).map((c) => ({ id: c.id, name: c.name, pool: pools.get(c.id) ?? '' })),
		pointsCards: [...new Set(pools.values())].map((id) => ({ id, name: cfg.cards.find((c) => c.id === id)!.name })),
		merchants: Object.keys(cfg.merchants.merchants),
		offers: cfg.offers.map((o) => o.id),
		channels: channelsOf(cfg),
		prefill: {
			card: q.get('card') ?? '',
			amount: q.get('amount') ?? '',
			merchant: q.get('merchant') ?? '',
			channel: q.get('channel') ?? '',
			offers: q.getAll('offer'),
			date: today()
		}
	};
};
