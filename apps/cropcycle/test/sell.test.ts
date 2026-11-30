// Sell stage tests: price parser, netback maths, verdicts, ranking, FX sanity,
// freight estimate, and runSell end to end with a fake Telegraph client and a
// stubbed fetch (no network, no wallet). Rule fixtures are inline.

import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { addFarm, latestReport, useMemoryDb } from "../src/db.js";
import { setTelegraph } from "../src/gateway.js";
import {
  BUSHEL_KG,
  buildOption,
  handlingUsdPerKg,
  netbackUsdPerKg,
  parseNumber,
  parsePrice,
  parsePriceExplained,
  rankOptions,
  recommend,
  shelfLifeOk,
  verdictFor,
  type OptionInput,
} from "../src/engine/netback.js";
import { fxSanity, resetFxCache } from "../src/fallback/fx.js";
import { estimateFreight, estimateFreightBetween, greatCircleKm, portCoords } from "../src/fallback/freight.js";
import { benchmarkFor, referencePrice, resetPriceCache } from "../src/fallback/prices.js";
import { candidatesFor, eligibleMarkets, runSell } from "../src/stages/sell.js";
import { resetTradeCache, snapshotImports } from "../src/fallback/trade.js";
import { DISTANCE_SLOTS, MAX_QUANTITY_KG, chooseMarkets, inlandUsdPerKg, quantityNotes, validateQuantity } from "../src/engine/netback.js";
import type { CropRule, MarketOption, MarketRule, SellReport } from "../src/types.js";

// ---------- fixtures ----------

function crop(over: Partial<CropRule>): CropRule {
  return {
    id: "wheat", name: "Wheat", scientific: "Triticum aestivum", category: "cereal", family: "Poaceae",
    temp_opt_min: 15, temp_opt_max: 23, temp_abs_min: 5, temp_abs_max: 30, rain_opt_min: 400, rain_opt_max: 900, rain_abs_min: 250, rain_abs_max: 1600,
    ph_opt_min: 6, ph_opt_max: 7.5, ph_abs_min: 5, ph_abs_max: 8.5, soil_textures: ["medium"], cycle_days_min: 120, cycle_days_max: 160,
    gdd_base_c: 0, gdd_to_maturity: 2000, stages: [], nitrogen_fixer: false, frost_tolerant: true, drought_tolerance: "medium", waterlogging_tolerance: "low",
    ozone_sensitivity: "medium", intercrops: [], key_pests: [], typical_yield_t_ha: 3.5, hs_code: "100199", shipping: "bulk_dry", shelf_life_days: 365, sources: [],
    ...over,
  };
}
const WHEAT = crop({});
const TOMATO = crop({ id: "tomato", name: "Tomato", category: "vegetable", family: "Solanaceae", shipping: "reefer", shelf_life_days: 14, hs_code: "070200" });

const MARKETS: MarketRule[] = [
  { country: "NL", name: "Netherlands", currency: "EUR", port: "Rotterdam", imports: ["cereal", "vegetable"], requirements: ["EU MRLs"], sources: [] },
  { country: "AE", name: "United Arab Emirates", currency: "AED", port: "Jebel Ali", imports: ["wheat", "tomato"], requirements: ["Halal docs not needed for produce"], sources: [] },
  { country: "IN", name: "India", currency: "INR", port: "Mundra", imports: ["cereal"], requirements: [], sources: [] },
  { country: "JP", name: "Japan", currency: "JPY", port: "Yokohama", imports: ["fruit"], requirements: [], sources: [] },
];

const SOY = crop({ id: "soybean", name: "Soybean", category: "pulse", family: "Fabaceae", hs_code: "120190" });
const SOY_MARKETS: MarketRule[] = [
  { country: "ZA", name: "South Africa", currency: "ZAR", port: "Durban", imports: ["soybean"], requirements: [], sources: [] },
  { country: "MX", name: "Mexico", currency: "MXN", port: "Manzanillo", imports: ["soybean"], requirements: [], sources: [] },
  { country: "ES", name: "Spain", currency: "EUR", port: "Valencia", imports: ["soybean"], requirements: [], sources: [] },
  { country: "KE", name: "Kenya", currency: "KES", port: "Mombasa", imports: ["soybean"], requirements: [], sources: [] },
  { country: "IT", name: "Italy", currency: "EUR", port: "Genoa", imports: ["soybean"], requirements: [], sources: [] },
  { country: "US", name: "United States, West", currency: "USD", port: "Los Angeles", imports: ["soybean"], requirements: [], sources: [] },
  { country: "US", name: "United States, East", currency: "USD", port: "New York", imports: ["soybean"], requirements: [], sources: [] },
  { country: "CN", name: "China", currency: "CNY", port: "Shanghai", imports: ["soybean"], requirements: [], sources: [] },
];
const SORRISO = { name: "Sorriso", location: "Sorriso, Mato Grosso, Brazil", lat: -12.55, lon: -55.72, country: "BR", currency: "BRL", area_ha: 1000, port: "Santos" };

const FARM = { name: "Test farm", location: "Ludhiana, Punjab, India", lat: 30.9, lon: 75.85, country: "IN", currency: "INR", area_ha: 10, port: "Mundra" };

// ---------- 1. price parser ----------

describe("price parser", () => {
  const W = { bushel_kg: BUSHEL_KG.wheat };
  const cases: [string, object, { ccy: string; perKg: number } | null][] = [
    ["Wheat is trading at $312 per tonne FOB Black Sea.", {}, { ccy: "USD", perKg: 0.312 }],
    ["Import price is about USD 0.45/kg.", {}, { ccy: "USD", perKg: 0.45 }],
    ["The mandi price was Rs 2,275 per quintal this week.", { hint_currency: "INR" }, { ccy: "INR", perKg: 22.75 }],
    ["Prices were between EUR 240 and 260 a tonne in October 2026.", {}, { ccy: "EUR", perKg: 0.25 }],
    ["Futures settled at about 5.80 dollars a bushel.", W, { ccy: "USD", perKg: 5.8 / 27.2155 }],
    ["国内小麦价格约为¥3,100/吨", { hint_currency: "CNY" }, { ccy: "CNY", perKg: 3.1 }],
    ["每吨3100元", {}, { ccy: "CNY", perKg: 3.1 }],
    ["In November 2026 prices rose 5% to US$ 312 per metric ton, up from 2025 levels.", {}, { ccy: "USD", perKg: 0.312 }],
    ["The price per quintal is ₹2,425 under the MSP for 2026-27.", {}, { ccy: "INR", perKg: 24.25 }],
    ["Bananas: $0.95-1.10/kg wholesale; a container holds 18 t.", {}, { ccy: "USD", perKg: 1.025 }],
    ["Prices rose from $290 to $312 per tonne after the harvest.", {}, { ccy: "USD", perKg: 0.312 }],
    ["Cotton was 78 cents per pound.", {}, { ccy: "USD", perKg: 0.78 / 0.45359237 }],
    ["Rs. 2.3 lakh per tonne is quoted for basmati.", { hint_currency: "INR" }, { ccy: "INR", perKg: 230 }],
    ["KSh 4,500 per 90 kg bag at Nairobi.", {}, { ccy: "KES", perKg: 50 }],
    ["Price: 1,050 dirhams per tonne (about $286).", { hint_currency: "AED" }, { ccy: "AED", perKg: 1.05 }],
    ["Tomatoes cost 1,25 € per kg at Rungis.", {}, { ccy: "EUR", perKg: 1.25 }],
    ["Wheat in Australia: $350 per tonne.", { hint_currency: "AUD" }, { ccy: "AUD", perKg: 0.35 }],
    // must return null
    ["Wheat costs about 312 per tonne.", {}, null], // no currency
    ["Prices are around $312 in 2026, up 4%.", {}, null], // no unit
    ["Prices range from $100 to $900 per tonne.", {}, null], // range > 3x
    ["The price was $300 at the port in 2026.", {}, null], // "at" is not "a t(onne)"
    ["Futures settled at about 5.80 dollars a bushel.", {}, null], // bushel without a crop weight
    ["Wheat is $0.30/kg in one report and $3.00/kg in another.", {}, null], // conflicting
    ["No reliable data is available for this market.", {}, null],
  ];
  for (const [text, opts, want] of cases) {
    test(text, () => {
      const r = parsePriceExplained(text, opts);
      if (want == null) {
        assert.equal(r.price, null, `expected null, got ${JSON.stringify(r.price)}`);
        assert.ok(r.reason.length > 0);
      } else {
        assert.ok(r.price, r.reason);
        assert.equal(r.price!.currency, want.ccy);
        assert.ok(Math.abs(r.price!.per_kg - want.perKg) < 1e-6, `per_kg ${r.price!.per_kg} != ${want.perKg}`);
      }
    });
  }
  test("range keeps low/high", () => {
    const p = parsePrice("between EUR 240 and 260 a tonne")!;
    assert.equal(p.low, 240);
    assert.equal(p.high, 260);
    assert.equal(p.amount, 250);
  });
  test("parseNumber handles separators", () => {
    assert.equal(parseNumber("2,275"), 2275);
    assert.equal(parseNumber("2,27,500"), 227500);
    assert.equal(parseNumber("0,45"), 0.45);
    assert.equal(parseNumber("1.234,56"), 1234.56);
    assert.equal(parseNumber("1,234.56"), 1234.56);
  });
});

// ---------- 2. netback maths ----------

describe("netback", () => {
  test("destination basis: price - ocean freight - handling - inland", () => {
    // bulk: 3% + 0.012 USD/kg
    assert.ok(Math.abs(handlingUsdPerKg(0.3, "bulk_dry") - 0.021) < 1e-9);
    assert.ok(Math.abs(netbackUsdPerKg(0.3, 0.05, "bulk_dry", 0.04, "destination")! - (0.3 - 0.05 - 0.021 - 0.04)) < 1e-9);
    assert.equal(netbackUsdPerKg(null, 0.05, "bulk_dry"), null);
    assert.equal(netbackUsdPerKg(0.3, null, "bulk_dry", 0, "destination"), null);
    assert.equal(netbackUsdPerKg(0.3, 0.05, "bulk_dry", null, "destination"), null);
  });
  test("FOB benchmark basis: ocean freight is not subtracted", () => {
    const a = netbackUsdPerKg(0.3, 0.05, "bulk_dry", 0.04, "benchmark_fob")!;
    const b = netbackUsdPerKg(0.3, 0.5, "bulk_dry", 0.04, "benchmark_fob")!;
    assert.ok(Math.abs(a - (0.3 - 0.021 - 0.04)) < 1e-9);
    assert.equal(a, b);
    assert.ok(netbackUsdPerKg(0.3, null, "bulk_dry", 0.04, "benchmark_fob") != null); // freight unknown is fine on FOB basis
  });
  test("inland haul grows with distance; Sorriso -> Santos is USD 55-110/t", () => {
    const sorriso = inlandUsdPerKg(greatCircleKm([-12.55, -55.72], portCoords("Santos")!), "bulk_dry");
    assert.ok(sorriso.usd_per_kg > 0.055 && sorriso.usd_per_kg < 0.11, `${sorriso.usd_per_kg}`);
    assert.ok(inlandUsdPerKg(100, "bulk_dry").usd_per_kg < inlandUsdPerKg(1000, "bulk_dry").usd_per_kg);
    assert.ok(inlandUsdPerKg(1000, "reefer").usd_per_kg > inlandUsdPerKg(1000, "bulk_dry").usd_per_kg);
  });
  test("shelf life", () => {
    assert.equal(shelfLifeOk(10, 24, 14), true); // 10 + 1 + 3 = 14
    assert.equal(shelfLifeOk(10, 48, 14), false);
    assert.equal(shelfLifeOk(null, 0, 14), null);
    assert.equal(shelfLifeOk(10, null, 13), true);
  });
  test("buildOption converts to farm currency and totals", () => {
    const o = buildOption(input({ price_usd_per_kg: 0.3, freight_usd_per_kg: 0.05, usd_to_farm: 90, domestic_per_kg_farm: 20 }));
    const nb = 0.3 - 0.05 - 0.021; // inland_usd_per_kg not given -> 0
    assert.ok(Math.abs(o.netback_per_kg_usd! - nb) < 1e-4);
    assert.ok(Math.abs(o.netback_per_kg_farm_ccy! - nb * 90) < 1e-3);
    assert.equal(o.total_netback_farm_ccy, Math.round(nb * 90 * 1000));
    assert.equal(o.verdict, "consider"); // 20.61 INR/kg vs 20 at home: +3%, under the margin
    assert.equal(o.price_basis, "destination");
    assert.equal(o.ocean_freight_in_netback, true);
  });
});

function input(over: Partial<OptionInput>): OptionInput {
  return {
    market: MARKETS[0], crop: WHEAT, quantity_kg: 1000, farm_currency: "INR",
    price_local_per_kg: null, price_usd_per_kg: null, fx_rate_to_usd: null, usd_to_farm: 90,
    freight_usd_per_kg: 0.05, transit_days: 20, port_wait_hours: 24, congestion: "low", delay_probability: null, delay_level: "low",
    domestic_per_kg_farm: 15, notes: [], ...over,
  };
}

// ---------- 3. verdict rules ----------

describe("verdicts", () => {
  const base = { netback_farm: 30, domestic_farm: 20, shelf_life_ok: true, congestion: "low", delay_level: "low", perishable: false };
  test("sell when netback beats domestic by >= 15% with no blocker", () => assert.equal(verdictFor(base).verdict, "sell"));
  test("consider when gain under margin", () => assert.equal(verdictFor({ ...base, netback_farm: 22 }).verdict, "consider"));
  test("avoid when netback below domestic", () => assert.equal(verdictFor({ ...base, netback_farm: 19 }).verdict, "avoid"));
  test("avoid when shelf life fails", () => assert.equal(verdictFor({ ...base, shelf_life_ok: false }).verdict, "avoid"));
  test("avoid when congestion high and perishable", () => assert.equal(verdictFor({ ...base, congestion: "high", perishable: true }).verdict, "avoid"));
  test("high congestion alone does not block a non-perishable", () => assert.equal(verdictFor({ ...base, congestion: "high" }).verdict, "sell"));
  test("consider when price unknown", () => {
    const v = verdictFor({ ...base, netback_farm: null });
    assert.equal(v.verdict, "consider");
    assert.match(v.reasons[0], /price data unavailable/);
  });
  test("consider when domestic unknown", () => assert.equal(verdictFor({ ...base, domestic_farm: null }).verdict, "consider"));
  test("consider for perishable with unknown transit", () => assert.equal(verdictFor({ ...base, perishable: true, shelf_life_ok: null }).verdict, "consider"));
  test("consider when delay risk is high", () => assert.equal(verdictFor({ ...base, delay_level: "severe" }).verdict, "consider"));
});

// ---------- 4. ranking and recommendation ----------

describe("ranking", () => {
  const opt = (name: string, verdict: MarketOption["verdict"], nb: number | null): MarketOption =>
    ({ ...buildOption(input({})), name, verdict, netback_per_kg_farm_ccy: nb, netback_per_kg_usd: nb == null ? null : nb / 90 }) as MarketOption;
  test("sell first, then by netback, unknown last", () => {
    const r = rankOptions([opt("A", "consider", 25), opt("B", "sell", 20), opt("C", "consider", null), opt("D", "avoid", 40), opt("E", "sell", 30), opt("F", "consider", 28)]);
    assert.deepEqual(r.map((o) => o.name), ["E", "B", "F", "A", "D", "C"]);
  });
  test("recommendation names the best market and the gain", () => {
    const s = recommend([{ ...opt("Netherlands", "sell", 30), port: "Rotterdam" }], 20, "INR", 1000);
    assert.match(s, /Export to Netherlands via Rotterdam/);
    assert.match(s, /50%/);
    assert.match(s, /10,000 INR/);
  });
  test("recommendation says when exporting does not beat home", () => {
    assert.match(recommend([opt("X", "avoid", 10)], 20, "INR", 1000), /does not beat the domestic price/);
  });
  test("recommendation says when there is no price data", () => {
    assert.match(recommend([opt("X", "consider", null)], 20, "INR", 1000), /Not enough price data/);
  });
});

// ---------- 5. FX sanity ----------

describe("fx sanity", () => {
  test("accepts within 5%", () => assert.equal(fxSanity(93.0, 93.69), undefined));
  test("catches an inverted rate", () => assert.match(fxSanity(1 / 93.69, 93.69)!, /inverted/));
  test("rejects far-off rate", () => assert.match(fxSanity(80, 93.69)!, /away from the reference/));
  test("no reference: positivity only", () => {
    assert.equal(fxSanity(1.2, undefined), undefined);
    assert.ok(fxSanity(0, undefined));
  });
});

// ---------- 6. freight ----------

describe("freight estimate", () => {
  test("monotonic in distance for every class", () => {
    for (const cls of ["bulk_dry", "bagged_dry", "reefer", "air_fresh"] as const) {
      let prev = estimateFreight(0, cls, 1000);
      for (const km of [500, 2000, 5000, 10000, 18000]) {
        const e = estimateFreight(km, cls, 1000);
        assert.ok(e.usd_per_kg > prev.usd_per_kg && e.transit_days >= prev.transit_days, `${cls} ${km}`);
        prev = e;
      }
    }
  });
  test("plausible magnitudes Mundra -> Rotterdam", () => {
    const bulk = estimateFreightBetween("Mundra", "Rotterdam", "bulk_dry", 20000)!;
    const reefer = estimateFreightBetween("Mundra", "Rotterdam", "reefer", 20000)!;
    assert.ok(bulk.usd_per_kg > 0.02 && bulk.usd_per_kg < 0.1, `bulk ${bulk.usd_per_kg}`);
    assert.ok(reefer.usd_per_kg > 3 * bulk.usd_per_kg, `reefer ${reefer.usd_per_kg}`);
    assert.ok(bulk.transit_days > 10 && bulk.transit_days < 35);
  });
  test("port lookup is forgiving and falls back to farm coordinates", () => {
    assert.deepEqual(portCoords("Port of Rotterdam"), portCoords("rotterdam"));
    assert.deepEqual(portCoords("Jebel Ali Port, UAE"), portCoords("Jebel Ali"));
    assert.equal(portCoords("Atlantis"), undefined);
    const e = estimateFreightBetween("Atlantis", "Jebel Ali", "bulk_dry", 1000, [30.9, 75.85])!;
    assert.equal(e.origin_from, "farm");
    assert.ok(greatCircleKm([0, 0], [0, 1]) > 110 && greatCircleKm([0, 0], [0, 1]) < 112);
  });
});

// ---------- 7. reference data ----------

describe("price sources", () => {
  test("benchmark mapping", () => {
    assert.equal(benchmarkFor({ id: "wheat", name: "Wheat" })?.code, "PWHEAMT");
    assert.equal(benchmarkFor({ id: "corn", name: "Corn" })?.code, "PMAIZMT");
    assert.equal(benchmarkFor({ id: "rice", name: "Rice" })?.product_factor, 0.67);
    assert.equal(benchmarkFor({ id: "tomato", name: "Tomato" }), undefined);
    assert.equal(benchmarkFor({ id: "sugarcane", name: "Sugarcane" }), undefined);
  });
  test("reference price only where one exists", () => {
    assert.equal(referencePrice("IN", "wheat")?.per_kg, 25.85);
    assert.equal(referencePrice("KE", "wheat"), undefined);
  });
  test("eligibleMarkets: imports by id or category, not the home country", () => {
    assert.deepEqual(eligibleMarkets(MARKETS, WHEAT, "IN").map((x) => x.country), ["NL", "AE"]);
  });
  test("chooseMarkets without trade data: nearest first, capped", () => {
    const c = chooseMarkets(candidatesFor(eligibleMarkets(MARKETS, WHEAT, "IN"), portCoords("Mundra")!), 1);
    assert.deepEqual(c.map((x) => x.market.country), ["AE"]);
    assert.match(c[0].because, /nearest remaining port.*no trade data/);
  });
  test("chooseMarkets with trade data: biggest importer first, then nearest", () => {
    const santos = portCoords("Santos")!;
    const data = snapshotImports("soybean")!;
    const c = chooseMarkets(candidatesFor(eligibleMarkets(SOY_MARKETS, SOY, "BR"), santos, data), 4, { year: 2024, label: "test" });
    assert.equal(c[0].market.country, "CN");
    assert.match(c[0].because, /import rank 1/);
    assert.equal(c.length, 4);
    // 4 - DISTANCE_SLOTS by import value, the rest by distance
    assert.equal(c.filter((x) => /nearest remaining/.test(x.because)).length, DISTANCE_SLOTS);
    // two US ports: only one is taken on import rank
    assert.ok(c.filter((x) => x.market.country === "US" && /import rank/.test(x.because)).length <= 1);
  });
  test("trade snapshot: China leads soybean, sourced", () => {
    const s = snapshotImports("soybean")!;
    assert.equal(s.rows[0].iso2, "CN");
    assert.ok(s.rows[0].share > 50);
    assert.match(s.url, /comtradeapi\.un\.org/);
  });
  test("quantity validation", () => {
    for (const bad of [0, -5, NaN, Infinity, MAX_QUANTITY_KG + 1, "10" as unknown as number]) assert.throws(() => validateQuantity(bad), /quantity_kg/);
    assert.equal(validateQuantity(20000), 20000);
  });
  test("quantity notes: tiny sea lot and huge air lot", () => {
    assert.match(quantityNotes(50, "bagged_dry").join(" "), /far below one container/);
    assert.match(quantityNotes(20000, "bulk_dry").join(" "), /bulk-vessel/);
    assert.match(quantityNotes(500_000, "air_fresh").join(" "), /freighter/);
    assert.deepEqual(quantityNotes(25_000_000, "bulk_dry"), []);
  });
});

// ---------- 8. runSell end to end ----------

const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  setTelegraph(undefined);
});

function stubFetch(rates: Record<string, number>, comtrade?: (hs: string) => unknown) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
    if (url.includes("api.imf.org")) {
      return json({
        data: {
          structures: [{ dimensions: { observation: [{ id: "TIME_PERIOD", values: [{ value: "2026-M09" }, { value: "2026-M10" }] }] } }],
          dataSets: [{ series: { "0:0:0:0": { observations: { "0": ["210"], "1": ["250"] } } } }],
        },
      });
    }
    if (url.includes("frankfurter")) {
      const to = new URL(url).searchParams.get("to")!;
      return rates[to] && to !== "AED" ? json({ amount: 1, base: "USD", date: "2026-11-11", rates: { [to]: rates[to] } }) : json({ message: "not found" }, 404);
    }
    if (url.includes("comtradeapi")) {
      const body = comtrade?.(new URL(url).searchParams.get("cmdCode")!);
      return body ? json(body) : json({ error: "rate limited" }, 429);
    }
    if (url.includes("open.er-api")) return json({ result: "success", rates: { USD: 1, ...rates }, time_last_update_utc: "Wed, 11 Nov 2026" });
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;
}

const RATES = { INR: 90, EUR: 0.9, AED: 3.6725 };

function fakeTelegraph(canPay: boolean, answer?: (intent: string, params: any) => Record<string, unknown>) {
  const asks: string[] = [];
  return {
    asks,
    client: {
      canPay,
      spentUsd: 0,
      maxSpendUsd: 1,
      quote: async () => ({ amountUusdc: 10000, priceUsd: 0.01, schemes: ["exact"] }),
      ask: async ({ intent, params }: { intent: string; params: any }) => {
        asks.push(intent);
        const result = answer!(intent, params);
        return {
          intent, miner_id: "m1", miner_name: "fake-miner", result, result_shape: "intent",
          field_status: Object.fromEntries(Object.keys(result).map((k) => [k, "ok"])), cost_usd: 0.01, rail: "x402",
        };
      },
    } as any,
  };
}

describe("runSell", () => {
  beforeEach(() => {
    useMemoryDb();
    resetFxCache();
    resetPriceCache();
    resetTradeCache();
  });

  test("paid path: parses answers, catches inverted FX, ranks and saves", async (t) => {
    // WEB_SEARCH_GENERAL is quote-only in src/routing.ts; this test is about parsing paid answers.
    process.env.CROPCYCLE_QUOTE_ONLY = "off";
    t.after(() => delete process.env.CROPCYCLE_QUOTE_ONLY);
    stubFetch(RATES);
    const fake = fakeTelegraph(true, (intent, p) => {
      switch (intent) {
        case "CURRENCY_EXCHANGE_CONVERT":
          // EUR comes back inverted (USD per EUR instead of EUR per USD) and must be rejected.
          return { converted_amount: p.to_currency === "EUR" ? 100 / 0.9 : RATES[p.to_currency as keyof typeof RATES] * 100 };
        case "WEB_SEARCH_GENERAL":
          if (/Netherlands/.test(p.query)) return { answer: "In November 2026 milling wheat imports into Rotterdam cost about EUR 300 per tonne CIF.", sources: [] };
          if (/United Arab Emirates/.test(p.query)) return { answer: "Wheat sells for around AED 0.95 per kg wholesale in Dubai.", sources: [] };
          return { answer: "Wheat fetched Rs 1,800 per quintal in Khanna mandi.", sources: [] };
        case "SHIP_RATE_ETA_GENERAL":
          return { carrier: "Fake Lines", rate: 800, currency: "USD", transit_days: /Rotterdam/.test(p.destination) ? 24 : 6 };
        case "LIVE_PORT_CONGESTION_GENERAL":
          return { port: p.port, wait_hours: 24, congestion_level: "low", vessels_waiting: 3 };
        case "SHIPMENT_DELAY_RISK_GENERAL":
          return { risk_level: "low", delay_probability: 0.1 };
      }
      throw new Error(intent);
    });
    setTelegraph(fake.client);
    const farm = addFarm(FARM);
    const r = await runSell(farm.id, { crop: "wheat", quantity_kg: 20000, rules: { crops: [WHEAT], markets: MARKETS } });

    assert.equal(r.options.length, 2);
    assert.equal(r.domestic.price_per_kg_farm_ccy, 18);
    const nl = r.options.find((o) => o.country === "NL")!;
    const ae = r.options.find((o) => o.country === "AE")!;
    // Inverted EUR rate caught: fallback 0.9 EUR/USD used.
    assert.ok(Math.abs(nl.fx_rate_to_usd! - 1 / 0.9) < 1e-4);
    assert.ok(r.evidence.some((b) => b.intent === "CURRENCY_EXCHANGE_CONVERT" && b.mode === "fallback" && b.trusted && /inverted/.test(b.note ?? "")));
    assert.ok(Math.abs(nl.price_per_kg_usd! - 0.3 / 0.9) < 1e-4);
    assert.ok(Math.abs(nl.freight_per_kg_usd! - 0.04) < 1e-6);
    // Destination-price basis: price - ocean freight - handling - inland haul Ludhiana -> Mundra.
    const inland = inlandUsdPerKg(greatCircleKm([FARM.lat, FARM.lon], portCoords("Mundra")!), "bulk_dry").usd_per_kg;
    assert.ok(Math.abs(nl.inland_per_kg_usd! - inland) < 1e-4);
    assert.ok(inland > 0.035 && inland < 0.07, `inland ${inland}`);
    const nbNl = 0.3 / 0.9 - 0.04 - handlingUsdPerKg(0.3 / 0.9, "bulk_dry") - inland;
    assert.ok(Math.abs(nl.netback_per_kg_usd! - nbNl) < 1e-4);
    assert.equal(nl.price_basis, "destination");
    assert.ok(nl.why.some((w) => /^inland haul farm -> Mundra/.test(w)));
    assert.ok(nl.why.some((w) => /destination-price basis/.test(w)));
    // NL ~19.6 INR/kg vs 18 -> under 15% -> consider; AE ~13 INR/kg -> avoid
    assert.equal(nl.verdict, "consider");
    assert.equal(ae.verdict, "avoid");
    assert.equal(r.options[0].country, "NL");
    assert.equal(nl.congestion, "low");
    assert.equal(nl.delay_risk, 0.1);
    assert.deepEqual(nl.requirements, ["EU MRLs"]);
    assert.match(r.recommendation, /No market clears the 15% margin/);
    assert.ok(r.cost_usd > 0);
    // FX asked once per currency pair, not once per market.
    assert.equal(fake.asks.filter((i) => i === "CURRENCY_EXCHANGE_CONVERT").length, 3);
    assert.ok(latestReport<SellReport>(farm.id, "sell"));
  });

  test("unfunded path: benchmark + estimates, perishable shelf-life rule bites", async () => {
    stubFetch(RATES);
    setTelegraph(fakeTelegraph(false).client);
    const farm = addFarm(FARM);
    const r = await runSell(farm.id, { crop: "tomato", quantity_kg: 5000, rules: { crops: [WHEAT, TOMATO], markets: MARKETS } });
    const nl = r.options.find((o) => o.country === "NL")!;
    const ae = r.options.find((o) => o.country === "AE")!;
    // No benchmark for tomato, no domestic source: prices null, said so.
    assert.equal(nl.price_per_kg_usd, null);
    assert.ok(nl.why.some((w) => /price data was unavailable/.test(w)));
    assert.equal(r.domestic.price_per_kg_farm_ccy, null);
    // Rotterdam by reefer is ~25+ days: fails a 14-day shelf life.
    assert.equal(nl.shelf_life_ok, false);
    assert.equal(nl.verdict, "avoid");
    assert.equal(ae.shelf_life_ok, true);
    assert.equal(ae.verdict, "consider");
    assert.equal(nl.congestion, null);
    assert.ok(nl.why.some((w) => /freight: estimate/.test(w)));
    assert.ok(r.assumptions.some((a) => /not paid/.test(a)));
    assert.match(r.recommendation, /Not enough price data/);
    assert.equal(r.cost_usd, 0);
  });

  test("unfunded wheat: world benchmark used and labelled, MSP as domestic", async () => {
    stubFetch(RATES);
    setTelegraph(fakeTelegraph(false).client);
    const farm = addFarm(FARM);
    const r = await runSell(farm.id, { crop: "wheat", quantity_kg: 20000, rules: { crops: [WHEAT], markets: MARKETS } });
    for (const o of r.options) {
      assert.ok(Math.abs(o.price_per_kg_usd! - 0.25) < 1e-6); // 250 USD/t stub
      assert.ok(o.why.some((w) => /world benchmark price \(export-side, FOB\/exchange-like\), not a .* quote/.test(w)));
      assert.equal(o.price_basis, "benchmark_fob");
      assert.equal(o.ocean_freight_in_netback, false);
    }
    // FOB-parity: same netback everywhere; no trade data (2 markets <= cap), so ranked by ocean freight (Jebel Ali before Rotterdam).
    assert.equal(r.options[0].netback_per_kg_usd, r.options[1].netback_per_kg_usd);
    assert.equal(r.options[0].country, "AE");
    assert.match(r.recommendation, /every destination nets the same before ocean freight/);
    assert.equal(r.domestic.price_per_kg_farm_ccy, 25.85);
    assert.match(r.domestic.note, /minimum support price/);
    // 0.25 USD/kg world price < 25.85 INR/kg MSP: exporting loses.
    assert.ok(r.options.every((o) => o.verdict === "avoid"));
    assert.match(r.recommendation, /does not beat the domestic price/);
  });

  test("unknown crop and bad quantities throw clear errors", async () => {
    const farm = addFarm(FARM);
    await assert.rejects(runSell(farm.id, { crop: "kale", quantity_kg: 10, rules: { crops: [WHEAT], markets: MARKETS } }), /unknown crop "kale"/);
    for (const q of [0, -1, NaN, 1e12]) {
      await assert.rejects(runSell(farm.id, { crop: "wheat", quantity_kg: q, rules: { crops: [WHEAT], markets: MARKETS } }), /quantity_kg/);
    }
  });

  test("soybean from Sorriso: China priced first on import share, inland haul included", async () => {
    resetTradeCache();
    stubFetch({ ...RATES, BRL: 5.3, ZAR: 18, MXN: 18, KES: 129, CNY: 7.1 }, (hs) => ({
      data: [
        { reporterISO: "CHN", primaryValue: 52.7e9 },
        { reporterISO: "ESP", primaryValue: 1.66e9 },
        { reporterISO: "MEX", primaryValue: 1.44e9 },
        { reporterISO: "ITA", primaryValue: 0.6e9 },
        ...Array.from({ length: 70 }, (_, i) => ({ reporterISO: `X${i}`, primaryValue: 1e7 })),
      ],
    }));
    const fake = fakeTelegraph(false);
    setTelegraph(fake.client);
    const farm = addFarm(SORRISO);
    const r = await runSell(farm.id, { crop: "soybean", quantity_kg: 1_500_000, max_markets: 4, rules: { crops: [SOY], markets: SOY_MARKETS } });
    const cn = r.options.find((o) => o.country === "CN");
    assert.ok(cn, "China must be priced");
    assert.match(cn!.selected_because!, /import rank 1/);
    assert.ok(cn!.why[0].startsWith("chosen: import rank 1"));
    assert.ok(r.evidence.some((b) => b.intent === "TRADE_FLOW_IMPORTS" && b.mode === "fallback" && b.trusted));
    // Sorriso -> Santos haul is about USD 55-110/t and is in every netback.
    assert.ok(cn!.inland_per_kg_usd! > 0.055 && cn!.inland_per_kg_usd! < 0.11);
    // Same FOB-parity netback everywhere: the biggest importer ranks first.
    assert.equal(r.options[0].country, "CN");
    assert.ok(Math.abs(cn!.netback_per_kg_usd! - (0.25 - handlingUsdPerKg(0.25, "bulk_dry") - cn!.inland_per_kg_usd!)) < 1e-4);
    assert.ok(r.assumptions.some((a) => /largest importers/.test(a)));
  });

  test("trade API down: falls back to the Comtrade snapshot", async () => {
    resetTradeCache();
    stubFetch({ ...RATES, BRL: 5.3, ZAR: 18, MXN: 18, KES: 129, CNY: 7.1 }, () => null);
    setTelegraph(fakeTelegraph(false).client);
    const farm = addFarm(SORRISO);
    const r = await runSell(farm.id, { crop: "soybean", quantity_kg: 1_500_000, max_markets: 3, rules: { crops: [SOY], markets: SOY_MARKETS } });
    assert.equal(r.options.find((o) => /import rank 1/.test(o.selected_because ?? ""))?.country, "CN");
    assert.ok(r.assumptions.some((a) => /snapshot/.test(a)));
  });

  test("farm port unknown: nearest known port is used and said so", async () => {
    stubFetch(RATES);
    setTelegraph(fakeTelegraph(false).client);
    const farm = addFarm({ ...FARM, port: "Atlantis" });
    const r = await runSell(farm.id, { crop: "wheat", quantity_kg: 20000, rules: { crops: [WHEAT], markets: MARKETS } });
    assert.ok(r.options[0].why.some((w) => /not in the port table.*nearest known port/.test(w)));
  });
});
