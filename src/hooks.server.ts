import { createHash, timingSafeEqual } from 'node:crypto';
import type { Handle } from '@sveltejs/kit/hooks';
import '#lib/server/config.ts'; // loads .env in dev before APP_PASSWORD is read

const password = process.env.APP_PASSWORD;
const digest = (s: string) => createHash('sha256').update(s).digest();

// The app holds Actual credentials and can write to your budget, so gate it when APP_PASSWORD is set.
export const handle: Handle = async ({ event, resolve }) => {
	if (password) {
		const header = event.request.headers.get('authorization') ?? '';
		const given = Buffer.from(header.replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':');
		if (!timingSafeEqual(digest(given), digest(password)))
			return new Response('Login required', {
				status: 401,
				headers: { 'WWW-Authenticate': 'Basic realm="cardsharp"' }
			});
	}
	return resolve(event);
};
