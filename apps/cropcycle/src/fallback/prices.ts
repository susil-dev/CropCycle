// Free, key-less benchmark prices for the sell stage.
//
// There is no commodity-price intent on Telegraph, so the stage asks
// WEB_SEARCH_GENERAL for a destination price and falls back to these:
//
//   1. IMF Primary Commodity Price System (PCPS), monthly, via the IMF SDMX 3.0
//      API (api.imf.org, no key). These are WORLD BENCHMARK prices (e.g. US HRW
//      wheat at Kansas City, Thai 5 % broken rice), not a quote in any
//      destination market. The stage uses the same benchmark for every market
//      and says so.
//   2. A small static table of official domestic reference prices (India's
//      minimum support prices). Used only for the "sell at home" comparison,
//      labelled as a government procurement floor, not a market quote.
//
// Crops without a suitable series (tomato: IMF only has a French retail price;
// sugarcane: IMF has raw sugar, a processed product) get no benchmark: the
// stage reports null rather than a misleading number.

import type { CropRule } from "../types.js";

export interface BenchmarkSeries {
  /** IMF PCPS indicator code. */
  code: string;
  /** What the series actually prices, for the report. */
  label: string;
  /** Unit of the USD-denominated series, as the IMF codelist states it. */
  unit: string;
  /** Multiply the series value by this to get USD per kg. */
  to_usd_per_kg: number;
  /**
   * Converts the benchmark product into what the farmer sells, when they
   * differ (rice: milled -> paddy). 1 when the product is the same.
   */
  product_factor?: number;
  product_note?: string;
  /** ISO2 when the series is really one country's domestic price (MCX India chana). */
  country?: string;
}

const LB_KG = 0.45359237;

// Crop id (or alias) -> IMF series. Units checked against the IMF CL_PCPS_INDICATOR
// codelist on 2026-11-12. Values are requested in the "USD" transformation,
// which keeps the unit's scale (cents stay cents).
const SERIES: Record<string, BenchmarkSeries> = {
  wheat: { code: "PWHEAMT", label: "Wheat, US No.1 Hard Red Winter, Kansas City", unit: "USD per metric tonne", to_usd_per_kg: 1 / 1000 },
  maize: { code: "PMAIZMT", label: "Maize, US No.2 Yellow, FOB Gulf of Mexico", unit: "USD per metric tonne", to_usd_per_kg: 1 / 1000 },
  rice: {
    code: "PRICENPQ",
    label: "Rice, Thai 5% broken milled white, Bangkok",
    unit: "USD per metric tonne",
    to_usd_per_kg: 1 / 1000,
    // FAO technical conversion factor paddy -> milled rice is about 0.67.
    product_factor: 0.67,
    product_note: "benchmark is milled rice; converted to a paddy equivalent at the FAO milling out-turn of 0.67 kg milled per kg paddy (milling costs not deducted)",
  },
  barley: { code: "PBARL", label: "Barley, Canadian No.1 Western, spot", unit: "USD per metric tonne", to_usd_per_kg: 1 / 1000 },
  oats: { code: "POATS", label: "Oats, CBOT first future", unit: "USD per bushel (14.515 kg)", to_usd_per_kg: 1 / 14.515 },
  sorghum: { code: "PSORG", label: "Sorghum, US No.2 Yellow, FOB Gulf", unit: "US cents per pound", to_usd_per_kg: 1 / 100 / LB_KG },
  soybean: { code: "PSOYB", label: "Soybeans, US No.2 Yellow, CBOT first future", unit: "USD per metric tonne", to_usd_per_kg: 1 / 1000 },
  groundnut: { code: "PGNUTS", label: "Groundnuts 40/50, CIF Argentina", unit: "USD per metric tonne", to_usd_per_kg: 1 / 1000 },
  chickpea: {
    code: "PCHANA",
    label: "Chickpea (chana), MCX India spot",
    unit: "USD per 100 kg (from INR per 100 kg)",
    to_usd_per_kg: 1 / 100,
    country: "IN",
  },
  cotton: { code: "PCOTTIND", label: "Cotton lint, Cotlook A Index, Middling 1-3/32 inch", unit: "US cents per pound", to_usd_per_kg: 1 / 100 / LB_KG, product_note: "price of ginned lint, not seed cotton" },
  coffee: { code: "PCOFFOTM", label: "Coffee, Other Mild Arabicas, ICO New York", unit: "US cents per pound", to_usd_per_kg: 1 / 100 / LB_KG, product_note: "green coffee beans" },
  cocoa: { code: "PCOCO", label: "Cocoa beans, ICCO cash price", unit: "USD per metric tonne", to_usd_per_kg: 1 / 1000 },
  tea: { code: "PTEA", label: "Tea, Mombasa auction", unit: "US cents per kg", to_usd_per_kg: 1 / 100, product_note: "made (processed) tea, not green leaf" },
  banana: { code: "PBANSOP", label: "Bananas, Central American and Ecuador, FOB US ports", unit: "USD per metric tonne", to_usd_per_kg: 1 / 1000 },
};

const ALIASES: Record<string, string> = {
  corn: "maize",
  paddy: "rice",
  soya: "soybean",
  soybeans: "soybean",
  soy: "soybean",
  peanut: "groundnut",
  groundnuts: "groundnut",
  chana: "chickpea",
  gram: "chickpea",
  bananas: "banana",
  wheat_durum: "wheat",
};

/** The benchmark series for a crop, or undefined when there is none worth using. */
export function benchmarkFor(crop: Pick<CropRule, "id" | "name">): BenchmarkSeries | undefined {
  const id = crop.id.toLowerCase();
  const key = SERIES[id] ? id : ALIASES[id];
  if (key) return SERIES[key];
  // Name match as a last resort ("Bread wheat", "Maize (corn)"), on whole words.
  const words = crop.name.toLowerCase().split(/[^a-z]+/);
  for (const w of words) {
    if (SERIES[w]) return SERIES[w];
    if (ALIASES[w]) return SERIES[ALIASES[w]];
  }
  return undefined;
}

export interface BenchmarkPrice {
  series: BenchmarkSeries;
  /** Latest monthly value in the series' own unit. */
  value: number;
  /** "2026-10" */
  period: string;
  /** USD per kg of the product the farmer sells (product_factor applied). */
  usd_per_kg: number;
  provider: string;
  url: string;
}

const IMF_BASE = "https://api.imf.org/external/sdmx/3.0/data/dataflow/IMF.RES/PCPS/+";

export function imfUrl(code: string, since: string): string {
  return `${IMF_BASE}/G001.${code}.USD.M?c%5BTIME_PERIOD%5D=ge:${since}`;
}

const memo = new Map<string, Promise<BenchmarkPrice>>();

/** For tests. */
export function resetPriceCache() {
  memo.clear();
}

/** Latest IMF PCPS monthly value for a series (memoised for the process). */
export function fetchBenchmark(series: BenchmarkSeries, now = new Date()): Promise<BenchmarkPrice> {
  let p = memo.get(series.code);
  if (!p) {
    p = loadImf(series, now);
    p.catch(() => memo.delete(series.code));
    memo.set(series.code, p);
  }
  return p;
}

async function loadImf(series: BenchmarkSeries, now: Date): Promise<BenchmarkPrice> {
  // Ask for the last ~18 months; the IMF publishes with a 1-2 month lag.
  const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 18, 1)).toISOString().slice(0, 7);
  const url = imfUrl(series.code, since);
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`IMF SDMX HTTP ${res.status}`);
  const body = (await res.json()) as any;
  const structure = body?.data?.structures?.[0];
  const periods: string[] = (structure?.dimensions?.observation?.[0]?.values ?? []).map((v: any) => String(v.value ?? v.id));
  const seriesMap = body?.data?.dataSets?.[0]?.series ?? {};
  const first = Object.values(seriesMap)[0] as { observations?: Record<string, unknown[]> } | undefined;
  const obs = first?.observations ?? {};
  let best: { idx: number; value: number } | undefined;
  for (const [k, v] of Object.entries(obs)) {
    const n = Number((v as unknown[])?.[0]);
    const idx = Number(k);
    if (Number.isFinite(n) && n > 0 && (!best || idx > best.idx)) best = { idx, value: n };
  }
  if (!best || !periods[best.idx]) throw new Error(`IMF PCPS ${series.code}: no observations since ${since}`);
  const period = periods[best.idx].replace("-M", "-");
  const usd_per_kg = best.value * series.to_usd_per_kg * (series.product_factor ?? 1);
  return { series, value: best.value, period, usd_per_kg, provider: "IMF Primary Commodity Prices (PCPS) via api.imf.org SDMX", url };
}

// ---------- official domestic reference prices (static) ----------

export interface ReferencePrice {
  country: string;
  crop: string;
  /** Price per kg in `currency`. */
  per_kg: number;
  currency: string;
  label: string;
  source: string;
}

// Government of India minimum support prices (MSP): the price at which state
// agencies procure. A floor that most Punjab wheat and paddy is actually sold
// at, but not a mandi quote. Update each season.
const REFERENCE: ReferencePrice[] = [
  {
    country: "IN",
    crop: "wheat",
    per_kg: 2585 / 100,
    currency: "INR",
    label: "Government of India minimum support price for wheat, Rabi Marketing Season 2026-27: Rs 2,585 per quintal",
    source: "https://pib.gov.in (Cabinet approval of MSP for Rabi crops, RMS 2026-27, October 2025)",
  },
  {
    country: "IN",
    crop: "rice",
    per_kg: 2369 / 100,
    currency: "INR",
    label: "Government of India minimum support price for paddy (common), Kharif Marketing Season 2025-26: Rs 2,369 per quintal",
    source: "https://pib.gov.in (Cabinet approval of MSP for Kharif crops, KMS 2025-26, May 2025)",
  },
];

export function referencePrice(country: string, cropId: string): ReferencePrice | undefined {
  const id = ALIASES[cropId.toLowerCase()] ?? cropId.toLowerCase();
  return REFERENCE.find((r) => r.country === country.toUpperCase() && r.crop === id);
}
