import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { saveDeliberate } from '#lib/server/config.ts';
import type { RequestHandler } from './$types';

const Body = z.object({ id: z.string().regex(/^[\w-]+$/), reason: z.string().trim().max(200) }); // empty reason = undo

export const POST: RequestHandler = async ({ request }) => {
	const r = Body.safeParse(await request.json().catch(() => null));
	if (!r.success) error(400, z.prettifyError(r.error));
	saveDeliberate(r.data.id, r.data.reason);
	return json({ ok: true });
};
