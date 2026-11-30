# Tutorial: a farm agent that pays for its own intelligence

This walks through CropCycle from a fresh clone to a paid, verifiable Telegraph request. It takes about 15 minutes. You need Node 22.5 or newer.

## What Telegraph does here

Telegraph is a marketplace where an agent pays a fraction of a cent for an answer, and the network routes the question to whichever provider (a "miner") currently ranks best for that kind of question. Each kind of question is an **intent**: a named contract with a fixed request and response shape.

CropCycle is the buyer. When it plans a crop it does not call a weather API it has hard-coded. It asks Telegraph for `WEATHER_FORECAST_GENERAL` with `{location, window_hours}`, pays about $0.01 in test USDC, and gets back the answer plus a receipt. The farm logic (which crop, which alert, which market) stays in the app; the data inputs are bought.

## 1. Look around for free

Discovery and price quotes cost nothing and need no wallet.

```bash
cd apps/cropcycle && npm install
npm run cc -- intents weather
npm run cc -- intent STORM_ALERT_GENERAL
npm run cc -- quote STORM_ALERT_GENERAL '{"location":"Nakuru, Kenya","window_hours":72}'
```

The quote prints the price (`$0.01`). A quote also validates your request: send a wrong param and the node answers `400 invalid_params` before any money moves.

```bash
npm run cc -- quote STORM_ALERT_GENERAL '{"location":"Nakuru, Kenya","window_hours":9999}'
```

## 2. Plan a crop without a wallet

```bash
npm run cc -- farm demo
npm run cc -- plan 3          # Nakuru, Kenya
```

Read the **Evidence** block at the bottom. With no funds, each line says `fallback: Open-Meteo …` and notes that Telegraph was quoted but not paid. Lines marked `unavailable` are things only Telegraph can answer (satellite findings, pest news); the plan leaves those factors out and lists that under Assumptions.

Try a farm of your own:

```bash
npm run cc -- farm add "My farm" -1.29 36.82 KE KES --location "Nairobi, Kenya" --area 3 --port Mombasa --irrigated no
npm run cc -- plan 4
```

## 3. Fund a testnet wallet

```bash
npm run cc -- wallet new
```

This writes a burner key to `.env` and prints only the address. Send that address a little Sepolia ETH from any Sepolia faucet (0.01 is plenty). Then:

```bash
npm run cc -- wallet mint 10     # test USDC; the contract lets anyone mint
npm run cc -- wallet status
```

Then `npm run cc -- wallet deposit 2` puts 2 USDC in escrow. On Ethereum Sepolia escrow is required: since 2026-11-17 the node offers x402 only on Base Sepolia and Solana, and this client signs x402 only for Ethereum Sepolia. Escrow asks need no on-chain transaction per request and settle once per epoch (3 hours on this node).

## 4. Make the agent pay

```bash
npm run cc -- cycle 3
```

This runs the whole loop with no further input: plan, record the top crop as sown, run the daily check, then rank export markets for the expected harvest. It is capped by `MAX_SPEND_USD` in `.env` (default $1.00); a full cycle is about 30 asks, roughly $0.30.

## 5. Inspect what was bought

```bash
npm run cc -- ledger --paid
```

Each row shows the intent, the miner that answered, the payment rail, the cost and the receipt hash. A row marked `untrusted` was paid for but failed the field check or a sanity check, so the agent used a fallback instead; that row is evidence of a quality gap on that intent.

Verify a paid request yourself, straight from the node:

```bash
npm run cc -- evidence                      # writes evidence/ledger-<time>.json
# take a signal_hash from a paid row:
curl -s http://13.237.89.59:7148/engine/v1/signal/<signal_hash>
# once the epoch has settled, the delivery's Merkle proof:
curl -s http://13.237.89.59:7148/v1/blocks/<epoch_id>/deliveries/<receipt_hash>
```

The dashboard shows the same thing under **Requests and receipts**:

```bash
npm run serve    # http://localhost:8787
```

## 6. Try to break it

- `npm run cc -- plan 2` (Iowa) in winter: it should refuse to recommend a crop to sow now, say why (too cold to establish), and give the earliest workable sowing date.
- `npm run cc -- sell 1 tomato 10000`: every distant market should be marked `avoid` because transit exceeds the shelf life.
- `npm run cc -- photo 1 test/fixtures/photos/tomato_late_blight.jpg --crop tomato`: a diagnosis with remedies. Without `--crop`, on a wheat farm, it should decline: the classifier does not cover wheat.
- Set `MAX_SPEND_USD=0.02` and run `cycle`: after two asks the cap is reached and the rest fall back, with the reason in the ledger.
- Unplug the network: the plan reports that climate data could not be fetched and recommends nothing, rather than guessing.

## 7. How to reuse the pattern

The part worth copying is [src/gateway.ts](../src/gateway.ts). One `buy(intent, params, {need, sanity, fallback})` call gives you: a cache of paid answers, payment, a check of the node's per-field status, your own sanity check, a free fallback, and a ledger row either way. Your app logic then only ever asks one question of a data point: `trusted` or not.

Two things learned the hard way on the test network:

- **A paid answer is not always a good answer.** A miner can reply `200` with an error inside and still be billed. Always check `field_status` for the fields you use.
- **Some intents publish no input schema** and refuse typed params (`400 no_input_schema`). Ask those with a plain-language `query` instead (`buy(..., { query: "…" })`).
- **Those intents have no response format either**, so their answers come back raw, with no `field_status`. To use one, pass a reader that pulls out the fields you need (`buy(..., { raw: rawAqi })`); the sanity check still applies.
