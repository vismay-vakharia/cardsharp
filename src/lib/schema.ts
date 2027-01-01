import { z } from "zod";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
const list = z.array(z.string()).optional();

export const Period = z.enum([
  "statement",
  "calendar_month",
  "quarter",
  "anniversary_year",
]);

/** Match keys: every key given must match; values within a key are OR-ed. No keys = matches everything. */
const match = { merchants: list, categories: list, channels: list };

const Cap = z.object({
  amount: z.number().positive(), // reward units: ₹ for cashback cards, points for points cards
  period: Period,
  group: z.string().optional(), // rules with the same group share one cap
});

const EarnRule = z
  .object({
    name: z.string(),
    ...match,
    rate: z.number().min(0).optional(), // reward units per ₹ (0.05 = 5% cashback)
    points: z.number().min(0).optional(), // or: `points` per full `per` ₹ block (floored)
    per: z.number().positive().optional(),
    min_txn: z.number().min(0).optional(),
    cap: z.union([Cap, z.array(Cap)]).optional(),
    bonus: z.boolean().default(false), // stacks on top of the next matching rule; its cap covers only the bonus
    round_nearest: z.boolean().default(false), // whole units per transaction, halves up
    off_statement: z.boolean().default(false), // credited elsewhere (e.g. in a partner app): left out of the statement check
  })
  .refine(
    (r) =>
      (r.rate !== undefined) !==
      (r.points !== undefined && r.per !== undefined),
    {
      message: "give either `rate`, or both `points` and `per`",
    },
  );

const Milestone = z.object({
  name: z.string(),
  spend: z.number().positive(),
  period: Period,
  value: z.number().min(0), // ₹ value of the benefit
  exclude: list, // spend categories that don't count toward it
});

/** A way to spend points: plain ₹/point, or with the limits that decide what's really best. */
const Redemption = z.union([
  z.number().min(0),
  z.object({
    value: z.number().min(0), // ₹ per point
    min_points: z.number().int().min(0).optional(), // smallest redemption allowed
    max_points_per_month: z.number().int().positive().optional(),
    max_share: z.number().gt(0).max(1).optional(), // at most this share of a booking/purchase can be paid with points
    fee: z.number().min(0).optional(), // ₹ per redemption, GST included
    note: z.string().optional(),
  }),
]);

const Fee = z.object({
  name: z.string().optional(),
  ...match,
  percent: z.number().min(0), // include GST yourself, e.g. 3.5% forex + 18% GST = 4.13
  over: z.number().min(0).optional(), // only when the amount is at least this
  max: z.number().min(0).optional(),
});

export const Card = z
  .object({
    id: z.string().regex(/^[\w-]+$/),
    name: z.string(),
    kind: z.enum(["credit", "debit"]),
    bank: z.string(),
    network: z.string(),
    tier: z.string().optional(),
    actual_account: z.string().optional(),
    actual_match: z.string().optional(), // regex: only matching transactions in that account are this card's
    limit: z.number().positive().optional(), // credit limit, ₹
    limit_group: z.string().optional(), // cards sharing one credit limit (cards on one Actual account share automatically)
    statement_day: z.number().int().min(1).max(31).optional(),
    due_days: z.number().int().min(0).optional(),
    anniversary: date.optional(),
    reward: z.discriminatedUnion("type", [
      z.object({ type: z.literal("cashback") }),
      z.object({
        type: z.literal("points"),
        value_per_point: z.number().min(0), // ₹ per point at your usual redemption
        redemptions: z.record(z.string(), Redemption).optional(), // listed cards appear in the redemption planner
      }),
    ]),
    earn: z.array(EarnRule).min(1), // first match wins
    round_down: z.boolean().default(false), // the bank credits whole units per transaction, dropping the fraction
    milestones: z.array(Milestone).default([]),
    fees: z.array(Fee).default([]),
  })
  .refine((c) => c.kind === "debit" || c.statement_day !== undefined, {
    message: "credit cards need `statement_day`",
  });

export const Offer = z.object({
  id: z.string().regex(/^[\w-]+$/),
  ...match,
  eligible: z
    .object({
      cards: list,
      banks: list,
      networks: list,
      tiers: list,
      kinds: list,
    })
    .default({}),
  min_txn: z.number().min(0).optional(),
  discount: z
    .object({
      percent: z.number().min(0).optional(),
      flat: z.number().min(0).optional(),
      max: z.number().min(0).optional(),
    })
    .refine(
      (d) => d.percent !== undefined || d.flat !== undefined,
      "give `percent` or `flat`",
    ),
  mode: z.enum(["instant", "cashback"]),
  valid: z.tuple([date, date]),
  max_uses: z.number().int().positive().optional(),
  stacks: z.boolean().default(false), // true = adds on top of the best non-stacking offer
});

/** Last known points balance per card (pool), written by the dashboard. */
export const Balances = z.record(
  z.string(),
  z.object({ points: z.number().min(0), as_of: date }),
);

/** What the bank gave per statement cycle (card → cycle end date), typed in on the Rewards page. Reward units. */
export const Received = z.record(
  z.string(),
  z.record(
    date,
    z.object({
      earned: z.number().min(0).optional(),
      bonus: z.number().min(0).optional(), // one-offs: welcome or first-purchase rewards
    }),
  ),
);

/** Purchases whose card was chosen on purpose (Actual transaction id → why): the better-card report leaves them alone. */
export const Deliberate = z.record(z.string(), z.string());

/** Spend categories rules can always use; merchants.yaml can add more (a merchant's category or a mapping target). */
export const CATEGORIES = [
  "grocery",
  "dining",
  "shopping",
  "electronics",
  "entertainment",
  "travel",
  "transport",
  "health",
  "fuel",
  "rent",
  "utilities",
  "telecom",
  "insurance",
  "govt",
  "education",
  "wallet",
  "gaming",
  "jewellery",
  "card-bill", // a debit card paying a credit card bill (an Actual transfer)
  "other",
];

/** Every category name valid in rules. */
export const categoriesOf = (m: Merchants) =>
  [
    ...new Set([
      ...CATEGORIES,
      ...Object.values(m.merchants).map((x) => x.category),
      ...Object.values(m.categories_from_actual),
    ]),
  ]
    .filter((c) => c !== "ignore")
    .sort();

export const Merchants = z.object({
  merchants: z.record(
    z.string().regex(/^[\w-]+$/),
    z.object({
      category: z.string(),
      payee: z.string().optional(), // case-insensitive regex on payee / imported payee
      channel: z.string().optional(), // default channel when a transaction doesn't say
      cards: list, // only these cards can pay here (e.g. a bank's own travel portal)
    }),
  ),
  categories_from_actual: z.record(z.string(), z.string()).default({}),
});

export type Period = z.infer<typeof Period>;
export type Redemption = z.infer<typeof Redemption>;
export type Card = z.infer<typeof Card>;
export type EarnRule = Card["earn"][number];
export type Offer = z.infer<typeof Offer>;
export type Merchants = z.infer<typeof Merchants>;
export type Balances = z.infer<typeof Balances>;
export type Received = z.infer<typeof Received>;
export type Config = { cards: Card[]; offers: Offer[]; merchants: Merchants };
