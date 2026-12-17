import { planRedemption, pointsEstimate } from '#lib/engine.ts';
import { getState } from '#lib/server/state.ts';
import type { PageServerLoad } from './$types';

/** GET form: b.<id> = points balance, k.<id> = planned purchase ₹, use.<id> = options to consider. */
export const load: PageServerLoad = async ({ url }) => {
	const { cfg, ctx, snapshots } = await getState();
	const q = url.searchParams;
	// Cards on one rewards pool (dual cards sharing an Actual account) are planned once.
	const groups = new Map<string, typeof cfg.cards>();
	for (const c of cfg.cards)
		if (c.reward.type === 'points' && c.reward.redemptions) {
			const key = c.actual_account ?? c.id;
			groups.set(key, [...(groups.get(key) ?? []), c]);
		}

	return {
		cards: [...groups.values()].map((cs) => {
			const card = cs[0];
			const names = Object.keys((card.reward.type === 'points' && card.reward.redemptions) || {});
			const submitted = q.has(`b.${card.id}`);
			const snap = snapshots[card.id];
			const estimate = snap ? Math.floor(pointsEstimate(card.id, ctx, snap).estimate) : 0;
			const balance = submitted ? Number(q.get(`b.${card.id}`)) || 0 : estimate; // pre-fill from the dashboard estimate
			const booking = q.get(`k.${card.id}`) ? Number(q.get(`k.${card.id}`)) : undefined;
			const use = submitted ? q.getAll(`use.${card.id}`) : names;
			return {
				id: card.id,
				name: cs.map((c) => c.name).join(' / '),
				valuePerPoint: card.reward.type === 'points' ? card.reward.value_per_point : 1,
				names,
				balance,
				booking,
				use,
				result: balance > 0 ? planRedemption(card, balance, booking, names.filter((n) => !use.includes(n))) : null
			};
		})
	};
};
