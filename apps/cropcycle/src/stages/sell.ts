// Sell stage: is the harvested crop worth exporting, and where?
//
// For each candidate destination market it buys (through buy(), so every value
// is in the ledger with its source): a destination price (WEB_SEARCH_GENERAL,
// parsed; fallback IMF world benchmark), FX (CURRENCY_EXCHANGE_CONVERT;
// fallback Frankfurter / open.er-api), freight and transit
// (SHIP_RATE_ETA_GENERAL; fallback a distance-based estimate), destination port
// congestion (LIVE_PORT_CONGESTION_GENERAL; no fallback) and delay risk
// (SHIPMENT_DELAY_RISK_GENERAL; no fallback). The pure functions in
// engine/netback.ts then compute the netback, the verdicts and the ranking.

import { buy, payingStatus, totalCost, type Fallback } from "../gateway.js";
import { getFarm, saveReport } from "../db.js";
import { crops as allCrops, markets as allMarkets } from "../data/index.js";
import {
  BUSHEL_KG,
  HANDLING,
  SELL_MARGIN,
  SHELF_BUFFER_DAYS,
  INLAND,
  ROAD_FACTOR,
  buildOption,
  DISTANCE_SLOTS,
  chooseMarkets,
  fmt,
  inlandUsdPerKg,
  parsePriceExplained,
  quantityNotes,
  rankOptions,
  recommend,
  validateQuantity,
  type Candidate,
  type ParsedPrice,
  type PriceBasis,
  type SellOption,
} from "../engine/netback.js";
import { fxSanity, usdRateFallback } from "../fallback/fx.js";
import { benchmarkFor, fetchBenchmark, referencePrice, type BenchmarkPrice } from "../fallback/prices.js";
import { FREIGHT_MODEL, SEA_FACTOR, estimateFreightBetween, greatCircleKm, nearestPort, portCoords, type FreightEstimate } from "../fallback/freight.js";
import { COMTRADE, importsFor, type ImportData } from "../fallback/trade.js";
import type { Bought, CropRule, Farm, MarketRule, SellReport } from "../types.js";

export interface SellOptions {
  crop: string;
  quantity_kg: number;
  /** How many destination markets to price (each costs ~4 asks). Default 5. */
  max_markets?: number;
  /** Maximum Telegraph asks in flight at once. Default 4. */
  concurrency?: number;
  /** Rule data override (tests); defaults to src/data/*.json. */
  rules?: { crops?: CropRule[]; markets?: MarketRule[] };
  /** Clock override (tests). */
  now?: Date;
}

export const DEFAULT_MAX_MARKETS = 5;
/** SHIP_RATE_ETA_GENERAL caps weight_kg at 100,000. */
const SHIP_WEIGHT_CAP = 100_000;
/** Plausible bounds for a per-kg export price and freight, USD; outside them a value is discarded. */
const PRICE_USD_KG = [0.02, 60] as const;
const FREIGHT_USD_KG = [0.003, 15] as const;
/** A Telegraph freight quote further than this factor from the estimate is not believed. */
const FREIGHT_VS_ESTIMATE = 5;

/** SellReport whose options carry the sell stage's extra fields (inland haul, price basis, selection reason). */
export type SellStageReport = Omit<SellReport, "options"> & { options: SellOption[] };

export async function runSell(farmId: number, opts: SellOptions): Promise<SellStageReport> {
  const farm = getFarm(farmId);
  if (!farm) throw new Error(`farm ${farmId} not found`);
  validateQuantity(opts.quantity_kg);
  const cropList = opts.rules?.crops ?? allCrops;
  const cropKey = String(opts.crop ?? "").trim();
  const crop = cropList.find((c) => c.id === cropKey) ?? cropList.find((c) => c.name.toLowerCase() === cropKey.toLowerCase());
  if (!crop) throw new Error(`unknown crop "${cropKey}": not in the crop rule database (${cropList.length} crops; ids such as ${cropList.slice(0, 5).map((c) => c.id).join(", ")})`);

  const now = opts.now ?? new Date();
  const monthYear = now.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const maxMarkets = opts.max_markets ?? DEFAULT_MAX_MARKETS;
  const limit = limiter(opts.concurrency ?? 4);
  const evidence: Bought[] = [];
  const assumptions: string[] = [];
  const farmCountry = countryName(farm.country);

  // ---------- export port and inland haul ----------
  const knownPort = portCoords(farm.port);
  const near = knownPort ? undefined : nearestPort(farm.lat, farm.lon);
  const exportPort = knownPort ? farm.port! : titleCase(near!.name);
  const portXY: [number, number] = knownPort ?? near!.coords;
  const origin = exportPort;
  const inland = inlandUsdPerKg(greatCircleKm([farm.lat, farm.lon], portXY), crop.shipping);
  const inlandNote =
    `inland haul farm -> ${exportPort}: ${fmt(inland.usd_per_kg, 3)} USD/kg (estimate: ${inland.formula})` +
    (knownPort ? "" : `; ${farm.port ? `the farm's port "${farm.port}" is not in the port table, so` : "the farm has no export port set, so"} the nearest known port (${exportPort}) is used`);

  const take = async (p: Promise<Bought>) => {
    const b = await p;
    evidence.push(b);
    return b;
  };
  const ask = (intent: string, params: Record<string, unknown>, o: Omit<Parameters<typeof buy>[2], "stage" | "farmId">) =>
    take(limit(() => buy(intent, params, { ...o, farmId, stage: "sell" })));

  // ---------- FX: USD -> ccy, one ask per currency per run ----------
  const fxCache = new Map<string, Promise<FxResult>>();
  const usdTo = (ccy: string) => {
    const c = ccy.toUpperCase();
    let p = fxCache.get(c);
    if (!p) fxCache.set(c, (p = getUsdRate(c, ask)));
    return p;
  };

  // ---------- candidate markets ----------
  const eligible = eligibleMarkets(opts.rules?.markets ?? allMarkets, crop, farm.country);
  const trade = eligible.length > maxMarkets ? await tradeData(crop, now, ask) : undefined;
  const chosen = chooseMarkets(candidatesFor(eligible, portXY, trade?.data), maxMarkets, trade?.data ? { year: trade.data.year, label: trade.label } : undefined);
  const candidates = chosen.map((c) => c.market);
  const allEligible = eligible.length;

  const series = benchmarkFor(crop);
  const benchmark = series ? await fetchBenchmark(series, now).catch(() => undefined) : undefined;
  const bushelKg = BUSHEL_KG[crop.id];

  // ---------- domestic price (in parallel with the markets) ----------
  const domesticP = domesticPrice(farm, crop, monthYear, benchmark, bushelKg, ask, usdTo);
  const farmRateP = usdTo(farm.currency);

  const shareOf = (m: MarketRule) => trade?.data?.rows.find((r) => r.iso2 === m.country.toUpperCase())?.share ?? null;
  const optionsP = chosen.map(async ({ market, because }): Promise<SellOption> => {
    const notes: string[] = [];
    let basis: PriceBasis | null = null;
    const [marketFx, priceB, freightB, congestionB, delayB] = await Promise.all([
      usdTo(market.currency),
      ask(
        "WEB_SEARCH_GENERAL",
        { query: `current wholesale import price of ${crop.name} in ${market.name} per kg in ${market.currency}, ${monthYear}` },
        {
          need: ["answer"],
          maxAgeHours: 24,
          sanity: (v) => (parsePriceExplained(String(v.answer ?? ""), { bushel_kg: bushelKg, hint_currency: market.currency }).price ? undefined : "no clear per-kg price in the answer"),
          fallback: benchmark ? benchmarkFallback(benchmark, market.name) : undefined,
        },
      ),
      freightAsk(farm, exportPort, farmCountry, market, crop, opts.quantity_kg, ask),
      ask("LIVE_PORT_CONGESTION_GENERAL", { port: market.port }, {
        need: ["wait_hours", "congestion_level"],
        maxAgeHours: 6,
        sanity: (v) => {
          const w = Number(v.wait_hours);
          if (!(w >= 0 && w <= 2000)) return `wait_hours ${v.wait_hours} out of range`;
          if (!/^(low|moderate|high|severe)$/i.test(String(v.congestion_level))) return `congestion_level ${v.congestion_level} not an allowed value`;
          return undefined;
        },
      }),
      ask(
        "SHIPMENT_DELAY_RISK_GENERAL",
        { shipment: `${FREIGHT_MODEL[crop.shipping]?.mode ?? "sea"} shipment of ${crop.name}, ${origin} (${farmCountry}) to ${market.port} (${market.name}), departing ${monthYear}` },
        { need: ["risk_level"], maxAgeHours: 12, sanity: (v) => (/^(low|moderate|high|severe)$/i.test(String(v.risk_level)) ? undefined : `risk_level ${v.risk_level} not allowed`) },
      ),
    ]);

    // Price
    let priceUsd: number | null = null;
    let priceLocal: number | null = null;
    const marketToUsd = marketFx.usd_to_ccy ? 1 / marketFx.usd_to_ccy : null;
    if (priceB.trusted && priceB.mode !== "fallback") {
      const pr = parsePriceExplained(String(priceB.value.answer ?? ""), { bushel_kg: bushelKg, hint_currency: market.currency });
      const conv = pr.price ? await toUsd(pr.price, market.currency, marketFx, usdTo) : null;
      if (pr.price && conv != null && conv >= PRICE_USD_KG[0] && conv <= PRICE_USD_KG[1]) {
        priceUsd = conv;
        priceLocal = pr.price.currency === market.currency ? pr.price.per_kg : marketFx.usd_to_ccy ? conv * marketFx.usd_to_ccy : null;
        basis = "destination";
        notes.push(`price (destination wholesale/import, CIF-like): Telegraph WEB_SEARCH_GENERAL (${priceB.miner_name ?? priceB.miner_id ?? "miner"}${priceB.mode === "cache" ? ", cached" : ""}), ${pr.reason}: ${fmt(pr.price.per_kg, 4)} ${pr.price.currency}/kg = ${fmt(conv, 3)} USD/kg`);
      } else if (pr.price && conv != null) {
        notes.push(`price: search answer gave ${fmt(conv, 3)} USD/kg ("${pr.price.matched}"), outside the plausible ${PRICE_USD_KG[0]}-${PRICE_USD_KG[1]} USD/kg, so not used`);
      } else {
        notes.push(`price: search answer not usable (${pr.price ? `no FX rate for ${pr.price.currency}` : pr.reason})`);
      }
    } else if (priceB.trusted && priceB.value.benchmark) {
      priceUsd = Number(priceB.value.price_usd_per_kg);
      priceLocal = marketFx.usd_to_ccy ? priceUsd * marketFx.usd_to_ccy : null;
      basis = "benchmark_fob";
      notes.push(`price: world benchmark price (export-side, FOB/exchange-like), not a ${market.name} quote (estimate): ${benchmarkText(benchmark!)}`);
    } else {
      notes.push(`price: unavailable (${priceB.note ?? "no answer"}${benchmark ? "" : `; no free benchmark series for ${crop.name}`}): price data was unavailable`);
    }

    // Freight
    const est = estimateFreightBetween(exportPort, market.port, crop.shipping, opts.quantity_kg, portXY);
    const fr = await interpretFreight(freightB, est, usdTo);
    notes.push(fr.note);
    notes.push(inlandNote);

    // Port and delay
    let waitHours: number | null = null;
    let congestion: string | null = null;
    if (congestionB.trusted) {
      waitHours = Number(congestionB.value.wait_hours);
      congestion = String(congestionB.value.congestion_level).toLowerCase();
      notes.push(`port: ${market.port} congestion ${congestion}, ${fmt(waitHours, 0)} h average wait${congestionB.value.vessels_waiting != null ? `, ${congestionB.value.vessels_waiting} vessels waiting` : ""} (Telegraph)`);
    } else notes.push(`port congestion: unknown (${congestionB.note ?? "untrusted answer"}; no free source)`);
    let delayP: number | null = null;
    let delayLevel: string | null = null;
    if (delayB.trusted) {
      delayLevel = String(delayB.value.risk_level).toLowerCase();
      const p = Number(delayB.value.delay_probability);
      delayP = Number.isFinite(p) && p >= 0 && p <= 1 ? p : null;
      notes.push(`delay risk: ${delayLevel}${delayP != null ? ` (p=${fmt(delayP, 2)})` : ""} (Telegraph)`);
    } else notes.push(`delay risk: unknown (${delayB.note ?? "untrusted answer"}; no free source)`);

    if (!marketFx.usd_to_ccy && market.currency.toUpperCase() !== "USD") notes.push(`fx: no ${market.currency} rate, local price not shown`);

    const [farmRate, domestic] = await Promise.all([farmRateP, domesticP]);
    return buildOption({
      market,
      crop,
      quantity_kg: opts.quantity_kg,
      farm_currency: farm.currency,
      price_local_per_kg: priceLocal,
      price_usd_per_kg: priceUsd,
      price_basis: basis,
      inland_usd_per_kg: inland.usd_per_kg,
      selected_because: because,
      import_share_pct: shareOf(market),
      fx_rate_to_usd: marketToUsd,
      usd_to_farm: farmRate.usd_to_ccy,
      freight_usd_per_kg: fr.usd_per_kg,
      transit_days: fr.transit_days,
      port_wait_hours: waitHours,
      congestion,
      delay_probability: delayP,
      delay_level: delayLevel,
      domestic_per_kg_farm: domestic.per_kg,
      notes,
    });
  });

  const [options, domestic, farmRate] = await Promise.all([Promise.all(optionsP), domesticP, farmRateP]);
  const ranked = rankOptions(options);
  const recommendation = recommend(ranked, domestic.per_kg, farm.currency, opts.quantity_kg);

  // ---------- assumptions ----------
  const selection =
    allEligible <= maxMarkets
      ? "all of them priced"
      : trade?.data
        ? `${candidates.length} of ${allEligible} priced (cap ${maxMarkets}): the largest importers of this crop first (${trade.label}, ${trade.data.year}, one port per country), then the ${DISTANCE_SLOTS} nearest other ports from ${exportPort}`
        : `${candidates.length} of ${allEligible} priced (cap ${maxMarkets}), nearest port first from ${exportPort}, because no trade data was available for ${crop.name}${trade?.error ? ` (${trade.error})` : ""}`;
  assumptions.push(`Candidate markets: those in the rule database importing "${crop.id}" or "${crop.category}", excluding ${farm.country}; ${selection}.`);
  const h = HANDLING[crop.shipping];
  const il = INLAND[crop.shipping];
  assumptions.push(
    `Inland haul farm -> ${exportPort} is estimated as great-circle distance x ${ROAD_FACTOR} road factor at ${il.fixed_usd_per_t} USD/t + ${il.usd_per_t_km} USD/t-km (${il.mode}) = ${fmt(inland.usd_per_kg, 3)} USD/kg, and is subtracted from every export netback. The domestic price is a local farm-gate/market price, so no haul is subtracted from it.`,
  );
  assumptions.push(
    `Handling (export documents, inspection, port handling, insurance, commission) is modelled as ${h.pct * 100}% of the price plus ${h.usd_per_kg} USD/kg for ${crop.shipping} cargo. Import duties and tariffs are NOT modelled.`,
  );
  assumptions.push(
    "Price basis per option: a destination wholesale/import price (CIF-like, from a search answer) nets back as price - ocean freight - handling - inland haul; a world benchmark (FOB/exchange-like, IMF) is already a price at an export port, so its netback is price - handling - inland haul and ocean freight only affects transit, shelf life and ranking (the FOB buyer pays it). Each option's why[] says which basis applied.",
  );
  for (const n of quantityNotes(opts.quantity_kg, crop.shipping)) assumptions.push(`Quantity: ${n}`);
  assumptions.push("Quality grades, moisture/protein discounts, contract terms (Incoterms), payment risk and buyer search costs are not modelled.");
  if (benchmark && options.some((o) => o.why.some((w) => w.startsWith("price: world benchmark")))) {
    assumptions.push(
      `Where marked, the price is the world benchmark ${benchmarkText(benchmark)}, used for every market alike on an FOB-parity basis: it is not a quote in any destination country, so every such market nets the same and they are ranked by ocean freight, transit and risk. It is also not the price at ${exportPort}: origin basis (local premium or discount to the benchmark) is not modelled.`,
    );
  }
  if (!series) assumptions.push(`No free benchmark price series exists for ${crop.name}, so markets without a readable search answer have no price.`);
  if (options.some((o) => o.why.some((w) => w.startsWith("freight: estimate")))) {
    const m = FREIGHT_MODEL[crop.shipping];
    assumptions.push(
      `Freight marked "estimate" is a rough planning figure, not a quote: great-circle port-to-port distance x ${SEA_FACTOR} sea-route factor, ${m.fixed_usd_per_t} USD/t + ${m.usd_per_t_km} USD per tonne-km by ${m.mode}, transit at ${m.km_per_day} km/day + ${m.port_days} port days; rates calibrated to 2024-26 Baltic Exchange / Drewry WCI / Xeneta / TAC index levels. Real rates move 2x within a year; treat as +/-40%.`,
    );
  }
  assumptions.push(
    `SHIP_RATE_ETA_GENERAL is a parcel-rate intent (weight_kg capped at ${SHIP_WEIGHT_CAP.toLocaleString("en-US")}); it was asked for ${Math.min(opts.quantity_kg, SHIP_WEIGHT_CAP).toLocaleString("en-US")} kg and its rate divided per kg. Quotes more than ${FREIGHT_VS_ESTIMATE}x away from the distance estimate are not believed.`,
  );
  assumptions.push(`Shelf-life check: transit days + destination port wait + ${SHELF_BUFFER_DAYS} days buffer must not exceed the crop's shelf life (${crop.shelf_life_days} days for ${crop.name}).`);
  assumptions.push(`Verdicts: "sell" needs a netback at least ${SELL_MARGIN * 100}% above the domestic price and no blocker; "avoid" when shelf life fails, the netback is below the domestic price, or port congestion is high with a perishable product; otherwise "consider".`);
  const fxNotes = [...fxCache.entries()].map(([c]) => c);
  const fxResolved = await Promise.all(fxNotes.map((c) => fxCache.get(c)!));
  for (const fx of fxResolved) if (fx.currency !== "USD") assumptions.push(fx.note);
  if (!farmRate.usd_to_ccy && farm.currency.toUpperCase() !== "USD") assumptions.push(`No USD to ${farm.currency} rate was available, so netbacks are only shown in USD.`);
  const ps = payingStatus();
  if (!ps.canPay) {
    assumptions.push(
      `Telegraph was not paid this run (${ps.reason}): every ask was quoted for free and answered from the free fallbacks where one exists; port congestion and delay risk have no free source and are null.`,
    );
  }

  const report: SellStageReport = {
    farm_id: farmId,
    crop: crop.id,
    quantity_kg: opts.quantity_kg,
    generated_at: now.toISOString(),
    domestic: { price_per_kg_farm_ccy: domestic.per_kg != null ? Math.round(domestic.per_kg * 1000) / 1000 : null, note: domestic.note },
    options: ranked,
    recommendation,
    assumptions,
    evidence,
    cost_usd: totalCost(evidence),
  };
  saveReport(farmId, "sell", report);
  return report;
}

// =====================================================================
// helpers (exported where tests use them)
// =====================================================================

/** Markets that import the crop (by id or category), not the farm's own country, nearest port first, capped. */
/** Markets that import the crop (by id or category), excluding the farm's own country. A market is keyed by country + port. */
export function eligibleMarkets(markets: MarketRule[], crop: Pick<CropRule, "id" | "category">, farmCountry: string): MarketRule[] {
  const keys = new Set([crop.id.toLowerCase(), crop.category.toLowerCase()]);
  const seen = new Set<string>();
  return markets.filter((m) => {
    const key = `${m.country.toUpperCase()}|${m.port.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return m.country.toUpperCase() !== farmCountry.toUpperCase() && (m.imports ?? []).some((x) => keys.has(x.toLowerCase()));
  });
}

/** Distance from the export port and the country's import value for each eligible market. */
export function candidatesFor(markets: MarketRule[], from: [number, number], trade?: ImportData): Candidate[] {
  return markets.map((m) => {
    const to = portCoords(m.port);
    const row = trade?.rows.find((r) => r.iso2 === m.country.toUpperCase());
    return { market: m, km: to ? greatCircleKm(from, to) : Infinity, import_usd: row?.usd, import_share: row?.share };
  });
}

/**
 * Import volumes by country through buy(). Telegraph has no trade-flow intent,
 * so this is a quote-only ask under a descriptive name, answered by UN Comtrade
 * (live, key-less) or its 2024 snapshot.
 */
async function tradeData(crop: CropRule, now: Date, ask: AskFn): Promise<{ data?: ImportData; label: string; error?: string }> {
  let error: string | undefined;
  const b = await ask(
    "TRADE_FLOW_IMPORTS",
    { hs_code: crop.hs_code, commodity: crop.name, flow: "imports", partner: "world" },
    {
      quoteOnly: true,
      need: ["rows"],
      fallback: {
        provider: "UN Comtrade public preview API (key-less); 2024 snapshot if the API fails",
        url: COMTRADE,
        fetch: async () => {
          const r = await importsFor(crop, now);
          error = r.error;
          if (!r.data) throw new Error(r.error ?? `no trade data for ${crop.id}`);
          return { ...r.data };
        },
      },
    },
  );
  if (!b.trusted) return { label: "", error: error ?? b.note };
  const data = b.value as unknown as ImportData;
  const label = data.source === "live" ? `UN Comtrade, HS ${data.hs}` : `UN Comtrade ${data.year} snapshot (live API failed: ${error ?? "unknown"}), HS ${data.hs}`;
  return { data, label, error };
}

function titleCase(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

interface FxResult {
  currency: string;
  /** Units of currency per 1 USD; null when unknown. */
  usd_to_ccy: number | null;
  note: string;
}

type AskFn = (intent: string, params: Record<string, unknown>, o: Omit<Parameters<typeof buy>[2], "stage" | "farmId">) => Promise<Bought>;

async function getUsdRate(ccy: string, ask: AskFn): Promise<FxResult> {
  if (ccy === "USD") return { currency: "USD", usd_to_ccy: 1, note: "" };
  // The free reference rate both checks a Telegraph answer and serves as the fallback.
  const reference = await usdRateFallback(ccy).catch((e: Error) => e);
  const ref = reference instanceof Error ? undefined : reference;
  const fallback: Fallback | undefined = ref ? { provider: ref.provider, url: ref.url, fetch: async () => ({ converted_amount: ref.rate * 100, rate_date: ref.date }) } : undefined;
  const b = await ask(
    "CURRENCY_EXCHANGE_CONVERT",
    { from_currency: "USD", to_currency: ccy, amount: 100 },
    { need: ["converted_amount"], maxAgeHours: 6, sanity: (v) => fxSanity(Number(v.converted_amount) / 100, ref?.rate), fallback },
  );
  if (!b.trusted) {
    return { currency: ccy, usd_to_ccy: null, note: `FX USD->${ccy}: unavailable (${b.note ?? "no source"}${reference instanceof Error ? `; ${reference.message}` : ""}).` };
  }
  const rate = Number(b.value.converted_amount) / 100;
  const src =
    b.mode === "fallback"
      ? `${b.provider}${ref?.date ? `, ${ref.date}` : ""} (fallback: ${b.note ?? "Telegraph not used"})`
      : `Telegraph CURRENCY_EXCHANGE_CONVERT (${b.miner_name ?? b.miner_id ?? "miner"}${b.mode === "cache" ? ", cached" : ""}), checked within 5% of ${ref ? `${ref.provider} ${ref.rate}` : "no reference (none available)"}`;
  return { currency: ccy, usd_to_ccy: rate, note: `FX: 1 USD = ${rate.toPrecision(6)} ${ccy} from ${src}.` };
}

/** Converts a parsed price to USD per kg. */
async function toUsd(p: ParsedPrice, marketCcy: string, marketFx: FxResult, usdTo: (c: string) => Promise<FxResult>): Promise<number | null> {
  if (p.currency === "USD") return p.per_kg;
  const fx = p.currency === marketCcy.toUpperCase() ? marketFx : await usdTo(p.currency);
  return fx.usd_to_ccy ? p.per_kg / fx.usd_to_ccy : null;
}

function benchmarkFallback(b: BenchmarkPrice, where: string): Fallback {
  return {
    provider: b.provider,
    url: b.url,
    fetch: async () => ({
      answer: `World benchmark price, not a ${where} quote: ${benchmarkText(b)}.`,
      sources: [b.url],
      benchmark: true,
      price_usd_per_kg: b.usd_per_kg,
      series: b.series.code,
      period: b.period,
    }),
  };
}

function benchmarkText(b: BenchmarkPrice): string {
  return `IMF PCPS ${b.series.code} "${b.series.label}", ${b.period}: ${fmt(b.value, 2)} ${b.series.unit} = ${fmt(b.usd_per_kg, 4)} USD/kg${b.series.product_note ? ` (${b.series.product_note})` : ""}`;
}

function freightAsk(farm: Farm, origin: string, farmCountry: string, market: MarketRule, crop: CropRule, quantityKg: number, ask: AskFn): Promise<Bought> {
  const weight = Math.min(quantityKg, SHIP_WEIGHT_CAP);
  const est = estimateFreightBetween(origin, market.port, crop.shipping, quantityKg, [farm.lat, farm.lon]);
  return ask(
    "SHIP_RATE_ETA_GENERAL",
    { origin: `${origin}, ${farmCountry}`, destination: `${market.port}, ${market.name}`, weight_kg: weight },
    {
      need: ["rate", "currency", "transit_days"],
      maxAgeHours: 24,
      sanity: (v) => {
        if (!(Number(v.rate) > 0)) return `rate ${v.rate} is not positive`;
        if (!/^[A-Z]{3}$/i.test(String(v.currency))) return `currency ${v.currency} is not an ISO code`;
        const d = Number(v.transit_days);
        if (!(d >= 0 && d <= 120)) return `transit_days ${v.transit_days} out of range`;
        return undefined;
      },
      fallback: est
        ? {
            provider: "CropCycle freight estimate (great-circle distance model, src/fallback/freight.ts)",
            fetch: async () => ({
              carrier: `estimate: ${est.mode}`,
              rate: Math.round(est.usd_per_kg * weight * 100) / 100,
              currency: "USD",
              transit_days: est.transit_days,
              estimate: true,
              formula: est.formula,
            }),
          }
        : undefined,
    },
  );
}

async function interpretFreight(
  b: Bought,
  est: (FreightEstimate & { origin_from: string }) | undefined,
  usdTo: (c: string) => Promise<FxResult>,
): Promise<{ usd_per_kg: number | null; transit_days: number | null; note: string }> {
  const weight = Number((b.params as { weight_kg?: number }).weight_kg);
  const estNote = est
    ? `freight: estimate (rough, lower confidence) ${fmt(est.usd_per_kg, 3)} USD/kg, ${est.transit_days} days by ${est.mode}: ${est.formula}${est.origin_from === "farm" ? "; origin port unknown, measured from the farm" : ""}`
    : "freight: unknown (no Telegraph quote and a port is missing from the coordinate table)";
  const fromEst = { usd_per_kg: est?.usd_per_kg ?? null, transit_days: est?.transit_days ?? null };
  if (!b.trusted) return { ...fromEst, note: `${estNote}${b.note ? `; Telegraph: ${b.note}` : ""}` };
  if (b.value.estimate) return { ...fromEst, note: estNote };
  const fx = await usdTo(String(b.value.currency).toUpperCase());
  const perKg = fx.usd_to_ccy ? Number(b.value.rate) / weight / fx.usd_to_ccy : null;
  if (perKg == null) return { ...fromEst, note: `${estNote}; Telegraph quote in ${b.value.currency} could not be converted` };
  if (perKg < FREIGHT_USD_KG[0] || perKg > FREIGHT_USD_KG[1] || (est && (perKg > est.usd_per_kg * FREIGHT_VS_ESTIMATE || perKg < est.usd_per_kg / FREIGHT_VS_ESTIMATE))) {
    return { ...fromEst, note: `${estNote}; Telegraph quote ${fmt(perKg, 3)} USD/kg (${b.value.carrier ?? "carrier"}) not believed: outside plausible range or ${FREIGHT_VS_ESTIMATE}x from the estimate (parcel rate?)` };
  }
  return {
    usd_per_kg: perKg,
    transit_days: Math.round(Number(b.value.transit_days)),
    note: `freight: Telegraph SHIP_RATE_ETA_GENERAL ${b.value.carrier ?? ""} ${b.value.rate} ${b.value.currency} for ${weight} kg = ${fmt(perKg, 3)} USD/kg, ${b.value.transit_days} days${est ? ` (distance estimate ${fmt(est.usd_per_kg, 3)} USD/kg)` : ""}`.replace(/\s+/g, " "),
  };
}

async function domesticPrice(
  farm: Farm,
  crop: CropRule,
  monthYear: string,
  benchmark: BenchmarkPrice | undefined,
  bushelKg: number | undefined,
  ask: AskFn,
  usdTo: (c: string) => Promise<FxResult>,
): Promise<{ per_kg: number | null; note: string }> {
  const country = countryName(farm.country);
  const mandi = ["IN", "PK", "BD", "NP"].includes(farm.country.toUpperCase()) ? "mandi " : "";
  const ref = referencePrice(farm.country, crop.id);
  // A benchmark that is itself this country's domestic price (MCX India chana) can serve.
  const localBenchmark = benchmark?.series.country === farm.country.toUpperCase() ? benchmark : undefined;
  const fallback: Fallback | undefined = ref
    ? { provider: "CropCycle static reference prices (official support prices)", url: ref.source, fetch: async () => ({ answer: ref.label, sources: [ref.source], reference: true, per_kg: ref.per_kg, currency: ref.currency }) }
    : localBenchmark
      ? benchmarkFallback(localBenchmark, `${country} farm-gate`)
      : undefined;
  const b = await ask(
    "WEB_SEARCH_GENERAL",
    { query: `current farm-gate or ${mandi}wholesale price of ${crop.name} in ${country} per kg in ${farm.currency}, ${monthYear}` },
    {
      need: ["answer"],
      maxAgeHours: 24,
      sanity: (v) => (parsePriceExplained(String(v.answer ?? ""), { bushel_kg: bushelKg, hint_currency: farm.currency }).price ? undefined : "no clear per-kg price in the answer"),
      fallback,
    },
  );
  const farmFx = await usdTo(farm.currency);
  if (b.trusted && b.value.reference) {
    const perKg = Number(b.value.per_kg);
    const ccy = String(b.value.currency);
    const v = ccy === farm.currency ? perKg : farmFx.usd_to_ccy ? (perKg / ((await usdTo(ccy)).usd_to_ccy ?? NaN)) * farmFx.usd_to_ccy : NaN;
    if (Number.isFinite(v)) return { per_kg: v, note: `${b.value.answer} (${fmt(v, 2)} ${farm.currency}/kg). Official procurement floor used as the domestic price, not a mandi quote; source ${b.provider_url}.` };
  }
  if (b.trusted && b.value.benchmark) {
    const v = farmFx.usd_to_ccy ? Number(b.value.price_usd_per_kg) * farmFx.usd_to_ccy : NaN;
    if (Number.isFinite(v)) return { per_kg: v, note: `${b.value.answer} (${fmt(v, 2)} ${farm.currency}/kg).` };
  }
  if (b.trusted && b.mode !== "fallback") {
    const pr = parsePriceExplained(String(b.value.answer ?? ""), { bushel_kg: bushelKg, hint_currency: farm.currency });
    if (pr.price) {
      let v: number | null = null;
      if (pr.price.currency === farm.currency.toUpperCase()) v = pr.price.per_kg;
      else {
        const src = await usdTo(pr.price.currency);
        if (src.usd_to_ccy && farmFx.usd_to_ccy) v = (pr.price.per_kg / src.usd_to_ccy) * farmFx.usd_to_ccy;
      }
      const usd = v != null && farmFx.usd_to_ccy ? v / farmFx.usd_to_ccy : null;
      if (v != null && usd != null && usd >= PRICE_USD_KG[0] && usd <= PRICE_USD_KG[1]) {
        return { per_kg: v, note: `Telegraph WEB_SEARCH_GENERAL (${b.miner_name ?? b.miner_id ?? "miner"}): ${pr.reason} = ${fmt(v, 2)} ${farm.currency}/kg.` };
      }
      return { per_kg: null, note: `Domestic price from search ("${pr.price.matched}") could not be converted or is implausible; domestic price unknown.` };
    }
    return { per_kg: null, note: `Domestic price unknown: search answer had no clear price (${pr.reason}).` };
  }
  return { per_kg: null, note: `Domestic price unknown: ${b.note ?? "no trusted answer"}${fallback ? "" : `; no free domestic price source for ${crop.name} in ${country}`}.` };
}

function countryName(iso2: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(iso2.toUpperCase()) ?? iso2;
  } catch {
    return iso2;
  }
}

/** At most `n` tasks in flight. */
function limiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}
