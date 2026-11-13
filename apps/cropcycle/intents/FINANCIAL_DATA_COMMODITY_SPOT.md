# FINANCIAL_DATA_COMMODITY_SPOT

Status: simulated against the live Diamond (passes); not sent, the wallet holds no Sepolia ETH. Arguments: `FINANCIAL_DATA_COMMODITY_SPOT.json`. Send with `npx tsx scripts/propose-intent.ts FINANCIAL_DATA_COMMODITY_SPOT --send`.

## Purpose

The current spot or front-month futures price of a physical commodity (wheat, maize, soybeans, coffee, sugar, cattle, crude oil, copper, gold, ...) with its unit, optionally with the change over a stated period. The organisers' own list of capabilities with no intent named "commodity spot prices".

## Who else would use it

Traders and hedgers, grain merchants and exporters, food manufacturers pricing inputs, farmers choosing when to sell, treasury and procurement agents, DeFi protocols that settle against commodity prices, and macro dashboards. Today the nearest intents are `FINANCIAL_DATA_GENERAL` (market data and fundamentals beyond a single price), the `STOCK_PRICE` and `CRYPTO_PRICE` families, and `FX_NOW_*`; none of them answers "what does a bushel of wheat cost".

## Kind and prefix

`FINANCIAL_DATA` is a judgment prefix (kind 3): empty spec. There is no deterministic commodity prefix, and a new prefix needs the admin. If the admin later opens a deterministic `COMMODITY_PRICE` prefix, the intent can be re-proposed with a spec.

## Request (suggested; the admin sets the schema)

| param | type | meaning |
|---|---|---|
| `commodity` | string | Commodity name, for example "wheat", "Arabica coffee", "Brent crude" |
| `period_days` | integer, optional | Look-back for the change, 0 for none |

## Response (suggested)

| field | type | meaning |
|---|---|---|
| `commodity` | string | the commodity as priced |
| `price` | number | the price |
| `unit` | string | currency and unit, for example "USD per bushel" |
| `contract` | string | spot, or the front-month contract and its expiry |
| `as_of` | datetime | time of the quote |
| `change_pct` | number | change over the period, if asked |

## Spec

Empty: `(0,0,0,[],"","","","","")`.

## Example

Ask: "What is the current price of wheat per bushel, and how has it moved over the last week?"

Answer shape: `{"commodity": "Chicago SRW wheat", "price": 5.62, "unit": "USD per bushel", "contract": "front-month futures", "as_of": "2026-11-12T14:30:00Z", "change_pct": -1.4}`. Illustrative, not a fetched value.

## How it is scored

Ranked on question pairs; a pool is used once it has material from 5 contributors.

## Question-pair plan

A key-less source for dated closing prices is needed (candidates: Stooq daily CSV quotes for futures symbols, the World Bank Commodity Price Data "Pink Sheet" monthly series). Rows would be chosen = a stated price, unit and date from the source, rejected = another commodity's price or the right number with the wrong unit (cents versus dollars per bushel), labelled `public_api` with the exact URL. Not built: neither source was tested in this session, and a price row ages within hours, so it is not worth uploading before the intent exists.
