import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { applyFix, ConfigError, ConflictError } from '#lib/server/config.ts';
import type { RequestHandler } from './$types';

const name = z.string().regex(/^[\w-]+$/, 'letters, digits, - or _ only');
const Body = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('category'), actual: z.string().min(1), category: name }),
	z.object({
		kind: z.literal('merchant'),
		merchant: name.transform((s) => s.toLowerCase()),
		payee: z.string().min(1),
		category: name.optional(),
		channel: name.optional()
	})
]);

export const POST: RequestHandler = async ({ request }) => {
	const r = Body.safeParse(await request.json().catch(() => null));
	if (!r.success) error(400, z.prettifyError(r.error));
	try {
		applyFix(r.data);
		return json({ ok: true });
	} catch (e) {
		if (e instanceof ConflictError) error(409, 'merchants.yaml changed meanwhile; try again');
		if (e instanceof ConfigError) error(422, e.message);
		throw e;
	}
};
