import fs from "node:fs";
import * as api from "@actual-app/api";
import {
  belongsTo,
  classify,
  isRewardCredit,
  splitCategory,
  type Txn,
} from "../engine";
import type { Config } from "../schema";

const env = process.env;
export const actualConfigured = () =>
  Boolean(env.ACTUAL_SERVER_URL && env.ACTUAL_PASSWORD && env.ACTUAL_SYNC_ID);

// @actual-app/api is a process-wide singleton: run calls one at a time.
let chain: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const r = chain.then(fn);
  chain = r.catch(() => {});
  return r;
}

let connected = false;
let lastSync = 0;
async function ready() {
  if (!connected) {
    const dataDir = env.ACTUAL_CACHE_DIR ?? ".actual-cache";
    fs.mkdirSync(dataDir, { recursive: true });
    try {
      await api.init({
        dataDir,
        serverURL: env.ACTUAL_SERVER_URL!,
        password: env.ACTUAL_PASSWORD!,
      });
      await api.downloadBudget(
        env.ACTUAL_SYNC_ID!,
        env.ACTUAL_E2E_PASSWORD
          ? { password: env.ACTUAL_E2E_PASSWORD }
          : undefined,
      );
    } catch (e) {
      await api.shutdown().catch(() => {});
      throw e;
    }
    connected = true;
  } else if (Date.now() - lastSync > 60_000) await api.sync();
  else return;
  lastSync = Date.now();
}

async function account(name: string) {
  const acct = (await api.getAccounts()).find((a) => a.name === name);
  if (!acct) throw new Error(`no Actual account named "${name}"`);
  return acct;
}

/** Card spend from Actual, classified for the engine. Card bill payments (transfers) are skipped. */
export const loadTransactions = (cfg: Config, since: string, until: string) =>
  exclusive(async () => {
    await ready();
    const [payees, cats] = await Promise.all([
      api.getPayees(),
      api.getCategories(),
    ]);
    const payeeName = new Map(payees.map((p) => [p.id, p.name]));
    const catName = new Map(cats.map((c) => [c.id, c.name]));
    const txns: Record<string, Txn[]> = {};
    const warnings: string[] = [];
    const balances: Record<string, number> = {};
    for (const name of new Set(
      cfg.cards.map((c) => c.actual_account).filter((a) => a !== undefined),
    ))
      try {
        balances[name] =
          (await api.getAccountBalance((await account(name)).id)) / 100;
      } catch (e) {
        warnings.push(`balance of "${name}": ${(e as Error).message}`);
      }
    const named = (id?: string) => (id ? catName.get(id) : undefined);
    const categoryOf = (t: {
      category?: string;
      subtransactions?: { category?: string; amount: number }[];
    }) =>
      t.subtransactions?.length
        ? splitCategory(
            t.subtransactions.map((s) => ({
              category: named(s.category),
              amount: s.amount,
            })),
            cfg.merchants,
          )
        : named(t.category);
    // Side lists for the Transactions page: rows a debit card's actual_match left out, and reward credits.
    type Row = Pick<Txn, "date" | "amount" | "payee" | "raw">;
    const skipped: Record<string, Row[]> = {};
    const credits: Record<string, Row[]> = {};
    const opened: Record<string, string> = {}; // the account's oldest row, opening balance included
    for (const card of cfg.cards) {
      if (!card.actual_account) continue;
      try {
        const rows = await api.getTransactions(
          (await account(card.actual_account)).id,
          since,
          until,
        );
        txns[card.id] = [];
        skipped[card.id] = [];
        credits[card.id] = [];
        if (rows.length)
          opened[card.id] = rows.reduce((a, t) => (t.date < a ? t.date : a), until);
        for (const t of rows) {
          // Transfers are card bill payments: skipped, except a debit card paying a bill (its actual_match decides).
          if (
            (t.transfer_id && !card.actual_match) ||
            t.starting_balance_flag ||
            named(t.category) === "Starting Balances" || // accounts opened by an import have no flag
            t.is_child ||
            !t.amount // zero-amount memo lines, e.g. the original amount of a foreign purchase
          )
            continue;
          const payee =
            (t.payee && payeeName.get(t.payee)) || t.imported_payee || "";
          const raw = t.imported_payee ?? undefined;
          const row = { date: t.date, amount: -t.amount / 100, payee, raw };
          if (!belongsTo(card, { payee, importedPayee: raw, notes: t.notes })) {
            skipped[card.id].push(row);
            continue;
          }
          if (
            isRewardCredit({ amount: row.amount, payee, importedPayee: raw })
          ) {
            credits[card.id].push(row);
            continue;
          }
          const actualCategory = categoryOf(t);
          const c = classify(
            { payee, importedPayee: raw, notes: t.notes, actualCategory },
            cfg.merchants,
          );
          if (c.category === "ignore") continue; // fees, interest: not spend
          // ponytail: a credit with no merchant and an unmapped category (e.g. a friend repaying into the card,
          // categorised Shared) is a payment, not a refund. Refunds keep the purchase's merchant or category.
          if (row.amount < 0 && !c.merchant && c.category === "other") continue;
          txns[card.id].push({
            ...row,
            id: t.id,
            actualCategory,
            ...(t.subtransactions?.length && { split: true }),
            ...c,
            ...(t.transfer_id && { merchant: null, category: "card-bill" }),
          });
        }
      } catch (e) {
        warnings.push(`${card.id}: ${(e as Error).message}`);
      }
    }
    return { txns, warnings, balances, skipped, credits, opened };
  });

export const listCategories = () =>
  exclusive(async () => {
    await ready();
    return (await api.getCategories()).map((c) => ({ id: c.id, name: c.name }));
  });

/** Writes a purchase into the card's Actual account. A later bank import reconciles against it. */
export const logPurchase = (
  accountName: string,
  t: {
    date: string;
    amount: number;
    payee: string;
    category?: string;
    notes: string;
  },
) =>
  exclusive(async () => {
    await ready();
    const acct = await account(accountName);
    const res = await api.importTransactions(acct.id, [
      {
        account: acct.id,
        date: t.date,
        amount: -Math.round(t.amount * 100),
        payee_name: t.payee,
        category: t.category || undefined,
        notes: t.notes,
        cleared: false,
      },
    ]);
    if (res.errors?.length)
      throw new Error(res.errors.map((e) => e.message).join("; "));
    await api.sync();
    lastSync = Date.now();
  });
