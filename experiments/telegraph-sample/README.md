# Telegraph sample app

A small TypeScript app for Telegraph Season II (H2). It does the basic things an app does on Telegraph:

1. **Discover** intents, their schemas and leaderboards (free).
2. **Quote** a request: the node validates params and returns a price (free).
3. **Ask** (paid, about $0.01): pay by escrow or x402, get the result, `field_status` and a receipt.
4. **Hand results to agents** that act on them:
   - `agent treasury`: a rule-based agent that buys 3 intents in parallel (BTC price, ETH price, Ethereum gas) and returns REBALANCE / HOLD / WAIT / ABSTAIN.
   - `agent claude`: Claude gets Telegraph as tools (`find_intents`, `get_intent`, `ask_intent`), picks the intents a task needs, buys them and answers from the results with receipts.

Background: [../../docs/Telegraph Protocol - How It Works.md](../../docs/Telegraph%20Protocol%20-%20How%20It%20Works.md).

## Run it

```bash
cd experiments/telegraph-sample
npm install
cp .env.example .env
npm run tg                       # help
```

With no `PRIVATE_KEY`, everything free still works and paid steps stop at the quote (a dry run):

```bash
npm run tg -- intents weather
npm run tg -- intent GAS_PRICE_GENERAL
npm run tg -- quote CRYPTO_PRICE_USD '{"symbol":"BTC"}'
npm run tg -- agent treasury
```

## Wallet setup (for paid asks)

All on Ethereum Sepolia, with test tokens. Use a burner key.

```bash
npm run tg -- wallet new         # paste the PRIVATE_KEY line into .env
# get some Sepolia ETH for gas from any Sepolia faucet
npm run tg -- wallet mint 10     # 10 test USDC (anyone can mint it)
npm run tg -- wallet deposit 2   # 2 USDC into escrow, so asks skip the per-call on-chain transfer
npm run tg -- wallet status
```

Then:

```bash
npm run tg -- ask CRYPTO_PRICE_USD '{"symbol":"ETH"}'
npm run tg -- agent treasury
npm run tg -- agent claude "Is it warmer in Sydney or London right now, and by how much?"
```

`agent claude` also needs Anthropic credentials (`ANTHROPIC_API_KEY` in `.env`, or `ant auth login`). It uses `claude-opus-5-5`.

## Payment

`TELEGRAPH_PAYMENT=auto` (the default) tries escrow first and falls back to x402:

| Rail | Header | Settles | Receipt header |
|---|---|---|---|
| escrow | `X-PAYMENT` (signed message, `personal_sign`) | once per epoch, batched | `X-PAYMENT-RESPONSE` |
| x402 `exact` | `PAYMENT-SIGNATURE` (EIP-3009 USDC transfer) | on-chain, per call | `X-TELEGRAPH-RECEIPT` |

`MAX_SPEND_USD` (default $0.10) caps what one run can spend. Asks are refused once the cap would be passed.

## Files

| File | What it does |
|---|---|
| [src/telegraph.ts](src/telegraph.ts) | Client: discovery, `quote()`, `ask()` with escrow/x402, receipts, `fieldsOk()` |
| [src/agents/treasury-agent.ts](src/agents/treasury-agent.ts) | Rule-based agent. `decide()` is a pure function from signals to a decision |
| [src/agents/claude-agent.ts](src/agents/claude-agent.ts) | Claude tool-use agent (SDK tool runner) |
| [src/wallet.ts](src/wallet.ts) | Burner key, mint, escrow deposit, balances |
| [src/cli.ts](src/cli.ts) | Commands |

## Things to know

- **Only trust fields marked `ok`.** A miner that answers 200 with an error inside still counts as delivered and is billed. Both agents check `field_status` before using a value.
- **Bad params are free.** They are refused with `400 invalid_params` before payment, so `quote` doubles as a validator.
- **Requests are public.** Questions show up in the Daemon feed with the paying wallet. Keep private data out of params.
- **The node** is `http://13.237.89.59:7148`, which works from here. `devnode.telegraphprotocol.com` timed out.
- **Intent names on the live node** mostly end in `_GENERAL` (for example `GRID_POWER_PRICE_GENERAL`). Use `npm run tg -- intents <word>` to find them.
- **`FX_NOW_EUR` answers were reported inverted** in a docs audit. Sanity-check FX values.
