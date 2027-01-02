# Cardsharp

Self-hosted helper that answers "which card (and which shop) gives me the most back on this purchase, right now?"
It knows each card's earn rates, caps, milestones, fees and current offers (from YAML files you own) and how much of each
cap you've already used (from your self-hosted [Actual Budget](https://actualbudget.org)). No email/SMS reading, no cloud.

- **Cards**: per-card statement cycle, pay-by date for a purchase today, credit limit available (or the debit card's
  account balance), cap used/left, milestone progress, unclassified spend, and an estimated points/coins balance.
  - Limits: `limit` in the card file, and what you owe comes from the card's Actual account balance, so logged
    purchases count right away. Best card ranks cards that can't cover a purchase last.
  - Points: enter the balance from a statement or the bank's app ("Update points balance", saved to
    `data/balances.yaml`). The app then adds points earned since that date and subtracts points spent (logged with
    "Points/coins used"). Re-enter it now and then to correct drift (birthday bonuses, expiry, rounding). Use the
    statement date as the date, since banks usually credit points at the statement.
- **Best card**: one row = best card for a spend; several rows = compare shops (e.g. TV at Amazon ₹54,990 vs Croma ₹55,990).
  Leave the shop blank and pick a category for generic spend ("grocery, ₹2,000").
- **Log**: writes a card purchase into Actual immediately so caps stay current between your weekly imports. When the bank
  statement row is imported later, Actual merges it into this entry and keeps its notes (verified against Actual 27.1).
  Paid part with points or coins (e.g. ₹650 at BigBasket = 150 NeuCoins + ₹500 on the card)? Log the ₹500 the card
  paid and put 150 in "Points/coins used": rewards are earned on ₹500 and the coin balance drops by 150.
- **Redeem**: enter a points balance and get the best way to spend it: every redemption option ranked by ₹/point after
  fees and limits (minimum points, monthly caps, "max 70% of a booking"), plus a best-first plan. Untick options you
  don't want; add a planned purchase amount for options that can only pay part of one. Cards that list `redemptions`
  show up here; dual cards on one Actual account share one pool. The balance starts from the dashboard estimate.
- **Transactions**: every transaction of a card in a statement cycle, with how the app classified it (Actual
  category → merchant · category · channel), the rule it earned under and the reward. Per cycle: what the app expects
  vs the cashback the bank credited in the next cycle (points cards: compare with the statement).
  - Fix a row in place: assign its payee to a merchant (a new one or an existing one, whose regex is extended), or map
    its Actual category. Fixes are written to `merchants.yaml` (comments kept) and checked like a Rules save.
  - Debit cards with `actual_match`: the account rows it leaves out, and a box to test another pattern before you
    change it in the card file.
- **Rules**: edit any rule file (or start a new card) in the browser, handy for adding an offer from your phone.
  Each save is checked against all rule files first and refused if anything is wrong; edits made elsewhere since you
  opened the file are never overwritten.

## Setup (home server, Docker)

```sh
cp -r data.example data      # then edit: one file per card in data/cards/, plus offers.yaml and merchants.yaml
cp .env.example .env         # Actual URL, password, sync ID; set APP_PASSWORD
docker compose up -d --build # → http://<server>:3000
```

- Each card's `actual_account` must equal the account's name in Actual exactly.
- Android: open the URL in Chrome (LAN or Tailscale) → menu → *Add to Home screen*.
- `@actual-app/api` must match your Actual server version: `npm install --save-exact @actual-app/api@<server version>`, then rebuild.
- Rule edits apply on the next page load (no restart). `data/` is git-ignored here; make it its own git repo for history.
- The container runs as uid 1000 (or compose `user:`) and must be able to write `data/` for the Rules page.

### Prebuilt image behind a reverse proxy

Pushing a `v*` git tag runs the tests and publishes `ghcr.io/vismay-vakharia/cardsharp:<version>` and `:latest`
(`.github/workflows/docker.yml`); pushes to `main` build nothing. The image holds no rules or secrets: those come from the mounted folder and
env. Example next to Actual and Traefik on a shared `proxy` network:

```yaml
services:
  cardsharp:
    image: ghcr.io/vismay-vakharia/cardsharp:latest
    container_name: cardsharp
    restart: unless-stopped
    user: 1000:1000                          # owner of the data folder
    environment:
      ACTUAL_SERVER_URL: http://actual:5006  # Actual's container name on the shared network
      ACTUAL_PASSWORD: ${ACTUAL_PASSWORD}
      ACTUAL_SYNC_ID: ${ACTUAL_SYNC_ID}
      APP_PASSWORD: ${APP_PASSWORD}
    volumes:
      - ./data:/data                         # the only thing to back up
    networks: [proxy]
    labels:
      - traefik.enable=true
      - traefik.http.routers.cardsharp.rule=Host(`cards.example.com`)
      - traefik.http.routers.cardsharp.entrypoints=websecure
      - traefik.http.routers.cardsharp.tls.certresolver=letsencrypt
      - traefik.http.services.cardsharp.loadbalancer.server.port=3000
networks:
  proxy:
    external: true
```

Update with `docker compose pull && docker compose up -d`. Upgrade Actual and Cardsharp together (see the version
note above). Keep `APP_PASSWORD` set, and prefer LAN/VPN-only access: the app can write to your budget.

## Writing rules

The examples in `data.example/` use **illustrative** numbers: check them against your cards' current T&Cs.
An easy route: paste a card's T&C text into Claude Code and ask it to write the card file.

- `earn` rules: **first match wins**, so put exclusions and specific merchants before the catch-all base rule.
  A rule matches on `merchants`, `categories`, `channels` (all given keys must match).
- Earning: `rate: 0.05` (5% cashback, or points per ₹), or `points: 4, per: 150` (per full ₹150 block, floored).
- `bonus: true` on a rule: it stacks on top of the next matching rule instead of replacing it, and its `cap` covers only
  the bonus (e.g. "5X at partners, extra points capped at 5,000/month, base keeps earning").
- `min_txn` on a rule: purchases (and refunds) under it earn nothing. `round_down: true` on a card: each transaction's
  reward is cut to a whole ₹/point, as SBI Cashback does. `round_nearest: true` on a rule rounds to the nearest instead.
- `off_statement: true` on a rule: the reward is real but credited somewhere other than the card statement (e.g. Tata Neu
  adds its extra 1% on UPI in its own app), so the Rewards page's bank check leaves it out.
- `cap`: `{amount, period, group}`. Amount is in reward units (₹ or points). Rules sharing a `group` share one cap.
  Periods: `statement`, `calendar_month`, `quarter`, `anniversary_year`.
- `actual_match` (regex) on a card: only transactions in its Actual account whose payee, bank description or notes match
  count as this card's, for a debit card on a savings account. Purchases logged with the card always count. Cards that
  share one bill (dual cards) can simply point at the same account.
- `limit` (₹) on a credit card. `limit_group: <name>` on cards that share one limit but have separate bills; cards on
  the same Actual account share automatically.
- Channels are free-form: anything used in rules (e.g. `upi-tata-neu`, `amazon-pay`) shows up in the pickers.
- `reward.redemptions` (points cards): `name: 0.25` (₹/point), or
  `{value, min_points, max_points_per_month, max_share, fee, note}` for the Redeem page. `value_per_point` is what the
  Best card page uses.
- `milestones` (including an annual-fee waiver as a ₹ value), `fees` (rent, forex markup; include GST in the percent).
- `offers.yaml`: card/bank/network/tier eligibility, `min_txn`, `percent`/`flat` with `max`, `instant` or `cashback`,
  validity dates, `max_uses`, and `stacks: true` for ones that add on top of the best other offer.
- `merchants.yaml`: merchant tag → category, payee regex (matched against Actual payees), default channel, and optionally
  `cards: [ids]` if only those can pay there (a bank's own travel portal). Give in-store places `channel: offline`.
  UPI channels are offered only to RuPay credit cards;
  plus `categories_from_actual` (your Actual category → spend category) as a fallback for unmatched payees. Map a
  category to `ignore` to drop its transactions (card fees, interest). Rules can always use the standard categories
  (`CATEGORIES` in `src/lib/schema.ts`); any other name a merchant or mapping uses also becomes valid.

The app rejects rule files with typos (an unknown merchant or category in a rule is an error, not a silent mismatch).

## How it reads Actual

Card bill payments (transfers) are skipped, except on a debit card with `actual_match`: a bill paid with the debit
card counts as its spend, with category `card-bill`. Refunds reduce spend and cap usage. A credit with no known
merchant and an unmapped Actual category (e.g. a friend repaying into the card, categorised Shared) is skipped as a
payment, not a refund. A split transaction (your share
+ Shared) counts in full, since the bank rewards the whole charge, classified by its largest part whose Actual category
is mapped (so your share's category wins over an unmapped Shared). Dates are Indian time (`TZ` in the Dockerfile). Cashback/reward credits on a statement
(payee mentions cashback, reward, NeuCoins or redemption) are skipped, so they don't count as refunds. A transaction is classified by, in order:
`#cm-<merchant>` / `#cm-via-<channel>` / `#cm-offer-<id>` / `#cm-used-<card>-<points>` tags in its notes (Log writes these), the payee regex,
the Actual category mapping, else `other`. A bank description starting with `Upi-` (HDFC) sets the channel to `upi`, unless
a `#cm-via-` tag says otherwise.

## Rewards page

Shows what each category earned on each card over your whole Actual history, which rule applied, and what full caps
cost. It replays **today's** rules over old transactions, so spend from before a terms change is an estimate.

"A better card was available" replays every purchase, in order, on the card that would have given the most at that moment
after fees. Caps fill as purchases move, so the total was achievable. "Caps that filled up" shows when each cap ran out and
what it cost; that figure is higher, since it pretends the cap didn't exist. If you picked a card on purpose (a bank offer, or
the better card didn't work), open "Biggest single purchases" and mark it deliberate; it's saved to `deliberate.yaml`.

"Check against the bank" compares each statement cycle with what you received. Cashback credited to the card is found in
Actual; coins, points and Amazon Pay balance need one number per statement (coins earned, not your balance), saved to
`received.yaml`. If a cycle is off, open the card's detail to find the transactions on the wrong rule.

## Known simplifications

- A capped points rule caps the whole rule, not just the bonus part.
- Bank-imported transactions have no channel unless the merchant has a default one. For a card used mostly online, put
  the `channels: [offline]` rule first and leave the online rule without `channels`, so unknown rows count as online;
  then give in-store merchants `channel: offline` (Transactions page fix).
- A milestone's value counts only for the purchase that crosses it.
- No split payments across two cards or EMI modelling. Credited rewards are compared with credits found in the next
  cycle, so a card's `statement_day` must be right for that check to line up.
- Credit limit used is the Actual account balance, so it's as current as your last import plus logged purchases.
  Dual cards on one account (Sapphiro) replay the same transactions, so each shows the pair's combined spend.

## Development

```sh
nvm use && npm install
cp -r data.example data && cp .env.example .env   # leave Actual vars empty to run without Actual
npm run dev      # http://localhost:5173
npm test         # engine scenario tests
npm run check    # svelte-check / types
git config core.hooksPath .githooks   # once per clone: run both before every push
```

## License

MIT, see [LICENSE](LICENSE).
