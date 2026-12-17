import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { ConfigError, ConflictError, saveRule } from '#lib/server/config.ts';
import type { RequestHandler } from './$types';

const Body = z.object({ file: z.string(), content: z.string().max(200_000), version: z.string() });

export const POST: RequestHandler = async ({ request }) => {
	const r = Body.safeParse(await request.json().catch(() => null));
	if (!r.success) error(400, z.prettifyError(r.error));
	try {
		return json({ version: saveRule(r.data.file, r.data.content, r.data.version) });
	} catch (e) {
		if (e instanceof ConflictError) error(409, e.message);
		if (e instanceof ConfigError) error(422, e.message);
		throw e;
	}
};
