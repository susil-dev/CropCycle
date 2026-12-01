# CropCycle: submission answers

Draft answers for the Season II submission form, Apps & Agents track, mission 06 (Resources and Agriculture). Every figure here is either measured from this repo's ledger or marked as an estimate. Items marked **[you]** need the team to fill in or do.


## Links

| What | Link |
|---|---|
| Repository | https://github.com/susil-dev/CropCycle |
| App (read-only live snapshot) | https://cropcycle-app.netlify.app |
| Demo video (4:04) | https://drive.google.com/drive/folders/1xNe19wod1ZBI5dyHn7LX2wT3wzl1uIoF?usp=sharing |
| Miner (Miners track) | https://cropcycle-miner.netlify.app, on-chain registration 6308 |
| Evidence | [EVIDENCE.md](EVIDENCE.md), [MINER_AND_EVALUATOR.md](MINER_AND_EVALUATOR.md) |

## The five questions

### 1. Who is it for?

**Grain growers who make sowing, spraying and selling decisions on a weather app and instinct.** That is the mission's problem statement almost word for word ("decisions … made on instinct and a weather app"), and the mission names corn growers as one of its three buyers.

Who would pay, most likely first:

| Buyer | Why they would pay | Status |
|---|---|---|
| **Advisory services that already sell to farmers**: farmer producer organisations, input dealers, agronomy consultancies | They advise hundreds of farms each and need a per-farm plan, alerts and an audit trail they can stand behind. CropCycle's cost scales per farm (about $7 a season, below), so it fits a per-farm subscription they already charge. | Hypothesis. **No conversation yet [you].** |
| **Mid-size grain farms** (tens to hundreds of hectares) | One avoided mistake per season (a spray before a storm, sowing into a frost, selling below a reachable export price) is worth far more than the cost. | Hypothesis. |
| Smallholders directly | The value is there but they will not hold a crypto wallet; they are reached through the first row. | Not targeted directly. |

### 2. What does it improve?

Three decisions in one crop cycle, each made from bought, checkable data instead of a hunch:

- **What to sow, and when.** Ranks 49 crops (FAO ECOCROP requirements) against the location's season climate, soil, forecast, storm risk, air quality and pest reports, and suggests intercrops. It refuses to recommend when the season is wrong (Iowa in November) and gives the earliest workable date instead.
- **What is happening in the field.** A daily record, alerts (storm, frost, heat, waterlogging, dry spell, poor air, disease-favouring weather before symptoms show), growth stage by degree days, and a leaf-photo check with remedies.
- **Where to sell.** Ranks export markets by the money that reaches the farm after currency conversion, inland haul, ocean freight and handling, against the home price, and rules out markets the product cannot reach within its shelf life.

Each number in each report carries its source (Telegraph paid, reused, a named public fallback, or unavailable), and every request is in a ledger with its receipt.

### 3. What does it do today? Proof of Telegraph use, spending and latency

**Today, honestly:**

- Works end to end on three demo farms and any farm a user adds, on the CLI and a local dashboard (read-only hosted snapshot: https://cropcycle-app.netlify.app). 235 tests pass.
- **Telegraph use:** every data request is first sent to the live H2 node as a quote (free; it also validates the request). Paid asks: **55 on 2026-11-14, $0.55 in test USDC, all settled on chain by x402** (receipts in [EVIDENCE.md](EVIDENCE.md)). 21 answers passed the app's checks and were used; 34 were billed, rejected and replaced by a free public API, and every report says which is which.
- **Contribution back to the network:** 199 evaluation rows for six intents a farm app needs, signed by the app's wallet and accepted (eligible) by the node; five new farm intents proposed on chain on 14 Nov, but to the contract retired on 17 Nov, so they are stranded; a re-send is ready. Since 1 Dec: our own miner (registration 6308, 5 intents) and 86 more evaluation rows (all accepted). Details: [EVIDENCE.md](EVIDENCE.md).

**Spending (measured asks per report, at the H2 price of $0.01 per ask):**

| Report | Paid asks | Cost |
|---|---|---|
| Crop plan | 7 (+1 optional wording) | $0.07 |
| Daily check | 4 to 5 (pest news every 3rd day) | about $0.045 |
| Leaf photo | 1 when the photo is at a public URL; 0 otherwise | $0.00 to $0.01 |
| Sell analysis | up to 25 (5 markets) | up to $0.25 |
| **One farm, one 150-day season** | about 690 | **about $7** |

The daily check is 95 % of the cost. Repeat asks inside a few hours reuse the earlier paid answer. Above 1,000 requests a day on one intent, Telegraph's demand multiplier raises the price (1.5x), which a large deployment would hit.

**Latency:** a paid ask took a median of 24 s (10 s fastest, 44 s at the 90th percentile, 64 s slowest) over the 55 paid asks, including quote, payment and settlement. The free-fallback runs took 10 to 40 s for a plan and 5 to 15 s for a daily check, mostly waiting on public weather and soil APIs.

### 4. Why adopt, and what remains before production?

Why: the farm logic is ordinary; what is new is that each input is **bought per request from whichever provider currently ranks best, with a receipt**, and checked before use. An adviser can show a farmer exactly which data a recommendation stood on, and the app keeps working (on labelled fallbacks) when a provider fails.

Before production:

1. **Paid answers that pass the checks.** Most farm intents were unranked on the test network, and two (air quality, image captioning) return untyped answers. Since 2026-12-01 the app reads the AQI out of an untyped answer and checks its range; image captions are still not trusted. Better miners and response formats on those intents are needed; the evaluation material this project uploaded is a step toward ranking them.
2. **Local agronomy.** Crop data is species-level; growing-degree-day totals are textbook values. A pilot needs local cultivar calendars and an agronomist's review of the rules.
3. **The photo model** is reliable on lab photos only (3 of 26 field photos correct). It needs field-photo training data or a better vision provider on Telegraph.
4. **Prices.** Destination prices come from web-search answers or a world benchmark; a real commodity-price intent is needed (one is among the five proposed).
5. **Mainnet**: real USDC, and a key held by the adviser's system, not a file.

### 5. How can someone try it, and who maintains it?

```bash
git clone https://github.com/susil-dev/CropCycle && cd CropCycle/apps/cropcycle
npm install
npm run cc -- farm demo && npm run cc -- plan 1
npm run serve        # http://localhost:8787
```

No wallet needed to try it; [TUTORIAL.md](TUTORIAL.md) adds funding and verifying a paid request. Maintained by **[you: team name, contact]**.

## Demo video script (2 to 5 minutes)

The rules suggest: problem, Telegraph request, intelligence and provider evidence, observed cost, result, how to try it.

1. **Problem (20 s).** A Punjab wheat grower in November: what to sow, is a storm coming, where to sell. Today: a weather app and the neighbour's advice.
2. **Telegraph request (40 s).** `npm run cc -- quote STORM_ALERT_GENERAL '{"location":"Ludhiana, India","window_hours":72}'`, then `cycle 1` running. Point at the 402 quote and the payment.
3. **Evidence (60 s).** `npm run cc -- ledger --paid`: intent, miner, rail, cost, receipt. Then `curl <node>/engine/v1/signal/<hash>` to show the network's own record. In the dashboard, the Requests tab.
4. **Cost (20 s).** Total spent for the whole cycle; the per-season estimate above.
5. **Result (60 s).** The plan (winter crops, with reasons), the Iowa refusal, a daily alert, the tomato sell report ruling out markets by shelf life.
6. **Try it (20 s).** The five commands above.

## Public updates to post **[you]**

The growth criteria want at least three original updates on separate dates, with the prize incentive disclosed and @Telegraphprotoc tagged. Drafts, to edit in your own voice:

1. **Build start.** "Building CropCycle for @Telegraphprotoc Season II: a farm agent that buys its weather, storm, satellite and freight data per request, $0.01 an ask, with a receipt for each. First finding: most farm intents on the test network are unranked because their evaluation pools have under 5 contributors, so we added 199 rows to six of them. (Hackathon entry; prizes involved.)"
2. **First paid cycle.** The ledger screenshot, total cost, one surprise from the paid answers (which ones failed the field check and why).
3. **Tutorial.** Link to TUTORIAL.md, and the one reusable piece: the `buy()` pattern (cache, pay, check `field_status`, fall back, log), asking another developer to reproduce a paid request and post their `signal_hash`.

## Checklist **[you]**

- [x] Fund the wallet, run `cycle`, record receipts in EVIDENCE.md (done 2026-11-14)
- [x] Send the five intent proposals (done 2026-11-14; transactions in EVIDENCE.md). They went to the Diamond retired on 2026-11-17 and are not seen by any node.
- [ ] Re-send them to the new Diamond, or drop the claim (owner's decision; needs a test-USDC bond)
- [ ] Give the judges access to the repo (private for now); star `github.com/telegraphprotocol/bounties`
- [x] Record the video (done 2026-12-01: https://drive.google.com/drive/folders/1xNe19wod1ZBI5dyHn7LX2wT3wzl1uIoF?usp=sharing)
- [ ] Post three updates on separate dates
- [ ] One outside developer reproduces a paid request
- [ ] Two or three farmers or advisers try a plan; note what they said
