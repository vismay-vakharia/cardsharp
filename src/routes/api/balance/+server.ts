import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { rewardPools } from '#lib/engine.ts';
import { saveBalance } from '#lib/server/config.ts';
import { config } from '#lib/server/state.ts';
import type { RequestHandler } from './$types';

const Body = z.object({
	card: z.string(),
	points: z.number().min(0),
	as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
});

export const POST: RequestHandler = async ({ request }) => {
	const r = Body.safeParse(await request.json().catch(() => null));
	if (!r.success) error(400, z.prettifyError(r.error));
	if (rewardPools(config().cards).get(r.data.card) !== r.data.card) error(400, 'not a points card (or not its pool)');
	saveBalance(r.data.card, r.data.points, r.data.as_of);
	return json({ ok: true });
};
