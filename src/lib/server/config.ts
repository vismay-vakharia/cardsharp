import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isMap, parse, parseDocument, stringify } from 'yaml';
import { z } from 'zod';
import { Balances, Card, categoriesOf, Deliberate, Merchants, Offer, Received, type Config } from '../schema';

if (fs.existsSync('.env')) process.loadEnvFile('.env'); // dev; Docker passes env directly

export const DATA_DIR = process.env.DATA_DIR ?? 'data';

export class ConfigError extends Error {}

/**
 * Reads and validates the YAML rules. Cheap enough to call per request, so edits apply without a restart.
 * `overrides` (relative path → text) validates unsaved edits against the rest of the files.
 */
export function loadConfig(dir = DATA_DIR, overrides: Record<string, string> = {}): Config {
	const errors: string[] = [];
	const read = <T>(file: string, schema: z.ZodType<T>, fallback?: T): T | undefined => {
		const full = path.join(dir, file);
		if (fallback !== undefined && !(file in overrides) && !fs.existsSync(full)) return fallback;
		try {
			const r = schema.safeParse(parse(overrides[file] ?? fs.readFileSync(full, 'utf8')) ?? fallback);
			if (r.success) return r.data;
			errors.push(`${file}:\n${z.prettifyError(r.error)}`);
		} catch (e) {
			errors.push(`${file}: ${(e as Error).message}`);
		}
	};

	const cardsDir = path.join(dir, 'cards');
	const cardFiles = [
		...new Set([
			...(fs.existsSync(cardsDir) ? fs.readdirSync(cardsDir).filter((f) => /\.ya?ml$/.test(f)) : []),
			...Object.keys(overrides).filter((f) => f.startsWith('cards/')).map((f) => f.slice(6))
		])
	].sort();
	if (!cardFiles.length) errors.push(`no card files in ${cardsDir}`);
	const cards = cardFiles.map((f) => read(`cards/${f}`, Card)).filter((c) => c !== undefined);
	const offers = read('offers.yaml', z.array(Offer), []) ?? [];
	const merchants = read('merchants.yaml', Merchants);
	if (!merchants) throw new ConfigError(errors.join('\n\n'));

	// Cross-checks: a typo here would silently never match and give wrong advice.
	const known = new Set(Object.keys(merchants.merchants));
	const categories = new Set(categoriesOf(merchants));
	const check = (where: string, k: { merchants?: string[]; categories?: string[] }) => {
		for (const m of k.merchants ?? []) if (!known.has(m)) errors.push(`${where}: unknown merchant "${m}"`);
		for (const c of k.categories ?? [])
			if (!categories.has(c)) errors.push(`${where}: unknown category "${c}"`);
	};
	const ids = new Set<string>();
	for (const c of cards) {
		try {
			if (c.actual_match) new RegExp(c.actual_match, 'i');
		} catch {
			errors.push(`${c.id}: bad actual_match regex`);
		}
		if (ids.has(c.id)) errors.push(`duplicate card id "${c.id}"`);
		ids.add(c.id);
		c.earn.forEach((r) => check(`${c.id} earn "${r.name}"`, r));
		c.fees.forEach((f, i) => check(`${c.id} fee #${i + 1}`, f));
		c.milestones.forEach((m) => check(`${c.id} milestone "${m.name}"`, { categories: m.exclude }));
	}
	const groupLimit = new Map<string, number>();
	for (const c of cards) {
		if (!c.limit_group) continue;
		const prev = groupLimit.get(c.limit_group);
		if (prev !== undefined && prev !== c.limit) errors.push(`limit_group ${c.limit_group}: cards give different limits`);
		groupLimit.set(c.limit_group, c.limit ?? 0);
	}
	for (const o of offers) {
		check(`offer ${o.id}`, o);
		for (const id of o.eligible.cards ?? []) if (!ids.has(id)) errors.push(`offer ${o.id}: unknown card "${id}"`);
	}
	for (const [id, m] of Object.entries(merchants.merchants)) {
		for (const c of m.cards ?? []) if (!ids.has(c)) errors.push(`merchants.yaml ${id}: unknown card "${c}"`);
		try {
			if (m.payee) new RegExp(m.payee, 'i');
		} catch {
			errors.push(`merchants.yaml ${id}: bad payee regex`);
		}
	}

	if (errors.length) throw new ConfigError(errors.join('\n\n'));
	return { cards, offers, merchants };
}

// ---------- editing rule files from the web UI ----------

const RULE_FILE = /^(cards\/[\w-]+\.ya?ml|offers\.yaml|merchants\.yaml)$/; // also blocks path traversal
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export function ruleFiles(dir = DATA_DIR) {
	const cardsDir = path.join(dir, 'cards');
	const cards = fs.existsSync(cardsDir) ? fs.readdirSync(cardsDir).filter((f) => /\.ya?ml$/.test(f)).sort() : [];
	return ['offers.yaml', 'merchants.yaml', ...cards.map((f) => `cards/${f}`)];
}

/** File text plus a version tag for conflict detection; `'new'` when the file doesn't exist yet. */
export function readRule(file: string, dir = DATA_DIR) {
	if (!RULE_FILE.test(file)) throw new ConfigError(`not a rule file: ${file}`);
	const full = path.join(dir, file);
	if (!fs.existsSync(full)) return { content: '', version: 'new' };
	const content = fs.readFileSync(full, 'utf8');
	return { content, version: hash(content) };
}

export class ConflictError extends Error {}

/** Validates the edit against all other rule files, then writes atomically. Returns the new version. */
export function saveRule(file: string, content: string, version: string, dir = DATA_DIR) {
	if (readRule(file, dir).version !== version)
		throw new ConflictError(
			version === 'new' ? `${file} already exists` : `${file} changed since you opened it; reload first`
		);
	loadConfig(dir, { [file]: content }); // throws ConfigError listing every problem
	const full = path.join(dir, file);
	fs.mkdirSync(path.dirname(full), { recursive: true });
	fs.writeFileSync(`${full}.tmp`, content);
	fs.renameSync(`${full}.tmp`, full);
	return hash(content);
}

export type Fix =
	| { kind: 'category'; actual: string; category: string }
	| { kind: 'merchant'; merchant: string; payee: string; category?: string; channel?: string };

/**
 * Quick fixes from the Transactions page: edits merchants.yaml in place (comments kept) and saves it like the
 * Rules page does, so a bad regex or name is refused. A payee pattern for an existing merchant is OR-ed onto its regex.
 */
export function applyFix(fix: Fix, dir = DATA_DIR) {
	const { content, version } = readRule('merchants.yaml', dir);
	const doc = parseDocument(content);
	if (fix.kind === 'category') doc.setIn(['categories_from_actual', fix.actual], fix.category);
	else if (isMap(doc.getIn(['merchants', fix.merchant]))) {
		const old = doc.getIn(['merchants', fix.merchant, 'payee']);
		doc.setIn(['merchants', fix.merchant, 'payee'], old ? `${old}|${fix.payee}` : fix.payee);
	} else {
		if (!fix.category) throw new ConfigError(`new merchant ${fix.merchant} needs a category`);
		const node = doc.createNode({ category: fix.category, payee: fix.payee, ...(fix.channel && { channel: fix.channel }) });
		node.flow = true;
		doc.setIn(['merchants', fix.merchant], node);
	}
	saveRule('merchants.yaml', doc.toString({ lineWidth: 0 }), version, dir);
}

// ---------- balances and received rewards (written from the dashboard and the Rewards page) ----------

function readStore<T>(file: string, schema: z.ZodType<T>, dir: string): T {
	const f = path.join(dir, file);
	const r = schema.safeParse((fs.existsSync(f) && parse(fs.readFileSync(f, 'utf8'))) || {});
	if (!r.success) throw new ConfigError(`${file}:\n${z.prettifyError(r.error)}`);
	return r.data;
}

function writeStore(file: string, comment: string, data: unknown, dir: string) {
	const f = path.join(dir, file);
	fs.writeFileSync(`${f}.tmp`, `# ${comment}\n${stringify(data)}`);
	fs.renameSync(`${f}.tmp`, f);
}

export const readBalances = (dir = DATA_DIR) => readStore('balances.yaml', Balances, dir);

export const saveBalance = (card: string, points: number, as_of: string, dir = DATA_DIR) =>
	writeStore(
		'balances.yaml',
		'Last known points balance per card, set from the dashboard.',
		{ ...readBalances(dir), [card]: { points, as_of } },
		dir
	);

export const readDeliberate = (dir = DATA_DIR) => readStore('deliberate.yaml', Deliberate, dir);

/** Marks a purchase as chosen on purpose; an empty reason takes the mark off. */
export function saveDeliberate(id: string, reason: string, dir = DATA_DIR) {
	const { [id]: _, ...rest } = readDeliberate(dir);
	writeStore(
		'deliberate.yaml',
		'Purchases whose card was chosen on purpose (Actual transaction id: why), set from the Rewards page.',
		reason ? { ...rest, [id]: reason } : rest,
		dir
	);
}

export const readReceived = (dir = DATA_DIR) => readStore('received.yaml', Received, dir);

/** Sets one cycle's figures; an entry with neither figure is removed. */
export function saveReceived(card: string, cycle: string, entry: Received[string][string], dir = DATA_DIR) {
	const all = readReceived(dir);
	const { [cycle]: _, ...rest } = all[card] ?? {};
	const has = entry.earned !== undefined || entry.bonus !== undefined;
	writeStore(
		'received.yaml',
		'Rewards the bank gave per statement cycle (keyed by its last day), set from the Rewards page.',
		{ ...all, [card]: has ? { ...rest, [cycle]: entry } : rest },
		dir
	);
}
