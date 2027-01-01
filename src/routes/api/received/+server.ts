import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { periodRange } from '#lib/engine.ts';
import { saveReceived } from '#lib/server/config.ts';
import { config } from '#lib/server/state.ts';
import type { RequestHandler } from './$types';

const Body = z.object({
	card: z.string(),
	cycle: z.iso.date(), // the cycle's last day
	earned: z.number().min(0).optional(),
	bonus: z.number().min(0).optional()
});

export const POST: RequestHandler = async ({ request }) => {
	const r = Body.safeParse(await request.json().catch(() => null));
	if (!r.success) error(400, z.prettifyError(r.error));
	const { card: id, cycle, earned, bonus } = r.data;
	const card = config().cards.find((c) => c.id === id);
	if (!card) error(400, `unknown card ${id}`);
	if (periodRange(card, 'statement', cycle).end !== cycle) error(400, `${cycle} isn't the end of a ${card.name} cycle`);
	saveReceived(id, cycle, { earned, bonus });
	return json({ ok: true });
};
