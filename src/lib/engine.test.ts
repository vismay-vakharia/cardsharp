import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
	belongsTo,
	betterCards,
	buildCtx,
	cardStatus,
	classify,
	cycleCheck,
	evaluate,
	isRewardCredit,
	splitCategory,
	payBy,
	periodRange,
	planRedemption,
	pointsEstimate,
	rank,
	rewardPools,
	rewardRows,
	sumBy,
	tags,
	type Txn
} from './engine';
import { Card, Merchants, Offer, type Config } from './schema';
import { loadConfig } from './server/config';

const card = (y: string) => Card.parse(parse(y));
const merchants = Merchants.parse({
	merchants: {
		amazon: { category: 'shopping', channel: 'online', payee: 'amazon|amzn' },
		croma: { category: 'electronics', payee: 'croma' },
		bigbasket: { category: 'grocery', channel: 'online', payee: 'bigbasket' }
	},
	categories_from_actual: { Groceries: 'grocery' }
});
const txn = (date: string, amount: number, merchant: string | null, category: string, offers: string[] = []): Txn => ({
	date,
	amount,
	merchant,
	category,
	channel: null,
	offers,
	payee: merchant ?? ''
});
const cfg = (cards: Card[], offers: Offer[] = []): Config => ({ cards, offers, merchants });
const base = `kind: credit\nbank: x\nnetwork: visa\nstatement_day: 15\ndue_days: 20\nreward: {type: cashback}\n`;

const grocA = card(`id: a\nname: A\n${base}earn:
  - {name: 10% grocery, categories: [grocery], rate: 0.10, cap: {amount: 1000, period: calendar_month}}
  - {name: base, rate: 0}`);
const grocB = card(`id: b\nname: B\n${base}earn:
  - {name: 5% grocery, categories: [grocery], rate: 0.05}
  - {name: base, rate: 0}`);

describe('periods', () => {
	const c = card(`id: p\nname: P\n${base}anniversary: 2024-03-10\nearn: [{name: b, rate: 0}]`);
	it('statement day belongs to the closing cycle', () => {
		expect(periodRange(c, 'statement', '2026-12-15')).toEqual({ start: '2026-11-16', end: '2026-12-15' });
		expect(periodRange(c, 'statement', '2026-12-16')).toEqual({ start: '2026-12-16', end: '2027-01-15' });
	});
	it('clamps statement day 31 to short months', () => {
		const c31 = card(`id: q\nname: Q\n${base.replace('15', '31')}earn: [{name: b, rate: 0}]`);
		expect(periodRange(c31, 'statement', '2027-02-28')).toEqual({ start: '2027-02-01', end: '2027-02-28' });
		expect(periodRange(c31, 'statement', '2027-03-01')).toEqual({ start: '2027-03-01', end: '2027-03-31' });
	});
	it('quarters and anniversary years roll over', () => {
		expect(periodRange(c, 'quarter', '2026-12-31')).toEqual({ start: '2026-10-01', end: '2026-12-31' });
		expect(periodRange(c, 'quarter', '2027-01-01')).toEqual({ start: '2027-01-01', end: '2027-03-31' });
		expect(periodRange(c, 'anniversary_year', '2026-03-09')).toEqual({ start: '2025-03-10', end: '2026-03-09' });
		expect(periodRange(c, 'anniversary_year', '2026-03-10')).toEqual({ start: '2026-03-10', end: '2027-03-09' });
	});
	it('pay-by is statement close + due days', () => {
		expect(payBy(c, '2026-12-16')).toBe('2027-02-04');
		expect(payBy(c, '2026-12-15')).toBe('2027-01-04');
	});
});

describe('rewards', () => {
	it('points are earned per full block', () => {
		const pts = card(`id: r\nname: R\n${base.replace('{type: cashback}', '{type: points, value_per_point: 0.5}')}earn:
  - {name: base, points: 4, per: 150}`);
		const o = evaluate(pts, txn('2026-12-16', 299, null, 'other'), buildCtx([pts], {}), []);
		expect(o.units).toBe(4);
		expect(o.rewardValue).toBe(2);
	});

	it('cap spill: once A is capped the next grocery purchase goes to B', () => {
		const buy = [{ merchant: 'bigbasket', price: 2000 }];
		const fresh = rank(cfg([grocA, grocB]), buildCtx([grocA, grocB], {}), buy, { date: '2026-12-16' });
		expect(fresh[0].card.id).toBe('a');

		const full = buildCtx([grocA, grocB], { a: [txn('2026-12-05', 10000, 'bigbasket', 'grocery')] });
		const after = rank(cfg([grocA, grocB]), full, buy, { date: '2026-12-16' });
		expect(after[0].card.id).toBe('b');
		expect(after.find((o) => o.card.id === 'a')!.rewardValue).toBe(0);
	});

	it('a partly used cap pays only what is left, and resets next period', () => {
		const ctx = buildCtx([grocA], { a: [txn('2026-12-05', 9000, 'bigbasket', 'grocery')] });
		expect(evaluate(grocA, txn('2026-12-16', 2000, 'bigbasket', 'grocery'), ctx, []).rewardValue).toBeCloseTo(100);
		expect(evaluate(grocA, txn('2027-01-02', 2000, 'bigbasket', 'grocery'), ctx, []).rewardValue).toBeCloseTo(200);
	});

	it('refunds lower spend and cap usage', () => {
		const ctx = buildCtx([grocA], {
			a: [txn('2026-12-05', 10000, 'bigbasket', 'grocery'), txn('2026-12-07', -4000, 'bigbasket', 'grocery')]
		});
		const s = cardStatus(grocA, ctx, '2026-12-10');
		expect(s.spend).toBe(6000);
		expect(s.caps[0].used).toBeCloseTo(600);
	});

	it('bonus rules stack on the base rule and only the bonus is capped', () => {
		const rg = card(`id: rg\nname: RG\n${base.replace('{type: cashback}', '{type: points, value_per_point: 0.5}')}earn:
  - {name: partner bonus, merchants: [amazon], points: 20, per: 200, bonus: true, cap: {amount: 100, period: calendar_month}}
  - {name: base, points: 5, per: 200}`);
		const ctx = buildCtx([rg], {});
		expect(evaluate(rg, txn('2026-12-16', 1000, 'amazon', 'shopping'), ctx, []).units).toBe(100 + 25);
		const capped = buildCtx([rg], { rg: [txn('2026-12-02', 1000, 'amazon', 'shopping')] });
		const o = evaluate(rg, txn('2026-12-16', 1000, 'amazon', 'shopping'), capped, []);
		expect(o.units).toBe(25); // bonus cap used up, base keeps earning
		expect(evaluate(rg, txn('2026-12-16', 1000, null, 'other'), ctx, []).units).toBe(25);
	});

	it('milestone value counts only when the purchase crosses the threshold', () => {
		const m = card(`id: m\nname: M\n${base}anniversary: 2026-01-01\nearn: [{name: b, rate: 0}]
milestones: [{name: waiver, spend: 100000, period: anniversary_year, value: 1000}]`);
		const ctx = buildCtx([m], { m: [txn('2026-06-01', 95000, null, 'other')] });
		expect(evaluate(m, txn('2026-12-16', 5000, null, 'other'), ctx, []).net).toBe(4000);
		expect(evaluate(m, txn('2026-12-16', 4999, null, 'other'), ctx, []).net).toBe(4999);
	});
});

describe('offers', () => {
	const hdfc = card(`id: hdfc\nname: HDFC\n${base.replace('bank: x', 'bank: hdfc')}earn:
  - {name: 5% amazon, merchants: [amazon], rate: 0.05, cap: {amount: 1000, period: statement}}
  - {name: 1% base, rate: 0.01, cap: {amount: 1000, period: statement}}`);
	const icici = card(`id: icici\nname: ICICI Amazon\n${base.replace('bank: x', 'bank: icici')}earn:
  - {name: 5% amazon, merchants: [amazon], rate: 0.05}
  - {name: 1% base, rate: 0.01}`);
	const croma = Offer.parse({
		id: 'croma-hdfc',
		merchants: ['croma'],
		eligible: { banks: ['hdfc'] },
		min_txn: 30000,
		discount: { percent: 10, max: 4000 },
		mode: 'instant',
		valid: ['2026-12-01', '2026-12-31'],
		max_uses: 1
	});
	const tv = [
		{ merchant: 'amazon', price: 54990 },
		{ merchant: 'croma', price: 55990 }
	];

	it('TV: Croma with the HDFC instant offer beats Amazon', () => {
		const ranked = rank(cfg([hdfc, icici], [croma]), buildCtx([hdfc, icici], {}), tv, { date: '2026-12-16' });
		const top = ranked[0];
		expect([top.merchant, top.card.id]).toEqual(['croma', 'hdfc']);
		expect(top.offers).toEqual([{ id: 'croma-hdfc', mode: 'instant', stacks: false, amount: 4000 }]);
		expect(top.net).toBeCloseTo(51990 - 519.9); // 1% on the billed ₹51,990
		expect(ranked[1].net).toBeCloseTo(54990 - 2749.5); // Amazon + ICICI 5% uncapped
	});

	it('an offer at its max_uses no longer applies', () => {
		const ctx = buildCtx([hdfc, icici], { hdfc: [txn('2026-12-02', 40000, 'croma', 'electronics', ['croma-hdfc'])] });
		const ranked = rank(cfg([hdfc, icici], [croma]), ctx, tv, { date: '2026-12-16' });
		expect(ranked[0].merchant).toBe('amazon');
		expect(ranked.every((o) => o.offers.length === 0)).toBe(true);
	});
});

describe('classify', () => {
	it('prefers notes tags, then payee regex, then Actual category', () => {
		expect(classify({ payee: 'x', notes: 'tv #cm-croma #cm-via-offline #cm-offer-croma-hdfc' }, merchants)).toMatchObject({
			merchant: 'croma',
			channel: 'offline',
			offers: ['croma-hdfc'],
			category: 'electronics'
		});
		expect(classify({ payee: 'AMZN Mktp IN' }, merchants)).toMatchObject({ merchant: 'amazon', channel: 'online' });
		expect(classify({ payee: 'Local kirana', actualCategory: 'Groceries' }, merchants)).toMatchObject({
			merchant: null,
			category: 'grocery'
		});
		expect(classify({ payee: '??' }, merchants).category).toBe('other');
	});
});

it('actual_match keeps only this card\'s rows from a shared savings account', () => {
	const debit = card(`id: hdfc-debit\nname: D\nkind: debit\nbank: hdfc\nnetwork: mastercard\nactual_match: "^POS "\nreward: {type: cashback}\nearn: [{name: b, rate: 0}]`);
	expect(belongsTo(debit, { payee: 'Amazon', importedPayee: 'POS 5123XXXX AMAZON' })).toBe(true);
	expect(belongsTo(debit, { payee: 'Landlord', importedPayee: 'UPI/123/rent' })).toBe(false);
	expect(belongsTo(debit, { payee: 'x', notes: tags('hdfc-debit', null, null, []) })).toBe(true);
	expect(belongsTo(debit, { payee: 'x', notes: tags('hdfc-debit-2', null, null, []) })).toBe(false);
	expect(belongsTo(grocA, { payee: 'anything' })).toBe(true);
});

describe('limits and balances', () => {
	const lim = (id: string, extra: string) =>
		card(`id: ${id}\nname: ${id.toUpperCase()}\n${base}${extra}\nearn: [{name: 5% grocery, categories: [grocery], rate: 0.05}]`);
	const rg = lim('rg', 'actual_account: RG\nlimit: 100000\nlimit_group: hdfc');
	const neu = lim('neu', 'actual_account: NEU\nlimit: 100000\nlimit_group: hdfc');
	const other = lim('o', 'actual_account: O\nlimit: 50000');
	const ctx = buildCtx([rg, neu, other], {}, { RG: -60000, NEU: -30000, O: 0 });

	it('a shared limit counts what every card in the group owes', () => {
		expect(ctx.limits.get('rg')).toMatchObject({ limit: 100000, used: 90000, available: 10000, sharedWith: ['NEU'] });
	});

	it('ranks cards that cannot pay last, even when they earn more', () => {
		const buy = [{ merchant: 'bigbasket', price: 45000 }]; // RG alone has ₹40,000 left
		const cheap = card(`id: c\nname: C\n${base}actual_account: C\nlimit: 50000\nearn: [{name: 1%, rate: 0.01}]`);
		const r = rank(cfg([rg, cheap]), buildCtx([rg, cheap], {}, { RG: -60000, NEU: -30000, C: 0 }), buy, {
			date: '2026-12-16'
		});
		expect(r.map((o) => [o.card.id, o.overLimit])).toEqual([
			['c', false],
			['rg', true]
		]);
	});

	it('debit cards are limited by the account balance', () => {
		const d = card(`id: d\nname: D\nkind: debit\nbank: x\nnetwork: rupay\nactual_account: SB\nreward: {type: cashback}\nearn: [{name: b, rate: 0}]`);
		expect(buildCtx([d], {}, { SB: 5000 }).limits.get('d')).toMatchObject({ available: 5000, limit: null });
	});

	it('points estimate = snapshot + earned since − used since; dual cards share a pool', () => {
		const pts = (id: string) =>
			card(`id: ${id}\nname: ${id}\n${base.replace('{type: cashback}', '{type: points, value_per_point: 1}')}actual_account: SAPP\nearn: [{name: b, points: 2, per: 100}]`);
		const [amex, mc] = [pts('amex'), pts('mc')];
		expect([...rewardPools([amex, mc]).values()]).toEqual(['amex', 'amex']);
		const used: Txn = { ...txn('2026-12-10', 500, 'bigbasket', 'grocery'), id: 'x', pointsUsed: [{ card: 'amex', units: 150 }] };
		const rows = [txn('2026-11-30', 1000, null, 'other'), txn('2026-12-05', 1000, null, 'other'), used];
		const c = buildCtx([amex, mc], { amex: rows, mc: rows });
		expect(pointsEstimate('amex', c, { points: 1000, as_of: '2026-12-01' })).toMatchObject({
			earned: 30, // 20 + 10 after the snapshot, none from 30 Nov
			used: 150, // counted once though both cards see the row
			estimate: 880
		});
	});

	it('logged rewards spent round-trip through notes tags', () => {
		const notes = tags('neu', 'bigbasket', null, [], { card: 'hdfc-tata-neu-infinity', units: 150 });
		expect(notes).toBe('#cm-card-neu #cm-bigbasket #cm-used-hdfc-tata-neu-infinity-150');
		expect(classify({ payee: 'x', notes }, merchants)).toMatchObject({
			merchant: 'bigbasket',
			pointsUsed: [{ card: 'hdfc-tata-neu-infinity', units: 150 }]
		});
	});

	it('a split takes the category of its own-share part, not the bigger Shared part', () => {
		const parts = [
			{ category: 'Groceries', amount: -1000 },
			{ category: 'Shared', amount: -2000 } // unmapped
		];
		expect(splitCategory(parts, merchants)).toBe('Groceries');
		expect(splitCategory([{ category: 'Shared', amount: -2000 }, { category: 'Misc', amount: -10 }], merchants)).toBe('Shared');
	});

	it('cashback credits are not refunds', () => {
		expect(isRewardCredit({ amount: -250, payee: 'CASHBACK CREDIT' })).toBe(true);
		expect(isRewardCredit({ amount: -250, payee: 'Amazon refund' })).toBe(false);
		expect(isRewardCredit({ amount: 250, payee: 'Cashback store' })).toBe(false); // a purchase
	});
});

describe('rewards report', () => {
	// Modelled on SBI Cashback, which matched real statements to the rupee with these rules.
	const c = card(`id: s\nname: S\n${base}round_down: true\nearn:
  - {name: 5%, rate: 0.05, min_txn: 100, cap: {amount: 50, period: statement}}`);
	const txns = [
		txn('2026-11-20', 559, 'x', 'dining'), // 27.95 → 27
		txn('2026-11-21', 99, 'x', 'dining'), // below the minimum
		txn('2026-11-21', -99, 'x', 'dining'), // its refund takes nothing back
		txn('2026-12-01', 1000, 'y', 'shopping'), // 50, but only 23 left under the cap
		txn('2026-12-20', 200, 'y', 'shopping') // open cycle
	].map((t, i) => ({ ...t, id: String(i) }));
	const ctx = buildCtx([c, { ...c, id: 's2' }], { s: txns, s2: txns });

	it('rounds down per transaction, applies the minimum both ways, and reports what the cap cost', () => {
		const rows = rewardRows([c, { ...c, id: 's2' }], ctx, { start: '2026-11-16', end: '2026-12-15' });
		expect(rows.every((r) => r.card === 's')).toBe(true); // a shared account counts once
		expect(sumBy(rows, (r) => r.category)).toEqual([
			{ key: 'dining', spend: 559, value: 27, lost: 0, n: 3 },
			{ key: 'shopping', spend: 1000, value: 23, lost: 27, n: 1 }
		]);
		expect(rows[1].rule).toBe('5% (below ₹100 minimum)');
	});

	it('compares each cycle with the next cycle\'s credits, one-offs apart; typed figures win', () => {
		const credits = [
			{ date: '2026-12-16', amount: -50, payee: 'Cashback Credit' },
			{ date: '2026-12-17', amount: -1000, payee: 'Cashback Posted as per Intro Offer' }
		];
		const [open, last, ...older] = cycleCheck(c, ctx, '2026-12-20', credits);
		expect(open).toMatchObject({ open: true, expected: 10, bank: null });
		expect(last).toMatchObject({ end: '2026-12-15', expected: 50, bank: 50, bonus: 1000, partial: true });
		expect(older).toEqual([]);
		expect(cycleCheck(c, ctx, '2026-12-20', credits, { '2026-12-15': { earned: 48 } })[1].bank).toBe(48);
	});

	it('keeps off-statement rewards out of the statement check, and replays refunds after same-day purchases', () => {
		const t = card(`id: t\nname: T\n${base}earn:
  - {name: app 1%, rate: 0.01, bonus: true, off_statement: true}
  - {name: base, rate: 0.05, cap: {amount: 500, period: statement}}`);
		const day = '2026-12-10';
		const ctx = buildCtx([t], { t: [txn(day, -1000, 'x', 'dining'), txn(day, 1000, 'x', 'dining'), txn(day, 200, 'x', 'dining')] });
		const [c] = cycleCheck(t, ctx, '2026-12-15');
		expect(c.expected).toBeCloseTo(10);
		expect(c.elsewhere).toBeCloseTo(2);
	});

	it('rounds to the nearest unit per transaction (real Tata Neu app coins, Nov-Dec 2026)', () => {
		const t = card(`id: t\nname: T\n${base}earn: [{name: app 1%, rate: 0.01, round_nearest: true}]`);
		const coins = { 170: 2, 450: 5, 110: 1, 100: 1, 60: 1, 44: 0, 40: 0, 25: 0, 12: 0 };
		for (const [amount, n] of Object.entries(coins))
			expect(evaluate(t, txn('2026-12-16', Number(amount), null, 'dining'), buildCtx([t], {}), []).units).toBe(n);
	});

	describe('better card', () => {
		const own = card(`id: own\nname: Own\n${base}earn: [{name: 1%, rate: 0.01}]\nfees: [{channels: [forex], percent: 4}]`);
		const ten = card(`id: ten\nname: Ten\n${base}earn: [{name: 10%, rate: 0.10, cap: {amount: 100, period: statement}}]`);
		const run = (txns: Txn[], opened: Record<string, string> = { own: '2026-01-01', ten: '2026-01-01' }) =>
			betterCards(cfg([own, ten]), buildCtx([own, ten], { own: txns, ten: [] }), opened);
		const gains = (bs: ReturnType<typeof run>) => bs.map((b) => [b.best, Math.round(b.bestValue - b.value)]);

		it('moves purchases while the better cap lasts, never promising it twice', () => {
			const day = '2026-12-01';
			expect(gains(run([txn(day, 900, 'x', 'dining'), txn(day, 900, 'y', 'dining'), txn(day, 900, 'z', 'dining')]))).toEqual([
				['ten', 81],
				['ten', 1], // only ₹10 left on the cap, against ₹9 at 1%
				['own', 0] // cap full
			]);
		});
		it('ignores cards not opened yet, UPI on non-RuPay cards, and refunded purchases; counts fees', () => {
			const t = txn('2026-12-01', 900, 'x', 'dining');
			expect(gains(run([t], { own: '2026-01-01', ten: '2026-12-02' }))).toEqual([['own', 0]]);
			expect(gains(run([{ ...t, channel: 'upi' }]))).toEqual([['own', 0]]);
			expect(run([t, { ...t, date: '2026-12-05', amount: -900 }])).toEqual([]);
			expect(gains(run([{ ...t, channel: 'forex' }]))).toEqual([['ten', 117]]); // 90 − (9 − 36)
			const kept = betterCards(cfg([own, ten]), buildCtx([own, ten], { own: [{ ...t, id: 'k' }] }), { own: t.date, ten: t.date }, { k: 'offer' });
			expect(gains(kept)).toEqual([['own', 0]]); // chosen on purpose
		});
		it('records which cap filled, since when, and what it cost', () => {
			const ctx = buildCtx([ten], { ten: [txn('2026-12-01', 900, 'x', 'dining'), txn('2026-12-03', 500, 'x', 'dining')] });
			expect(ctx.cards.get('ten')!.capsHit).toEqual([
				{ start: '2026-11-16', end: '2026-12-15', rules: ['10%'], cap: 100, since: '2026-12-03', spend: 500, lost: 40 }
			]);
		});
	});

	it('reads the UPI channel from the bank text, unless tagged', () => {
		const at = (notes?: string) => classify({ payee: 'Amazon', importedPayee: 'Upi-Amazon', notes }, merchants).channel;
		expect(at()).toBe('upi');
		expect(at('#cm-via-upi-tata-neu')).toBe('upi-tata-neu');
	});
});

describe('redemption planner', () => {
	const rg = card(`id: rg\nname: RG\n${base.replace('{type: cashback}', `
  type: points
  value_per_point: 0.5
  redemptions:
    gold: { value: 0.65, fee: 117 }
    flights: { value: 0.5, max_share: 0.7, max_points_per_month: 50000 }
    statement: { value: 0.15, min_points: 3334, max_points_per_month: 50000, fee: 59 }`)}earn: [{name: b, points: 5, per: 200}]`);

	it('ranks options by ₹/point after fees and limits', () => {
		const { options } = planRedemption(rg, 80000);
		expect(options.map((o) => o.name)).toEqual(['gold', 'flights', 'statement']);
		expect(options[0].rupees).toBe(80000 * 0.65 - 117);
		expect(options[1]).toMatchObject({ points: 50000, rupees: 25000 }); // monthly cap
		expect(options[1].limits).toContain('needs a purchase of at least ₹35,715');
	});

	it('plans best-first, skipping unwanted options and sharing one booking', () => {
		const p = planRedemption(rg, 80000, 20000, ['gold']);
		expect(p.plan).toEqual([
			{ name: 'flights', points: 28000, rupees: 14000 }, // 70% of ₹20,000
			{ name: 'statement', points: 50000, rupees: 50000 * 0.15 - 59 } // monthly cap
		]);
		expect(p.left).toBe(2000);
	});

	it('respects minimum redemptions', () => {
		const p = planRedemption(rg, 3000, 0, ['gold']);
		expect(p.plan).toEqual([]);
		expect(p.left).toBe(3000);
	});
});

it('data.example validates', () => {
	expect(loadConfig('data.example').cards.length).toBeGreaterThan(0);
});
