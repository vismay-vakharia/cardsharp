import { cardStatus, pointsEstimate, rewardPools } from '#lib/engine.ts';
import { getState } from '#lib/server/state.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	const { cfg, ctx, warnings, date, snapshots } = await getState();
	const pools = rewardPools(cfg.cards);
	const nameOf = (id: string) => cfg.cards.find((c) => c.id === id)?.name ?? id;
	return {
		date,
		warnings,
		cards: cfg.cards.map((c) => {
			const pool = pools.get(c.id);
			const snap = pool ? snapshots[pool] : undefined;
			return {
				...cardStatus(c, ctx, date),
				points: pool ? { pool, poolName: nameOf(pool), est: snap ? pointsEstimate(pool, ctx, snap) : null } : null
			};
		})
	};
};
