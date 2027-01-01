import { error } from '@sveltejs/kit';
import { addDays, buildCtx, periodRange, today, type Txn } from '../engine';
import { Period } from '../schema';
import { actualConfigured, loadTransactions } from './actual';
import { ConfigError, loadConfig, readBalances, readReceived } from './config';

export function config() {
	try {
		return loadConfig();
	} catch (e) {
		if (e instanceof ConfigError) error(500, `Rule files have problems:\n\n${e.message}`);
		throw e;
	}
}

/**
 * Rules + Actual transactions replayed into cap/milestone state, plus limits, points snapshots and received rewards.
 * `from` loads more history than the active periods need.
 */
export async function getState(date = today(), from = date) {
	const cfg = config();
	let snapshots: ReturnType<typeof readBalances> = {};
	let received: ReturnType<typeof readReceived> = {};
	try {
		snapshots = readBalances();
		received = readReceived();
	} catch (e) {
		if (e instanceof ConfigError) error(500, e.message);
		throw e;
	}
	const warnings: string[] = [];
	let txns: Record<string, Txn[]> = {};
	let balances: Record<string, number> = {};
	let extra: Pick<Awaited<ReturnType<typeof loadTransactions>>, 'skipped' | 'credits' | 'opened'> = { skipped: {}, credits: {}, opened: {} };
	if (!actualConfigured()) warnings.push('Actual is not configured: caps and milestones assume no spend so far.');
	else {
		// Longest period in use is a year at most; fetch from the earliest active period start.
		// ...and from just after each points snapshot, to estimate points earned since.
		const since = [
			from,
			...cfg.cards.flatMap((c) => Period.options.map((p) => periodRange(c, p, date).start)),
			...Object.values(snapshots).map((s) => addDays(s.as_of, 1))
		].reduce((a, b) => (a < b ? a : b), date);
		try {
			const r = await loadTransactions(cfg, since, date);
			txns = r.txns;
			balances = r.balances;
			extra = { skipped: r.skipped, credits: r.credits, opened: r.opened };
			warnings.push(...r.warnings);
		} catch (e) {
			warnings.push(`Could not read Actual: ${(e as Error).message}`);
		}
	}
	return { cfg, ctx: buildCtx(cfg.cards, txns, balances), warnings, date, snapshots, received, ...extra };
}
