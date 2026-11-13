# Sell stage: decisions, assumptions, limitations

Owner files: `src/stages/sell.ts`, `src/engine/netback.ts`, `src/fallback/{fx,prices,freight}.ts`, `test/sell.test.ts`, `scripts/try-sell.ts`.

## What it does

`runSell(farmId, { crop, quantity_kg, max_markets?, concurrency?, rules?, now? })` picks candidate export markets, buys a price, FX, freight/transit, port congestion and delay risk for each through `buy()`, computes the netback (the money that reaches the farmer per kg) with pure functions, compares it with the domestic price, gives each market a verdict and ranks them. The report is saved with `saveReport(farmId, "sell", ...)`. The extra options are optional; `rules` lets tests pass inline crop/market fixtures.

## Candidate markets (revised after review: import share first)

The first version took the 5 nearest ports. The review showed why that is wrong: for a Sorriso soybean farm it priced Durban, Manzanillo, Valencia, Mombasa and Genoa, and left out China, which takes about 65% of world soybean imports.

Now:
- **Eligible markets:** markets whose `imports` contain the crop id or its category, minus the farm's own country. A market is keyed by country + port; `markets.json` has two US ports.
- **Trade data:** when there are more eligible markets than the cap (`max_markets`, default 5), the stage gets each country's imports of the crop's HS6 code. It goes through `buy("TRADE_FLOW_IMPORTS", {hs_code, commodity, flow, partner}, {quoteOnly: true, fallback})`; see "Trade data" below.
- **Slots:** `chooseMarkets` (engine/netback.ts) fills `max - 2` slots in descending import value, one port per country. The port is the first one listed in the rule file, or the nearest when several have the same value. The last 2 slots (`DISTANCE_SLOTS`) go to the nearest remaining ports, so a close, cheap-to-reach market is still compared.
- **Fewer importers than slots:** distance fills the rest. Crops without trade data use distance only, and the assumptions say so.
- **Every option carries `selected_because`, also the first `why` line.** Examples:
  - "import rank 1 among the eligible markets: CN imported USD 52.73 bn of this crop in 2024 (65.3% of world imports, UN Comtrade, HS 120190)"
  - "nearest remaining port: 1,509 km great-circle from the export port (no import figure reported for this country in the trade data)"
- Each option also carries `import_share_pct`.

### Trade data
- **Live source: UN Comtrade public preview API.**
  - URL: `https://comtradeapi.un.org/public/v1/preview/C/A/HS?period=<year>&partnerCode=0&cmdCode=<HS6>&flowCode=M&includeDesc=true`
  - No key; at most 500 rows per call, which covers about 150 reporters.
  - Gives every reporting country's imports from the world, by value in USD (mostly CIF).
  - Tries the year before last, then the one before. A year with fewer than 60 reporters counts as still filling in and is skipped. Example: coffee 2024 was skipped, 2023 used.
  - Verified live on 2026-11-12 (soybean 2024: 139 reporters, China 65.3%).
- **Why it goes through `buy()` this way:** Telegraph has no trade-flow or import-volume intent; none of the 136 live intents fit. Following the "no-intent data through `buy()`" rule, it is a quote-only ask under the descriptive name `TRADE_FLOW_IMPORTS`. The quote fails (unknown intent), the ledger records that, and the free source answers.
- **Second fallback:** a static snapshot taken from the same API on 2026-11-12, in `src/fallback/trade.ts`. It holds the top 10 importers by value for 26 crops, all HS 2024: soybean, wheat, maize, rice, cotton, coffee_arabica, tea, banana, sugarcane (HS 170114, raw cane sugar), barley, sorghum, groundnut, chickpea, lentil, onion, potato, orange, apple, grape, mango, sesame, tomato, garlic, mustard_rapeseed, sunflower, chili_pepper. Cocoa is not a crop in `crops.json`.
- **Limitations:**
  - Countries that do not report to Comtrade have no import figure. The UAE does not report 2024, for example; such markets can only enter through the distance slots.
  - Import value is total world imports, not imports from the farm's country.
  - Re-exports (e.g. through the Netherlands or Belgium) count as imports.

## Data sources and how each live intent schema was used

Schemas checked with `curl http://13.237.89.59:7148/engine/v1/intents/<INTENT>` on 2026-11-12, and every param set validated with a free quote (all returned 402, meaning they were accepted).

| Need | Intent and params | `need` | Fallback |
|---|---|---|---|
| Destination price | `WEB_SEARCH_GENERAL {query}` (judgment; fields `answer`, `sources`, `brief`) | `answer` + sanity: the price parser must find a clear price | IMF PCPS world benchmark (below) |
| Domestic price | same intent, query "farm-gate or (mandi) wholesale price of <crop> in <country> per kg in <ccy>, <Month Year>" | same | Static official reference price (India MSP for wheat, paddy), or a benchmark that really is that country's domestic price (MCX India chana); otherwise none, so `null` |
| FX | `CURRENCY_EXCHANGE_CONVERT {from_currency:"USD", to_currency, amount:100}` (deterministic, `converted_amount`) | `converted_amount` + sanity vs reference | Frankfurter (ECB), then open.er-api.com |
| Freight + transit | `SHIP_RATE_ETA_GENERAL {origin, destination, weight_kg}` (`carrier`, `rate`, `currency`, `transit_days`, `eta`) | `rate`, `currency`, `transit_days` + sanity | Distance-based estimate (`src/fallback/freight.ts`) |
| Port congestion | `LIVE_PORT_CONGESTION_GENERAL {port}` (`wait_hours`, `congestion_level` low/moderate/high/severe, `vessels_waiting`) | `wait_hours`, `congestion_level` + range/enum check | none: `null` and a note |
| Delay risk | `SHIPMENT_DELAY_RISK_GENERAL {shipment}` (free-text shipment; `risk_level` enum, `delay_probability` 0-1, `factors`, `summary`) | `risk_level` | none: `null` and a note |

Odd things in the schemas:
- `CURRENCY_EXCHANGE_CONVERT`: the field description says "What 100 US dollars convert to in {key}", and its on-chain mapping is marked `ready: false` ("number field converted_amount has no decimals"). To match that description exactly, the stage always asks **from USD, amount 100** and divides by 100. Destination-to-USD is the inverse of the same rate, so one ask per currency serves both directions and every market sharing that currency. `maxAgeHours: 6` reuses a paid answer across runs.
- `SHIPMENT_DELAY_RISK_GENERAL` takes one free-text `shipment` string, not origin/destination. We send "<mode> shipment of <crop>, <origin port> (<country>) to <dest port> (<market>), departing <Month Year>". `MarketOption.delay_risk` is a number, so it gets `delay_probability` when present and in [0,1]; the `risk_level` grade goes in `why` and feeds the verdict. A grade is never turned into an invented probability.
- `SHIP_RATE_ETA_GENERAL` describes `weight_kg` as "Parcel weight", capped at 100,000. See freight below.
- `LIVE_SHELF_PRICE_GENERAL` (`product`, `store` -> `price`) is a retail shelf price at a named store. It does not fit a wholesale commodity import price, so it is **not used**.
- `CARRIER_SERVICEABILITY_GENERAL` (`carrier`, `area` = "address or postal code" -> `serviceable`) is parcel or last-mile serviceability. It cannot honestly answer "does a shipping line serve this port pair", so it is **not used**.
- `WAREHOUSE_INVENTORY_GENERAL` (`sku`, `warehouse` -> units on hand) needs a specific SKU and warehouse. "Wheat at Jebel Ali" has no meaningful SKU, and units are not tonnes, so it is **not used**.

### Why the sanity hook carries the parser

`buy()` only falls back when a Telegraph answer is untrusted. A search answer that comes back with every field `ok` but has no usable price would otherwise be "trusted" with nothing in it. So the price asks pass `sanity: answer must parse`. Then `buy()` uses the benchmark fallback by itself, and the paid-but-unusable answer stays in the ledger as evidence.

## Price fallback: choice and coverage

Investigated:
- **IMF PCPS via DBnomics** (`api.db.nomics.world/v22/series/IMF/PCPS/...`): key-less, but the copy is stale. The last observation is 2025-06, indexed 2025-07. **Rejected** because it is 17 months old.
- **World Bank Pink Sheet**: monthly, but only as an xlsx file whose URL changes with each release (`thedocs.worldbank.org/en/doc/<hash>-0050012026/related/CMO-Historical-Data-Monthly.xlsx`). Reading it would need an xlsx/zip parser (no new dependencies allowed) and scraping the current URL. DBnomics' `WB/commodity_prices` has only annual series and forecasts. **Rejected.**
- **IMF SDMX 3.0 API** (`https://api.imf.org/external/sdmx/3.0/data/dataflow/IMF.RES/PCPS/+/G001.<CODE>.USD.M?c[TIME_PERIOD]=ge:<YYYY-MM>`): key-less JSON, current (2026-M10 on 2026-11-12). Units come from the `CL_PCPS_INDICATOR` codelist (`/structure/dataflow/IMF.RES/PCPS/+?references=all`). **Chosen.** The "USD" transformation keeps each unit's scale (cents stay cents), so each series has a hand-checked factor to USD/kg.
- FAO FPMA / WFP: not tried in depth. FAO's tool is mostly retail and domestic markets behind an interactive UI, and the WFP API needs a key.

Coverage (`src/fallback/prices.ts`): wheat (US HRW Kansas City), maize/corn (US No.2 FOB Gulf), rice (Thai 5% broken; converted to a paddy equivalent at the FAO out-turn 0.67, milling cost not deducted), barley, oats (bushel 14.515 kg), sorghum (cents/lb), soybean, groundnut, chickpea (MCX India spot: really an Indian domestic price, so also used as the domestic price for IN farms), cotton (lint, cents/lb), coffee (arabica, cents/lb), cocoa, tea (Mombasa auction, cents/kg, made tea), banana (FOB US ports).

Deliberately not covered:
- tomato and apple: IMF only has a French consumer retail price, not comparable with a wholesale import price.
- orange: the IMF series is the FCOJ juice future, not fresh fruit.
- sugarcane: IMF has raw sugar, a processed product.
- sunflower and palm: IMF has the oils, not seed or fruit.

These crops get `null` prices when the search answer is not usable.

The benchmark is a **world export-side (FOB/exchange) price, not a destination price**. It is used on an FOB-parity basis (see "Netback" below): the same netback for every market, which are then ranked by import demand and freight. Each option's `why` says "world benchmark price (export-side, FOB/exchange-like), not a <country> quote (estimate)", and `assumptions` repeat it.

Static domestic reference (`REFERENCE` in prices.ts): India MSP wheat RMS 2026-27 Rs 2,585/qtl, paddy (common) KMS 2025-26 Rs 2,369/qtl, from PIB cabinet releases. These are procurement floors, not mandi quotes, and are labelled so. They go stale each season: the RMS 2027-28 wheat MSP may already have been announced and is not in the table.

## The price parser (`parsePriceExplained` in engine/netback.ts)

Rules:
1. A price is accepted only when one phrase has **a currency AND a per-weight unit**. A bare number, or a currency without a unit, gives `null`. Numbers such as years and percentages never stand next to a currency token, so they are ignored.
2. Currencies: symbols, codes and words for about 50 currencies (`$`, `US$`, `€`, `£`, `₹`/`Rs`, `¥`/`元`/`RMB`, `AED`/`dirhams`, `KSh`, `Tk`/`৳`, `E£`, `₫`, `cents`/`¢` (divided by 100), ISO codes). Ambiguous tokens (`$`, `dollars`, `Rs`, `¥`, `pesos`) resolve to the currency the query asked for when that is in the family, else USD/INR/CNY. Short Latin abbreviations (`LE`, `SR`, `RM`, `Rp`, `Tk`, `Rs`) must match case exactly.
3. Units: kg, g, tonne/ton/MT/t/吨 (1000), short ton, long ton, quintal/qtl (100), cwt (45.36), lb, jin/斤 (0.5), bushel (only with the crop's USDA bushel weight: wheat/soy 27.2155, maize/sorghum 25.4, barley 21.77, oats 14.515, rice 20.41; otherwise rejected), and counts ("per 90 kg bag", "per 100 kg"). The unit must follow a connector ("per", "a", "an", "/", "each", "every", "每"). "$300 at the port" is not "a t(onne)".
4. Unit before the price, in the same clause with no digits in between ("the price per quintal is ₹2,425") is accepted.
5. Ranges ("between EUR 240 and 260", "$0.95-1.10/kg") take the midpoint; ranges wider than 3x are rejected. "rose from $290 to $312" is read as a change, and the end value is kept.
6. Numbers: "2,275", "2,27,500" (Indian grouping), "0,45", "1.234,56", multipliers k/thousand/lakh/million.
7. Several prices: prefer those in the asked currency; if prices in that currency differ by more than 3x, return `null` ("conflicting"). Otherwise take the first.
8. After FX, a price outside 0.02-60 USD/kg is discarded with a note.

Known failure cases: French/Spanish connectors ("par kg", "por kg") are not recognised and give `null`. "pounds" as a currency is only recognised as "British pounds", "sterling" or "£", because "pound" is also a unit. A sentence giving a last-year price first and the current price second takes the first one if both have units and agree within 3x. Currency words such as "dong", "rand" and "lira" could match English words standing directly before a number.

## FX sanity

The reference rate (Frankfurter, else open.er-api) is fetched first. The Telegraph rate must be within 5% of it; if instead it is within 5% of 1/reference, it is rejected as **inverted** (the beta node was reported to invert `FX_NOW_EUR`). Rejected answers stay in the ledger and the fallback note carries the reason (tested). Without any reference only positivity is checked. The reference fetch itself is outside the ledger when Telegraph's answer is accepted; its provider and rate are printed in `assumptions`.

Frankfurter (`api.frankfurter.dev/v1`; `.app` now 301-redirects there) has no AED, SAR, KES, BDT, EGP or VND. open.er-api.com has all of them (checked live: AED 3.6725, BDT 124.6, EGP 53.35, SAR 3.75).

## Freight model (`src/fallback/freight.ts`)

`SHIP_RATE_ETA_GENERAL` is parcel-oriented. The stage asks for the actual quantity (capped at 100,000 kg), divides the rate by that weight and converts to USD. A quote is not believed when it is outside 0.003-15 USD/kg or more than 5x away from the distance estimate (a parcel or express rate for 20 t would be). In those cases the estimate is used and the reason is noted.

Estimate:
- `sea_km = great_circle(origin port, dest port) x 1.5`
- `USD/t = fixed + rate x sea_km`
- `days = ceil(sea_km / km_per_day + port_days)`
- Air uses a distance factor of 1.05 instead of 1.5.

| class | USD/t-km | fixed USD/t | km/day | port days | calibration target (2024-26 index levels) |
|---|---|---|---|---|---|
| bulk_dry | 0.004 | 8 | 578 (13 kn) | 4 | Supramax India->Europe ~USD 35-55/t (Baltic Exchange) |
| bagged_dry | 0.0065 | 20 | 500 | 5 | 20' box India->N. Europe USD 1,200-2,500 / ~21 t (Drewry WCI) |
| reefer | 0.016 | 40 | 500 | 5 | 40' reefer USD 4,000-6,000 / ~26 t (Xeneta, Drewry) |
| air_fresh | 0.3 | 200 | 8000 | 2 | Asia->Europe air USD 2-3.5/kg (TAC Index) |

The 1.5 factor is a middle value; real lanes range from about 1.1 (Mundra-Jebel Ali) to about 1.9 (via Malacca or the Cape). Treat the estimate as +/-40%. It is marked "estimate (rough, lower confidence)" in `why`. There is a coordinate table of about 120 ports, including all demo ports (Mundra, New Orleans, Mombasa). An unknown origin port falls back to the farm's coordinates; an unknown destination port gives `null` freight.

## Netback: price basis, inland haul, handling (revised after review)

The review found two errors in the first version:
- The IMF benchmarks are export-side prices: FOB Gulf, Kansas City, CBOT, Thai FOB. Using them as destination prices and then subtracting ocean freight was wrong in kind.
- The haul from farm to port was missing. For inland farms it is the largest cost: Sorriso to Santos is about 2,000 km by road.

**Price basis** (`PriceBasis`, shown per option as `price_basis` and `ocean_freight_in_netback`, and in `why`):
- `destination`: a wholesale or import price in the destination market (CIF-like), read from a paid search answer. **netback = price - ocean freight - handling - inland haul.**
- `benchmark_fob`: the IMF world benchmark (FOB or exchange-like). It is already a price at an export port, so **netback = price - handling - inland haul.** Ocean freight is not subtracted, because the FOB buyer pays it. Freight still sets transit days, the shelf-life check and the ranking.

On this basis every market nets the same, and the recommendation says so: "every destination nets the same before ocean freight ... ranked by how much of the crop each imports, then by ocean freight and transit". Ties are broken by import share, then cheaper freight, then shorter transit; an FOB seller cares about the depth of demand, not who pays the freight. The benchmark is not the price at the farm's own port either: origin basis (local premium or discount) is not modelled, and the assumptions say so.

**Inland haul** (`INLAND`, `inlandUsdPerKg`), shown as `inland_per_kg_usd` and its own `why` line:
- Distance: great-circle distance from the farm to the export port x 1.3 road factor.

| class | USD/t-km | fixed USD/t | mode |
|---|---|---|---|
| bulk_dry | 0.03 | 3 | truck/rail, bulk grain |
| bagged_dry | 0.04 | 4 | truck/rail, bagged |
| reefer | 0.065 | 6 | refrigerated truck |
| air_fresh | 0.08 | 8 | refrigerated truck to the airport |

- Calibration:
  - Brazil grain trucking, about USD 0.035-0.05/t-km (ESALQ-LOG surveys: Sorriso to Santos USD 70-100/t).
  - Indian rail, about USD 0.02-0.03/t-km.
  - US barge plus truck, about USD 0.02-0.03/t-km.
- Model results:
  - Sorriso to Santos: 66 USD/t.
  - Ludhiana to Mundra: 46 USD/t.
  - Ames to New Orleans: 57 USD/t. This is above the real Iowa-Gulf basis of about USD 35-45/t, because the model knows no barges.
- If the farm's port is missing from the port table (or unset), the nearest known port is used, and the inland `why` line says so.
- The domestic price is a local farm-gate or market price, so no haul is subtracted from it.

**Handling** (`HANDLING`) no longer includes the inland haul. Per-kg constants were cut accordingly:

| class | pct | usd_per_kg |
|---|---|---|
| bulk_dry | 3% | 0.012 |
| bagged_dry | 3% | 0.02 |
| reefer | 4% | 0.04 |
| air_fresh | 4% | 0.08 |

- The percentage covers insurance, finance and commission.
- The constant covers terminal handling, phytosanitary inspection, fumigation, and bags or cartons.
- Duties are not modelled.

The extra option fields (`inland_per_kg_usd`, `price_basis`, `ocean_freight_in_netback`, `selected_because`, `import_share_pct`) are declared on `SellOption` in engine/netback.ts. `runSell` returns `SellStageReport`, which is SellReport with `options: SellOption[]` and is assignable to SellReport. `types.ts` was not changed; adding these as optional fields on `MarketOption` would let the dashboard type them.

## Input validation and quantity notes

- `runSell` throws clear Errors for:
  - a quantity that is not a finite number, is 0 or less, or is above 200,000 t (`MAX_QUANTITY_KG`, about three Panamax cargoes);
  - a crop not in the rule database; the message lists example ids.
- `quantityNotes` adds a plain line to the assumptions instead of silently scaling:
  - a sea lot under 1 t is far below one container load (LCL, minimum charges);
  - a containerised lot under 10 t is under half a container;
  - a bulk lot under 5,000 t is far below a bulk cargo (it would be pooled by a trader);
  - a bulk lot above 80,000 t needs several sailings;
  - more than 20,000 t of container cargo would be contracted ahead with a line;
  - air freight above 100 t (several freighters) or under 100 kg (courier minimums).

## Verdict rules (`verdictFor`)

- **avoid** when any of these hold: shelf life fails (`transit + destination wait/24 + 3-day buffer > shelf_life_days`); the netback is below the domestic price; congestion is high or severe and the crop is perishable (reefer or air shipping, or shelf life of 30 days or less).
- **sell** when the netback is at least 1.15 x domestic and there is no blocker. A blocker is: a perishable with unknown transit, or delay risk graded high or severe. A blocker turns it into "consider".
- **consider** otherwise, including an unknown price ("price data unavailable") or an unknown domestic price.

An unknown port wait counts as 0 in the shelf-life check, and the `why` says so.

Ranking: sell, then consider with a known netback, then avoid with a known netback, each sorted by netback descending; unknown netbacks last. This is a slight refinement of "sell first, then by netback": an "avoid" never ranks above a "consider".

The recommendation is a template:
- best "sell" market, with the gain over home in % and in total;
- or "exporting does not beat the domestic price";
- or "no market clears the 15% margin";
- or "no domestic price, cannot say";
- or "not enough price data".

## Real runs after the review fixes (2026-11-12, real rule files, wallet unfunded so every ask fell back; cost $0)

`CROPCYCLE_DB=data/try-sell.db npx tsx scripts/try-sell.ts ludhiana wheat 20000 ludhiana banana 10000 sorriso soybean 1500000 ames maize 500000 nakuru coffee_arabica 20000`; the DB was deleted afterwards. Every price below is the IMF benchmark on the FOB-parity basis, and markets were chosen by Comtrade import rank, then distance.

| Run | Price | Inland haul | FOB-parity netback | Markets, in rank order | Result |
|---|---|---|---|---|---|
| Ludhiana wheat, 20 t | 0.2175 USD/kg | 0.046 USD/kg | 14.37 INR/kg (0.153 USD) | Indonesia, China, Brazil by import rank; UAE and Bangladesh nearest | All "avoid" against MSP 25.85 INR/kg: "exporting does not beat the domestic price". Matches reality (India's MSP is above world prices). |
| Ludhiana banana, 10 t | 1.19 USD/kg | 0.098 USD/kg | 93.9 INR/kg | Saudi Arabia, UAE "consider" (10-15 days fits the 21-day shelf life); US, Germany, Japan (the top importers) "avoid" on shelf life (24-42 days) | No domestic price, so the recommendation cannot decide. |
| Sorriso soybean, 1,500 t | CBOT 0.4588 USD/kg | 0.066 USD/kg | 0.367 USD/kg = 2.04 BRL/kg = about R$122 per 60 kg sack | **China first** (65.3% of world imports), then Egypt, Japan, Mexico, South Africa | Real Sorriso farm-gate in November 2026 is about R$110-125 per sack, mainly CBOT minus the haul, so the order of magnitude is right. No domestic Brazilian price source, so no verdict. Quantity note: far below a bulk cargo. |
| Ames maize, 500 t | FOB Gulf 0.2169 USD/kg = 5.51 USD/bu | 0.057 USD/kg | 0.1415 USD/kg = 3.59 USD/bu | Japan, China, South Korea, Mexico, United Kingdom | Real Iowa cash is about 1.0-1.3 USD/bu under Gulf, so the haul is about 20% overstated (no barge model). |
| Nakuru arabica coffee, 20 t | ICO other milds 7.39 USD/kg | 0.034 USD/kg | 924 KES/kg | US, Germany, Italy (Comtrade 2023; 2024 had too few reporters), then Saudi Arabia and Durban nearest | Plausible. Kenyan AA auction lots usually sell above the "other milds" benchmark. |

## Limitations

- **Benchmark prices:**
  - Unfunded, every market gets the same world benchmark, so the netback cannot tell markets apart. The ranking is then import demand, then freight.
  - The benchmark is a world export price, not the price at the farm's own port (no origin basis).
- **Not modelled:** tariffs, import duties, quotas and export bans (India restricts wheat exports; not checked), quality grades and discounts, contracts, Incoterms other than the implied FOB, and payment risk.
- **Ocean freight:**
  - The distance estimate uses a flat 1.5 sea-route factor and a flat per-t-km rate. Very long hauls are overstated: Santos to Shanghai comes out at 119 USD/t, while real Panamax rates are about 35-60 USD/t, because that route is close to great-circle and long-haul bulk is cheaper per t-km.
  - This matters only on the destination-price basis, and for ranking ties.
  - `SHIP_RATE_ETA_GENERAL` is a parcel intent, hence the 5x-of-estimate guard.
- **Inland haul:** one road/rail rate per cargo class. There are no barge or rail-specific lanes, so US Midwest grain is about 20% overstated.
- **Trade data:**
  - Total world imports by value, not imports from the farm's country.
  - Non-reporting countries (e.g. the UAE in 2024) only enter by distance.
  - The snapshot covers 26 crops.
- **No free source:** port congestion and delay risk are `null` when unpaid, so the "high congestion with a perishable" rule never fires.
- **Domestic price:** India MSP for wheat and paddy only (stale each season), or a readable search answer; otherwise `null`, and no verdict beyond "consider".
- **Parser:** misses non-English connectors ("par kg", "por kg").
- **Untested live:** the paid search, freight, congestion and delay answers have only been exercised with the fake client.
