// Pure reward math: no I/O. Money is in ₹ (floats); spend is positive, refunds negative.
import type {
  Card,
  Config,
  EarnRule,
  Merchants,
  Offer,
  Period,
  Redemption,
} from "./schema";

export type Txn = {
  date: string; // YYYY-MM-DD
  amount: number;
  merchant: string | null;
  category: string;
  channel: string | null;
  offers: string[];
  payee: string;
  id?: string; // Actual transaction id (dedupes rows seen by cards sharing an account)
  raw?: string; // bank description (Actual's imported payee)
  actualCategory?: string;
  split?: boolean; // an Actual split: actualCategory is the part that classifies it
  pointsUsed?: { card: string; units: number }[]; // reward points/coins spent on this purchase
};
export type Purchase = Pick<
  Txn,
  "date" | "amount" | "merchant" | "category" | "channel"
>;
export type Range = { start: string; end: string }; // inclusive

// ---------- dates (UTC, string in / string out) ----------

const parts = (s: string) =>
  s.split("-").map(Number) as [number, number, number];
const ymd = (y: number, m0: number, d: number) =>
  new Date(Date.UTC(y, m0, d)).toISOString().slice(0, 10); // overflow-safe
const daysIn = (y: number, m0: number) =>
  new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
export const addDays = (s: string, n: number) => {
  const [y, m, d] = parts(s);
  return ymd(y, m - 1, d + n);
};
export const today = () => new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD (server: TZ, set in the Dockerfile)

/** Day `day` of the month at offset m0 (may overflow), clamped to the month's length. */
function dayOfMonth(y: number, m0: number, day: number) {
  const t = new Date(Date.UTC(y, m0, 1));
  const [Y, M] = [t.getUTCFullYear(), t.getUTCMonth()];
  return ymd(Y, M, Math.min(day, daysIn(Y, M)));
}

export function periodRange(card: Card, period: Period, date: string): Range {
  const [y, m] = parts(date);
  if (period === "statement" && card.statement_day) {
    const sd = card.statement_day;
    const thisClose = dayOfMonth(y, m - 1, sd);
    const end = date <= thisClose ? thisClose : dayOfMonth(y, m, sd);
    const [ey, em] = parts(end);
    return { start: addDays(dayOfMonth(ey, em - 2, sd), 1), end };
  }
  if (period === "quarter") {
    const q0 = m - 1 - ((m - 1) % 3);
    return { start: ymd(y, q0, 1), end: ymd(y, q0 + 3, 0) };
  }
  if (period === "anniversary_year") {
    if (!card.anniversary) return { start: ymd(y, 0, 1), end: ymd(y, 11, 31) };
    const [, am, ad] = parts(card.anniversary);
    const on = (yy: number) => dayOfMonth(yy, am - 1, ad);
    const sy = date >= on(y) ? y : y - 1;
    return { start: on(sy), end: addDays(on(sy + 1), -1) };
  }
  // calendar_month, and `statement` on cards without a statement day (debit)
  return { start: ymd(y, m - 1, 1), end: ymd(y, m, 0) };
}

/** Last day to pay without interest for a purchase on `date`. Debit cards pay immediately. */
export const payBy = (card: Card, date: string) =>
  card.kind === "debit"
    ? date
    : addDays(periodRange(card, "statement", date).end, card.due_days ?? 20);

// ---------- matching & classification ----------

type MatchKeys = {
  merchants?: string[];
  categories?: string[];
  channels?: string[];
};
type Matchable = Pick<Purchase, "merchant" | "category" | "channel">;
const has = (vals: string[] | undefined, v: string | null | undefined) =>
  !vals || (v != null && vals.includes(v));
const matches = (k: MatchKeys, p: Matchable) =>
  has(k.merchants, p.merchant) &&
  has(k.categories, p.category) &&
  has(k.channels, p.channel);

/** Notes tags written by quick log: #cm-card-<id> #cm-<merchant> #cm-via-<channel> #cm-offer-<id> #cm-used-<card>-<n> */
export const tags = (
  card: string,
  merchant: string | null,
  channel: string | null,
  offers: string[],
  used?: { card: string; units: number },
) =>
  [
    `#cm-card-${card}`,
    merchant && `#cm-${merchant}`,
    channel && `#cm-via-${channel}`,
    ...offers.map((o) => `#cm-offer-${o}`),
    used && used.units > 0 && `#cm-used-${used.card}-${used.units}`,
  ]
    .filter(Boolean)
    .join(" ");

/**
 * Whether a transaction in the card's Actual account was made with this card. Without `actual_match` every
 * transaction counts (dedicated card account, or cards sharing one bill). With it (e.g. a debit card on a savings
 * account) only matching descriptions, or purchases logged with this card, count.
 */
export function belongsTo(
  card: Card,
  t: { payee: string; importedPayee?: string; notes?: string },
) {
  if (!card.actual_match) return true;
  if (new RegExp(`#cm-card-${card.id}(?![\\w-])`).test(t.notes ?? ""))
    return true;
  const re = new RegExp(card.actual_match, "i"); // per field, so ^anchors work on the raw bank description
  return [t.payee, t.importedPayee, t.notes].some((f) => f && re.test(f));
}

/** Cashback/reward credits on a statement aren't refunds: they mustn't lower spend or cap usage. Credits are negative. */
export const isRewardCredit = (t: {
  amount: number;
  payee: string;
  importedPayee?: string;
}) =>
  t.amount < 0 &&
  /cash ?back|reward|neu ?coin|redemption/i.test(
    `${t.payee} ${t.importedPayee ?? ""}`,
  );

/**
 * An Actual split (e.g. your share as Dining Out + the rest as Shared) has no category of its own, and the card was
 * charged the whole amount: classify it by its largest part whose category the rules care about, else its largest part.
 */
export function splitCategory(
  parts: { category?: string; amount: number }[],
  m: Merchants,
) {
  const sorted = [...parts].sort(
    (a, b) => Math.abs(b.amount) - Math.abs(a.amount),
  );
  const means = (c?: string) =>
    !!c &&
    !["other", "ignore", undefined].includes(m.categories_from_actual[c]);
  return sorted.find((p) => means(p.category))?.category ?? sorted[0]?.category;
}

/** Channels the rules mention, for pickers. */
export const channelsOf = (cfg: Config) => [
  ...new Set([
    "online",
    "offline",
    "upi",
    "forex",
    ...cfg.cards.flatMap((c) =>
      [...c.earn, ...c.fees].flatMap((r) => r.channels ?? []),
    ),
    ...cfg.offers.flatMap((o) => o.channels ?? []),
    ...Object.values(cfg.merchants.merchants).flatMap((m) =>
      m.channel ? [m.channel] : [],
    ),
  ]),
];

export function classify(
  raw: {
    payee: string;
    importedPayee?: string;
    notes?: string;
    actualCategory?: string;
  },
  m: Merchants,
): Pick<Txn, "merchant" | "category" | "channel" | "offers" | "pointsUsed"> {
  let merchant: string | null = null;
  let channel: string | null = null;
  const offers: string[] = [];
  const pointsUsed = [
    ...(raw.notes ?? "").matchAll(/#cm-used-([\w-]+)-(\d+(?:\.\d+)?)/g),
  ].map(([, card, n]) => ({
    card,
    units: Number(n),
  }));
  for (const [, tag] of (raw.notes ?? "").matchAll(/#cm-([\w-]+)/g)) {
    if (tag.startsWith("card-") || tag.startsWith("used-")) continue;
    else if (tag.startsWith("offer-")) offers.push(tag.slice(6));
    else if (tag.startsWith("via-")) channel = tag.slice(4);
    else if (tag in m.merchants) merchant = tag;
  }
  const text = `${raw.payee} ${raw.importedPayee ?? ""}`;
  merchant ??=
    Object.entries(m.merchants).find(
      ([, v]) => v.payee && new RegExp(v.payee, "i").test(text),
    )?.[0] ?? null;
  const info = merchant ? m.merchants[merchant] : undefined;
  return {
    merchant,
    channel: channel ?? info?.channel ?? null,
    offers,
    pointsUsed,
    category:
      info?.category ??
      (raw.actualCategory && m.categories_from_actual[raw.actualCategory]) ??
      "other",
  };
}

// ---------- earning with caps ----------

type Used = Map<string, number>; // `${capId}|${periodStart}` → reward units used
const capsOf = (r: EarnRule) =>
  r.cap === undefined ? [] : Array.isArray(r.cap) ? r.cap : [r.cap];
const capId = (ri: number, ci: number, group?: string) =>
  group ?? `${ri}.${ci}`;

function rawUnits(r: EarnRule, amount: number) {
  const abs = Math.abs(amount);
  if (amount > 0 && abs < (r.min_txn ?? 0)) return 0;
  const units =
    r.rate !== undefined ? abs * r.rate : Math.floor(abs / r.per!) * r.points!;
  return Math.sign(amount) * units;
}

type Part = { rule: EarnRule; units: number; capLeft: number | null };

/**
 * Reward for one transaction given caps used so far; `commit` records the usage.
 * Matching `bonus` rules stack (each with its own caps) until the first matching non-bonus rule, which ends the walk.
 */
function earn(card: Card, p: Purchase, used: Used, commit: boolean): Part[] {
  const parts: Part[] = [];
  for (const [ri, rule] of card.earn.entries()) {
    if (!matches(rule, p)) continue;
    parts.push(applyRule(card, ri, rule, p, used, commit));
    if (!rule.bonus) break;
  }
  return parts;
}

function applyRule(
  card: Card,
  ri: number,
  rule: EarnRule,
  p: Purchase,
  used: Used,
  commit: boolean,
): Part {
  const raw = rawUnits(rule, p.amount);
  const keys = capsOf(rule).map((c, ci) => ({
    c,
    key: `${capId(ri, ci, c.group)}|${periodRange(card, c.period, p.date).start}`,
  }));
  let units = raw;
  let capLeft = Infinity;
  for (const { c, key } of keys) {
    const u = used.get(key) ?? 0;
    capLeft = Math.min(capLeft, Math.max(0, c.amount - u));
    units =
      raw >= 0
        ? Math.min(units, Math.max(0, c.amount - u))
        : Math.max(units, -u);
  }
  if (commit)
    for (const { key } of keys) used.set(key, (used.get(key) ?? 0) + units);
  return { units, rule, capLeft: keys.length ? capLeft : null };
}

const byDate = (a: { date: string }, b: { date: string }) =>
  a.date.localeCompare(b.date);
const spendIn = (txns: Txn[], r: Range, exclude?: string[]) =>
  txns
    .filter(
      (t) =>
        t.date >= r.start && t.date <= r.end && !exclude?.includes(t.category),
    )
    .reduce((s, t) => s + t.amount, 0);

export type CardState = {
  used: Used;
  txns: Txn[];
  earned: number[];
  rules: string[][];
}; // [i] = units / rules of txns[i]
export type Limit = {
  limit: number | null;
  used: number | null;
  available: number;
  sharedWith: string[];
};
export type Ctx = {
  cards: Map<string, CardState>;
  offerUses: Map<string, number>;
  limits: Map<string, Limit>;
};

/**
 * Replays each card's transactions in date order so caps fill exactly where they did.
 * `accountBalances` (Actual account name → ₹ balance) gives credit used/available and debit account balances.
 */
export function buildCtx(
  cards: Card[],
  txnsByCard: Record<string, Txn[]>,
  accountBalances: Record<string, number> = {},
): Ctx {
  const ctx: Ctx = {
    cards: new Map(),
    offerUses: new Map(),
    limits: limits(cards, accountBalances),
  };
  const seen = new Set<string>(); // offers on a shared-account row count once
  for (const card of cards) {
    const txns = [...(txnsByCard[card.id] ?? [])].sort(byDate);
    const used: Used = new Map();
    const parts = txns.map((t) => earn(card, t, used, true));
    const earned = parts.map((ps) => ps.reduce((s, x) => s + x.units, 0));
    const rules = parts.map((ps) => ps.map((x) => x.rule.name));
    for (const t of txns) {
      if (t.amount <= 0 || (t.id && seen.has(t.id))) continue;
      if (t.id) seen.add(t.id);
      for (const o of t.offers)
        ctx.offerUses.set(o, (ctx.offerUses.get(o) ?? 0) + 1);
    }
    ctx.cards.set(card.id, { used, txns, earned, rules });
  }
  return ctx;
}

/**
 * Credit: one limit per group (`limit_group`, else the Actual account, else the card); used = what the group's
 * accounts owe. Debit: available = the linked account's balance. Cards without the data are left out (no check).
 */
function limits(cards: Card[], bal: Record<string, number>) {
  const out = new Map<string, Limit>();
  const groupOf = (c: Card) => c.limit_group ?? c.actual_account ?? c.id;
  for (const c of cards) {
    if (c.kind === "debit") {
      if (c.actual_account && c.actual_account in bal)
        out.set(c.id, {
          limit: null,
          used: null,
          available: bal[c.actual_account],
          sharedWith: [],
        });
      continue;
    }
    if (!c.limit) continue;
    const members = cards.filter(
      (m) => m.kind === "credit" && groupOf(m) === groupOf(c),
    );
    const accounts = [
      ...new Set(
        members.map((m) => m.actual_account).filter((a) => a !== undefined),
      ),
    ];
    if (!accounts.length || accounts.some((a) => !(a in bal))) continue;
    const used = accounts.reduce((s, a) => s - bal[a], 0); // card accounts are negative when you owe
    const limit = Math.max(...members.map((m) => m.limit ?? 0));
    const sharedWith = members.filter((m) => m.id !== c.id).map((m) => m.name);
    out.set(c.id, { limit, used, available: limit - used, sharedWith });
  }
  return out;
}

// ---------- evaluating a purchase ----------

const cardEligible = (c: Card, e: Offer["eligible"]) =>
  has(e.cards, c.id) &&
  has(e.banks, c.bank) &&
  has(e.networks, c.network) &&
  has(e.tiers, c.tier) &&
  has(e.kinds, c.kind);
const discountOf = (o: Offer, amount: number) =>
  Math.min(
    o.discount.max ?? Infinity,
    (amount * (o.discount.percent ?? 0)) / 100 + (o.discount.flat ?? 0),
  );

/** Best non-stacking offer plus every stacking one. */
function pickOffers(
  card: Card,
  p: Purchase,
  offers: Offer[],
  uses: Map<string, number>,
) {
  const ok = offers
    .filter(
      (o) =>
        p.date >= o.valid[0] &&
        p.date <= o.valid[1] &&
        p.amount >= (o.min_txn ?? 0) &&
        (o.max_uses === undefined || (uses.get(o.id) ?? 0) < o.max_uses) &&
        matches(o, p) &&
        cardEligible(card, o.eligible),
    )
    .map((o) => ({
      id: o.id,
      mode: o.mode,
      stacks: o.stacks,
      amount: discountOf(o, p.amount),
    }));
  const best = ok
    .filter((o) => !o.stacks)
    .sort((a, b) => b.amount - a.amount)[0];
  return [...(best ? [best] : []), ...ok.filter((o) => o.stacks)];
}

export const inr = (n: number) =>
  "₹" +
  n.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  });
export const shortDate = (d: string) =>
  new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

export type Option = {
  card: Card;
  merchant: string | null;
  price: number;
  units: number;
  rewardValue: number;
  offers: { id: string; mode: "instant" | "cashback"; amount: number }[];
  net: number;
  payBy: string;
  lines: string[];
  overLimit: boolean;
};

export function evaluate(
  card: Card,
  p: Purchase,
  ctx: Ctx,
  offers: Offer[],
): Option {
  const state = ctx.cards.get(card.id) ?? {
    used: new Map(),
    txns: [],
    earned: [],
    rules: [],
  };
  const chosen = pickOffers(card, p, offers, ctx.offerUses);
  const instant = chosen
    .filter((o) => o.mode === "instant")
    .reduce((s, o) => s + o.amount, 0);
  const later = chosen
    .filter((o) => o.mode === "cashback")
    .reduce((s, o) => s + o.amount, 0);
  const billed = p.amount - instant;
  const lines = chosen.map(
    (o) =>
      `${o.mode === "instant" ? "Instant discount" : "Offer cashback"} (${o.id}): −${inr(o.amount)}`,
  );
  const available = ctx.limits.get(card.id)?.available;
  const overLimit = available !== undefined && billed > available;
  if (overLimit)
    lines.unshift(
      `⚠ Over what's available: ${inr(Math.max(0, available))} left${card.kind === "debit" ? " in the account" : " on the limit"}`,
    );

  const parts = earn(card, { ...p, amount: billed }, state.used, false);
  const units = parts.reduce((s, x) => s + x.units, 0);
  const points = card.reward.type === "points";
  const perPoint =
    card.reward.type === "points" ? card.reward.value_per_point : 1;
  const rewardValue = units * perPoint;
  for (const x of parts) {
    const what = points
      ? `${x.units} pts ≈ ${inr(x.units * perPoint)}`
      : `${inr(x.units)} cashback`;
    const cap =
      x.capLeft === null
        ? ""
        : ` (cap left before: ${points ? x.capLeft + " pts" : inr(x.capLeft)})`;
    lines.push(`${x.rule.name}: ${what}${cap}`);
  }
  if (!parts.length) lines.push("No earn rule matched: 0 reward");
  if (card.reward.type === "points" && card.reward.redemptions && units)
    lines.push(
      "  by redemption: " +
        Object.entries(card.reward.redemptions)
          .map(([k, r]) => [k, redemptionValue(r)] as const)
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `${k} ${inr(units * v)}`)
          .join(", "),
    );

  let milestoneValue = 0;
  for (const m of card.milestones) {
    if (m.exclude?.includes(p.category)) continue;
    const before = spendIn(
      state.txns,
      periodRange(card, m.period, p.date),
      m.exclude,
    );
    if (before < m.spend && before + billed >= m.spend) {
      milestoneValue += m.value;
      lines.push(`Milestone reached: ${m.name}, worth ${inr(m.value)}`);
    }
  }

  let fees = 0;
  for (const f of card.fees)
    if (matches(f, p) && billed >= (f.over ?? 0)) {
      const fee = Math.min(f.max ?? Infinity, (billed * f.percent) / 100);
      fees += fee;
      lines.push(`Fee${f.name ? ` (${f.name})` : ""}: +${inr(fee)}`);
    }

  return {
    card,
    merchant: p.merchant,
    price: p.amount,
    units,
    rewardValue,
    offers: chosen,
    net: billed - rewardValue - later - milestoneValue + fees,
    payBy: payBy(card, p.date),
    lines,
    overLimit,
  };
}

/** Every (merchant option × card), cheapest net first; ties go to the later pay-by date; over-limit cards last. */
export function rank(
  cfg: Config,
  ctx: Ctx,
  options: { merchant: string | null; price: number }[],
  base: { date: string; category?: string; channel?: string },
): Option[] {
  return options
    .flatMap((o) => {
      const info = o.merchant ? cfg.merchants.merchants[o.merchant] : undefined;
      const p: Purchase = {
        date: base.date,
        amount: o.price,
        merchant: o.merchant,
        category: base.category || info?.category || "other",
        channel: base.channel || info?.channel || null,
      };
      return cfg.cards.map((c) => evaluate(c, p, ctx, cfg.offers));
    })
    .sort(
      (a, b) =>
        Number(a.overLimit) - Number(b.overLimit) ||
        (Math.abs(a.net - b.net) > 0.005
          ? a.net - b.net
          : b.payBy.localeCompare(a.payBy)),
    );
}

// ---------- dashboard ----------

export function cardStatus(card: Card, ctx: Ctx, date: string) {
  const state = ctx.cards.get(card.id) ?? {
    used: new Map(),
    txns: [],
    earned: [],
    rules: [],
  };
  const cycle = periodRange(card, "statement", date);
  const unit = card.reward.type === "points" ? "pts" : "₹";
  const caps = new Map<
    string,
    { label: string[]; period: Period; amount: number; used: number }
  >();
  card.earn.forEach((r, ri) =>
    capsOf(r).forEach((c, ci) => {
      const id = capId(ri, ci, c.group);
      const used =
        state.used.get(`${id}|${periodRange(card, c.period, date).start}`) ?? 0;
      const cur = caps.get(id);
      if (cur) cur.label.push(r.name);
      else
        caps.set(id, {
          label: [r.name],
          period: c.period,
          amount: c.amount,
          used,
        });
    }),
  );
  return {
    card,
    cycle,
    limit: ctx.limits.get(card.id) ?? null,
    payBy: payBy(card, date),
    spend: spendIn(state.txns, cycle),
    unit,
    caps: [...caps.values()].map((c) => ({ ...c, label: c.label.join(" + ") })),
    milestones: card.milestones.map((m) => {
      const r = periodRange(card, m.period, date);
      return {
        name: m.name,
        target: m.spend,
        spend: spendIn(state.txns, r, m.exclude),
        end: r.end,
      };
    }),
    unclassified: state.txns.filter(
      (t) =>
        t.date >= cycle.start &&
        t.date <= cycle.end &&
        !t.merchant &&
        t.category === "other",
    ),
  };
}

// ---------- points balances ----------

/** Points cards sharing an Actual account (dual cards) share one pool, keyed by the first such card. */
export function rewardPools(cards: Card[]) {
  const pools = new Map<string, string>();
  for (const c of cards)
    if (c.reward.type === "points")
      pools.set(
        c.id,
        cards.find(
          (o) =>
            o.reward.type === "points" &&
            o.actual_account &&
            o.actual_account === c.actual_account,
        )?.id ?? c.id,
      );
  return pools;
}

/** Last known balance + points earned since (replayed from Actual) − points used since (#cm-used tags). */
export function pointsEstimate(
  cardId: string,
  ctx: Ctx,
  snapshot: { points: number; as_of: string },
) {
  const state = ctx.cards.get(cardId);
  const earned = (state?.txns ?? []).reduce(
    (s, t, i) => (t.date > snapshot.as_of ? s + state!.earned[i] : s),
    0,
  );
  const seen = new Set<string>();
  let used = 0;
  for (const st of ctx.cards.values())
    for (const t of st.txns) {
      if (
        t.date <= snapshot.as_of ||
        !t.pointsUsed?.length ||
        (t.id && seen.has(t.id))
      )
        continue;
      if (t.id) seen.add(t.id);
      used += t.pointsUsed
        .filter((u) => u.card === cardId)
        .reduce((s, u) => s + u.units, 0);
    }
  return {
    ...snapshot,
    earned,
    used,
    estimate: snapshot.points + earned - used,
  };
}

// ---------- redemption planner ----------

export const redemptionValue = (r: Redemption) =>
  typeof r === "number" ? r : r.value;

export type RedeemOption = {
  name: string;
  points: number; // most points usable now, after limits
  rupees: number; // their value after the redemption fee
  perPoint: number; // effective ₹/point after the fee
  limits: string[];
  note?: string;
};

/**
 * What `balance` points are worth on each redemption, ranked, plus a greedy plan that spends them best-first.
 * `booking` (₹) bounds options that can pay only a share of a purchase; without it they assume a big enough one.
 * `skip` leaves options out of the plan (e.g. no merchandise wanted); they still show in `options`.
 */
export function planRedemption(
  card: Card,
  balance: number,
  booking?: number,
  skip: string[] = [],
) {
  const rs =
    card.reward.type === "points" ? (card.reward.redemptions ?? {}) : {};
  const usable = (
    r: Exclude<Redemption, number>,
    left: number,
    purchase = booking,
  ) => {
    let pts = Math.min(left, r.max_points_per_month ?? Infinity);
    if (r.max_share && purchase !== undefined)
      pts = Math.min(pts, Math.floor((purchase * r.max_share) / r.value));
    return pts >= (r.min_points ?? 0) ? Math.floor(pts) : 0;
  };
  const describe = (r: Exclude<Redemption, number>) => [
    ...(r.min_points
      ? [`min ${r.min_points.toLocaleString("en-IN")} pts`]
      : []),
    ...(r.max_points_per_month
      ? [`max ${r.max_points_per_month.toLocaleString("en-IN")} pts/month`]
      : []),
    ...(r.max_share ? [`pays up to ${r.max_share * 100}% of a purchase`] : []),
    ...(r.fee ? [`${inr(r.fee)} fee per redemption`] : []),
  ];
  const value = (r: Exclude<Redemption, number>, pts: number) =>
    pts ? Math.max(0, pts * r.value - (r.fee ?? 0)) : 0;

  const all = Object.entries(rs).map(([name, raw]) => {
    const r = typeof raw === "number" ? { value: raw } : raw;
    return { name, r };
  });
  const options: RedeemOption[] = all
    .map(({ name, r }) => {
      const points = usable(r, balance);
      const rupees = value(r, points);
      const limits = describe(r);
      if (r.max_share && points)
        limits.push(
          `needs a purchase of at least ${inr(Math.ceil((points * r.value) / r.max_share))}`,
        );
      return {
        name,
        points,
        rupees,
        perPoint: points ? rupees / points : 0,
        limits,
        note: r.note,
      };
    })
    .sort((a, b) => b.perPoint - a.perPoint || b.rupees - a.rupees);

  // Greedy: best ₹/point first, each option once (this month), until the balance runs out.
  // Options paying a share of a purchase draw on the same `booking`.
  let left = balance;
  let purchaseLeft = booking;
  const plan: { name: string; points: number; rupees: number }[] = [];
  for (const o of options) {
    if (skip.includes(o.name)) continue;
    const r = all.find((x) => x.name === o.name)!.r;
    const points = usable(r, left, purchaseLeft);
    const rupees = value(r, points);
    if (!points || rupees <= 0) continue;
    plan.push({ name: o.name, points, rupees });
    left -= points;
    if (r.max_share && purchaseLeft !== undefined)
      purchaseLeft -= (points * r.value) / r.max_share;
  }
  return { options, plan, left, total: plan.reduce((s, p) => s + p.rupees, 0) };
}
