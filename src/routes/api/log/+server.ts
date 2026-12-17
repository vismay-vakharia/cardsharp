import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { rewardPools, tags } from '#lib/engine.ts';
import { actualConfigured, logPurchase } from '#lib/server/actual.ts';
import { config } from '#lib/server/state.ts';
import type { RequestHandler } from './$types';

const Body = z.object({
	card: z.string(),
	date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
	amount: z.number().positive(),
	merchant: z.string().default(''),
	payee: z.string().default(''),
	category: z.string().default(''),
	channel: z.string().default(''),
	offers: z.array(z.string()).default([]),
	note: z.string().default(''),
	used: z.object({ card: z.string(), units: z.number().positive() }).optional()
});

// JSON (not a form post) so CSRF origin checks don't need ORIGIN configured; JSON from other
// sites needs a CORS preflight that this server never grants.
export const POST: RequestHandler = async ({ request }) => {
	if (!actualConfigured()) error(503, 'Actual is not configured');
	const r = Body.safeParse(await request.json().catch(() => null));
	if (!r.success) error(400, z.prettifyError(r.error));
	const b = r.data;
	const cfg = config();
	const card = cfg.cards.find((c) => c.id === b.card);
	if (!card?.actual_account) error(400, 'unknown card, or card has no actual_account');
	if (b.merchant && !cfg.merchants.merchants[b.merchant]) error(400, `unknown merchant "${b.merchant}"`);
	const offerIds = new Set(cfg.offers.map((o) => o.id));
	if (b.offers.some((o) => !offerIds.has(o))) error(400, 'unknown offer');
	if (b.used && rewardPools(cfg.cards).get(b.used.card) !== b.used.card) error(400, 'points used: not a points card');

	const notes = [b.note.trim(), tags(card.id, b.merchant || null, b.channel || null, b.offers, b.used)].filter(Boolean).join(' ');
	try {
		await logPurchase(card.actual_account, {
			date: b.date,
			amount: b.amount,
			payee: b.payee.trim() || b.merchant || 'Unknown',
			category: b.category,
			notes
		});
	} catch (e) {
		error(502, `Actual: ${(e as Error).message}`);
	}
	return json({ ok: true });
};
