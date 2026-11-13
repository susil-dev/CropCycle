// Pure functions behind the sell stage: the price parser for free-text search
// answers, the netback maths, the verdict rules, ranking and the
// recommendation sentence. No I/O here, so every rule is unit-testable and the
// same inputs always give the same ranking.

import type { CropRule, MarketOption, MarketRule } from "../types.js";

// =====================================================================
// 1. Price parser
// =====================================================================
//
// Turns a sentence such as "Wheat is trading at about USD 312 per tonne CIF"
// into { amount: 312, currency: "USD", unit_kg: 1000, per_kg: 0.312 }.
// A price is only accepted when the same phrase has BOTH a currency and a
// per-weight unit. Anything else returns null: no guessing.

export interface ParsedPrice {
  /** The price as written (midpoint for a range), in `currency` per `unit_kg` kg. */
  amount: number;
  low?: number;
  high?: number;
  currency: string;
  unit: string;
  unit_kg: number;
  /** amount / unit_kg */
  per_kg: number;
  /** The text the price was read from. */
  matched: string;
}

export interface ParseOptions {
  /** kg per bushel for this crop; bushel prices are rejected without it. */
  bushel_kg?: number;
  /** Currency the question asked for; resolves "$", "Rs", "¥", "dollars" and breaks ties. */
  hint_currency?: string;
  /** Reject ranges whose high/low ratio exceeds this. Default 3. */
  max_range_ratio?: number;
}

/** Standard bushel weights (USDA), kg. */
export const BUSHEL_KG: Record<string, number> = {
  wheat: 27.2155,
  soybean: 27.2155,
  maize: 25.4012,
  corn: 25.4012,
  sorghum: 25.4012,
  rye: 25.4012,
  barley: 21.7724,
  oats: 14.515,
  rice: 20.4117,
};

const DOLLAR_CCY = new Set(["USD", "AUD", "CAD", "NZD", "SGD", "HKD", "TWD"]);
const RUPEE_CCY = new Set(["INR", "PKR", "LKR", "NPR"]);

// Currency tokens. Order matters: longer, more specific tokens first.
// `amb` = ambiguous, resolved with hint_currency when the hint is in the family.
const CURRENCY_TOKENS: { re: string; code: string; amb?: Set<string>; cents?: boolean }[] = [
  { re: "US\\s?cents|cents|¢", code: "USD", cents: true },
  { re: "US\\$|U\\.S\\.\\s?dollars?|US\\s?dollars?", code: "USD" },
  { re: "A\\$|AU\\$|Australian\\s+dollars?", code: "AUD" },
  { re: "C\\$|CA\\$|Canadian\\s+dollars?", code: "CAD" },
  { re: "NZ\\$", code: "NZD" },
  { re: "S\\$|Singapore\\s+dollars?", code: "SGD" },
  { re: "HK\\$", code: "HKD" },
  { re: "R\\$|reais|reals?", code: "BRL" },
  { re: "Mex\\$", code: "MXN" },
  { re: "E£|LE|Egyptian\\s+pounds?", code: "EGP" },
  { re: "£|sterling|British\\s+pounds?", code: "GBP" },
  { re: "€|euros?", code: "EUR" },
  { re: "₹|rupees?|Rs\\.?", code: "INR", amb: RUPEE_CCY },
  { re: "৳|taka|Tk\\.?", code: "BDT" },
  { re: "KSh|Ksh\\.?|Kenyan\\s+shillings?", code: "KES" },
  { re: "dirhams?|Dhs\\.?|AED", code: "AED" },
  { re: "riyals?|SR", code: "SAR" },
  { re: "₫|dong", code: "VND" },
  { re: "Rp\\.?|rupiah", code: "IDR" },
  { re: "RM", code: "MYR" },
  { re: "₱|pesos?", code: "PHP", amb: new Set(["PHP", "MXN", "ARS", "CLP", "COP"]) },
  { re: "₦|naira", code: "NGN" },
  { re: "₺|lira", code: "TRY" },
  { re: "₽|roubles?|rubles?", code: "RUB" },
  { re: "฿|baht", code: "THB" },
  { re: "₩", code: "KRW" },
  { re: "rand", code: "ZAR" },
  { re: "円|yen", code: "JPY" },
  { re: "元|人民币|RMB|yuan", code: "CNY" },
  { re: "¥|￥", code: "CNY", amb: new Set(["JPY", "CNY"]) },
  { re: "\\$|dollars?", code: "USD", amb: DOLLAR_CCY },
  // ISO codes last, as whole words.
  {
    re: "(?:USD|EUR|GBP|INR|PKR|LKR|NPR|BDT|KES|TZS|UGX|ETB|NGN|GHS|ZAR|EGP|MAD|SAR|QAR|KWD|OMR|BHD|JOD|IRR|IQD|TRY|RUB|UAH|CNY|JPY|KRW|TWD|HKD|SGD|MYR|IDR|PHP|THB|VND|AUD|NZD|CAD|MXN|BRL|ARS|CLP|PEN|COP|CHF|SEK|NOK|DKK|PLN|CZK|HUF|RON)",
    code: "ISO",
  },
];

// Units: regex -> kg per unit. `bushel` is resolved per crop.
const UNIT_TOKENS: { re: string; kg: number | "bushel"; name: string }[] = [
  { re: "metric\\s+tonnes?|metric\\s+tons?|tonnes?|MT|mt|公吨|吨|t(?![a-z])", kg: 1000, name: "tonne" },
  { re: "short\\s+tons?", kg: 907.18474, name: "short ton" },
  { re: "long\\s+tons?", kg: 1016.0469, name: "long ton" },
  { re: "tons?", kg: 1000, name: "tonne" },
  { re: "quintals?|qtls?\\.?", kg: 100, name: "quintal" },
  { re: "kilogrammes?|kilograms?|kilos?|kgs?\\.?|公斤|千克", kg: 1, name: "kg" },
  { re: "hundredweight|cwt", kg: 45.359237, name: "cwt (US)" },
  { re: "pounds?|lbs?\\.?", kg: 0.45359237, name: "lb" },
  { re: "bushels?|bu\\.?", kg: "bushel", name: "bushel" },
  { re: "斤", kg: 0.5, name: "jin" },
  { re: "grams?|g(?![a-z])", kg: 0.001, name: "g" },
];

const NUM = String.raw`\d{1,3}(?:[,  ']\d{2,3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?`;
const MULT = String.raw`k|thousand|lakh|lakhs|million|mn`;
const CUR = CURRENCY_TOKENS.map((t) => `(?:${t.re})`).join("|");
const UNIT = UNIT_TOKENS.map((t) => `(?:${t.re})`).join("|");
// "per", "a", "an", "/", "each", "for one", "每", "every" + optional count ("per 100 kg")
const PER = String.raw`(?:\s*(?:per\s*|an?\s+|/\s*|each\s+|every\s+|for\s+(?:one|1|an?|each)\s+|每\s*))`;

// One price phrase: [between] [CUR] NUM [MULT] [CUR] [(-|to|and) [CUR] NUM [MULT] [CUR]] PER [COUNT] UNIT
const PRICE_RE = new RegExp(
  String.raw`(?<![\w.,])` +
    String.raw`(?:between\s+|from\s+)?` +
    String.raw`(?:(?<cur1>${CUR})\s*)?` +
    String.raw`(?<n1>${NUM})(?:\s*(?<m1>${MULT})\b)?` +
    String.raw`(?:\s*(?<cur2>${CUR}))?` +
    String.raw`(?:\s*(?:-|–|—|to|and)\s*(?:(?<cur3>${CUR})\s*)?(?<n2>${NUM})(?:\s*(?<m2>${MULT})\b)?(?:\s*(?<cur4>${CUR}))?)?` +
    String.raw`(?:\s*\(?\s*(?:${PER})(?<count>\d+(?:\.\d+)?\s*)?(?<unit>${UNIT})(?![A-Za-z]))?`,
  "gi",
);

// For "price per tonne is USD 312": the unit precedes the price in the same clause.
const UNIT_BEFORE_RE = new RegExp(String.raw`(?:per|/|每)\s*(?<count>\d+(?:\.\d+)?\s*)?(?<unit>${UNIT})(?![A-Za-z])[^.;\d]{0,40}$`, "i");

function resolveCurrency(token: string | undefined, hint?: string): { code: string; cents: boolean } | undefined {
  if (!token) return undefined;
  const tok = token.trim();
  for (const t of CURRENCY_TOKENS) {
    if (new RegExp(`^(?:${t.re})$`, "i").test(tok)) {
      // Short Latin abbreviations must match case exactly to avoid words like "le", "sr", "rm".
      if (/^(LE|SR|RM|Rp|Tk|Rs)\.?$/i.test(tok) && !/^(LE|SR|RM|Rp\.?|Tk\.?|Rs\.?)$/.test(tok)) return undefined;
      if (t.code === "ISO") return { code: tok.toUpperCase(), cents: false };
      if (t.amb && hint && t.amb.has(hint.toUpperCase())) return { code: hint.toUpperCase(), cents: !!t.cents };
      return { code: t.code, cents: !!t.cents };
    }
  }
  return undefined;
}

/** Parses "2,275", "0,45", "1.234,56", "2,27,500" (Indian grouping). */
export function parseNumber(raw: string): number {
  let s = raw.replace(/[  ']/g, ",").trim();
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  if (hasDot && hasComma) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (hasComma) {
    // Thousands when every group after the first has 2-3 digits and the last has 3 ("2,275", "2,27,500").
    if (/^\d{1,3}(,\d{2,3})*,\d{3}$/.test(s)) s = s.replace(/,/g, "");
    else s = s.replace(",", ".");
  }
  return Number(s);
}

function multiplier(m: string | undefined): number {
  if (!m) return 1;
  const k = m.toLowerCase();
  if (k === "k" || k === "thousand") return 1e3;
  if (k.startsWith("lakh")) return 1e5;
  if (k === "million" || k === "mn") return 1e6;
  return 1;
}

function unitKg(token: string, opts: ParseOptions): { kg: number; name: string } | undefined {
  for (const u of UNIT_TOKENS) {
    if (new RegExp(`^(?:${u.re})$`, "i").test(token.trim())) {
      // "t" and "g" alone only in their exact lower-case forms; "MT" in either case.
      if (u.kg === "bushel") return opts.bushel_kg ? { kg: opts.bushel_kg, name: u.name } : undefined;
      return { kg: u.kg, name: u.name };
    }
  }
  return undefined;
}

export interface ParseResult {
  price: ParsedPrice | null;
  /** Why no price was taken, or which candidate was chosen. */
  reason: string;
}

/** Parse with an explanation. See parsePrice. */
export function parsePriceExplained(text: string, opts: ParseOptions = {}): ParseResult {
  if (!text || typeof text !== "string") return { price: null, reason: "empty answer" };
  const maxRatio = opts.max_range_ratio ?? 3;
  const t = text.replace(/\s+/g, " ");
  const found: ParsedPrice[] = [];
  const rejected: string[] = [];
  let sawCurrency = false;

  for (const m of t.matchAll(PRICE_RE)) {
    const g = m.groups ?? {};
    const curTok = g.cur1 ?? g.cur2 ?? g.cur3 ?? g.cur4;
    // A trailing currency on the second number (e.g. "240-260 euros") or a cents marker.
    const cur = resolveCurrency(g.cur4 ?? g.cur2 ?? g.cur1 ?? g.cur3, opts.hint_currency) ?? resolveCurrency(curTok, opts.hint_currency);
    if (!cur) continue;
    sawCurrency = true;
    let unitTok = g.unit;
    let count = g.count ? Number(g.count.trim()) : 1;
    if (!unitTok) {
      // Unit before the price, in the same clause: "the price per quintal is Rs 2,275".
      const before = t.slice(Math.max(0, (m.index ?? 0) - 60), m.index ?? 0);
      const ub = UNIT_BEFORE_RE.exec(before);
      if (ub?.groups?.unit) {
        unitTok = ub.groups.unit;
        count = ub.groups.count ? Number(ub.groups.count.trim()) : 1;
      }
    }
    if (!unitTok) {
      rejected.push(`"${m[0].trim()}" has no per-weight unit`);
      continue;
    }
    const u = unitKg(unitTok, opts);
    if (!u) {
      rejected.push(`"${m[0].trim()}": unit "${unitTok}" needs a ${/bu/i.test(unitTok) ? "bushel weight for this crop" : "known weight"}`);
      continue;
    }
    if (!(count > 0)) continue;
    const scale = cur.cents ? 0.01 : 1;
    let lo = parseNumber(g.n1!) * multiplier(g.m1 ?? g.m2) * scale;
    let hi = g.n2 ? parseNumber(g.n2) * multiplier(g.m2 ?? g.m1) * scale : lo;
    // "rose from $290 to $312 per tonne" is a change, not a range: keep the end value.
    let isChange = false;
    if (g.n2 && /^from\b/i.test(m[0])) {
      const lead = t.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0);
      if (/\b(rose|rise[sn]?|risen|climb\w*|increas\w*|fell|fall\w*|drop\w*|declin\w*|jump\w*|surg\w*|slump\w*|up|down|went|moved|eased|gained|lost)\s*$/i.test(lead)) {
        lo = hi;
        isChange = true;
      }
    }
    if (!(lo > 0) || !(hi > 0)) continue;
    if (lo > hi) [lo, hi] = [hi, lo];
    if (hi / lo > maxRatio) {
      rejected.push(`"${m[0].trim()}": range ${lo}-${hi} is wider than ${maxRatio}x`);
      continue;
    }
    const amount = (lo + hi) / 2;
    const kg = u.kg * count;
    found.push({
      amount,
      ...(g.n2 && !isChange ? { low: lo, high: hi } : {}),
      currency: cur.code,
      unit: count !== 1 ? `${count} ${u.name}` : u.name,
      unit_kg: kg,
      per_kg: amount / kg,
      matched: m[0].trim(),
    });
  }

  if (!found.length) {
    if (rejected.length) return { price: null, reason: `no clear price: ${rejected.slice(0, 3).join("; ")}` };
    return { price: null, reason: sawCurrency ? "no price with a per-weight unit" : "no price with a currency" };
  }
  const hint = opts.hint_currency?.toUpperCase();
  const pool = hint && found.some((f) => f.currency === hint) ? found.filter((f) => f.currency === hint) : found;
  const sameCcy = pool.filter((f) => f.currency === pool[0].currency);
  const kgs = sameCcy.map((f) => f.per_kg);
  if (Math.max(...kgs) / Math.min(...kgs) > maxRatio) {
    return { price: null, reason: `conflicting prices in the answer: ${sameCcy.map((f) => `"${f.matched}"`).join(", ")}` };
  }
  return { price: pool[0], reason: `read "${pool[0].matched}"${found.length > 1 ? ` (first of ${found.length} prices found)` : ""}` };
}

/** Extracts one per-kg price from free text, or null when it is not clear. Never guesses. */
export function parsePrice(text: string, opts: ParseOptions = {}): ParsedPrice | null {
  return parsePriceExplained(text, opts).price;
}

// =====================================================================
// 2. Netback model
// =====================================================================

export type ShippingClass = CropRule["shipping"];

/**
 * Export costs other than freight and the inland haul: documentation,
 * inspection, port handling, insurance, commission, finance. A share of the
 * price plus a per-kg constant, by shipping class. Duties and tariffs are NOT
 * modelled.
 *   pct:        insurance ~0.3-0.5 % of CIF value, LC/finance ~1 %, broker or
 *               commission ~1.5-2 % (typical commodity-trade figures)
 *   usd_per_kg: terminal handling and loading, phytosanitary certificate and
 *               inspection, fumigation, bags or cartons; more for cold-chain and air
 */
export const HANDLING: Record<ShippingClass, { pct: number; usd_per_kg: number }> = {
  bulk_dry: { pct: 0.03, usd_per_kg: 0.012 },
  bagged_dry: { pct: 0.03, usd_per_kg: 0.02 },
  reefer: { pct: 0.04, usd_per_kg: 0.04 },
  air_fresh: { pct: 0.04, usd_per_kg: 0.08 },
};

/**
 * Inland haul from the farm to the export port (or airport):
 *   km = great_circle(farm, port) x ROAD_FACTOR;  USD/t = fixed + rate x km
 * Rates are a road/rail mix typical for each cargo class: grain by truck in
 * Brazil ~USD 0.035-0.05/t-km (Sorriso -> Santos ~2,000 km road costs USD
 * 70-100/t, ESALQ-LOG freight surveys), Indian rail freight ~USD 0.02-0.03/t-km,
 * US barge+truck ~USD 0.02-0.03/t-km; refrigerated trucks cost ~1.5-2x dry.
 */
export const ROAD_FACTOR = 1.3;
export const INLAND: Record<ShippingClass, { usd_per_t_km: number; fixed_usd_per_t: number; mode: string }> = {
  bulk_dry: { usd_per_t_km: 0.03, fixed_usd_per_t: 3, mode: "truck/rail, bulk grain" },
  bagged_dry: { usd_per_t_km: 0.04, fixed_usd_per_t: 4, mode: "truck/rail, bagged" },
  reefer: { usd_per_t_km: 0.065, fixed_usd_per_t: 6, mode: "refrigerated truck" },
  air_fresh: { usd_per_t_km: 0.08, fixed_usd_per_t: 8, mode: "refrigerated truck to the airport" },
};

export function inlandUsdPerKg(greatCircleKm: number, shipping: ShippingClass): { usd_per_kg: number; road_km: number; formula: string } {
  const m = INLAND[shipping] ?? INLAND.bagged_dry;
  const road = greatCircleKm * ROAD_FACTOR;
  const perT = m.fixed_usd_per_t + m.usd_per_t_km * road;
  return {
    usd_per_kg: perT / 1000,
    road_km: Math.round(road),
    formula: `${m.fixed_usd_per_t} USD/t + ${m.usd_per_t_km} USD/t-km x ${Math.round(road)} km (great circle ${Math.round(greatCircleKm)} km x ${ROAD_FACTOR}) = ${fmt(perT, 1)} USD/t by ${m.mode}`,
  };
}

/** Days of slack added to transit + port wait before comparing with shelf life (inland legs, customs, distribution). */
export const SHELF_BUFFER_DAYS = 3;
/** Export must beat the domestic price by this share to be a "sell". */
export const SELL_MARGIN = 0.15;

export function handlingUsdPerKg(priceUsdPerKg: number, shipping: ShippingClass): number {
  const h = HANDLING[shipping] ?? HANDLING.bagged_dry;
  return priceUsdPerKg * h.pct + h.usd_per_kg;
}

/**
 * What kind of price the netback starts from:
 *   destination   a wholesale/import price IN the destination market (CIF-like,
 *                 from a search answer): netback = price - ocean freight - handling - inland
 *   benchmark_fob a world export-side benchmark (FOB / exchange, IMF series): it is
 *                 already a price at an export port, so netback = price - handling - inland;
 *                 ocean freight is NOT subtracted and only matters for transit, shelf life and ranking
 */
export type PriceBasis = "destination" | "benchmark_fob";

/** Netback, USD per kg. Null when a needed input is unknown. */
export function netbackUsdPerKg(
  priceUsdPerKg: number | null,
  freightUsdPerKg: number | null,
  shipping: ShippingClass,
  inlandUsdPerKgV: number | null = 0,
  basis: PriceBasis = "destination",
): number | null {
  if (priceUsdPerKg == null || inlandUsdPerKgV == null) return null;
  if (basis === "destination" && freightUsdPerKg == null) return null;
  const ocean = basis === "destination" ? freightUsdPerKg! : 0;
  return priceUsdPerKg - ocean - handlingUsdPerKg(priceUsdPerKg, shipping) - inlandUsdPerKgV;
}

/** transit + port wait + buffer <= shelf life; null when transit is unknown. */
export function shelfLifeOk(transitDays: number | null, waitHours: number | null, shelfLifeDays: number, bufferDays = SHELF_BUFFER_DAYS): boolean | null {
  if (transitDays == null) return null;
  return transitDays + (waitHours ?? 0) / 24 + bufferDays <= shelfLifeDays;
}

export function isPerishable(crop: Pick<CropRule, "shipping" | "shelf_life_days">): boolean {
  return crop.shipping === "reefer" || crop.shipping === "air_fresh" || crop.shelf_life_days <= 30;
}

// ---------- quantity ----------

/** Largest lot runSell accepts: 200,000 t, about three Panamax cargoes. */
export const MAX_QUANTITY_KG = 200_000_000;

/** Throws a clear Error for a quantity that cannot be a farm lot. */
export function validateQuantity(q: unknown): number {
  if (typeof q !== "number" || !Number.isFinite(q)) throw new Error(`quantity_kg must be a finite number, got ${String(q)}`);
  if (q <= 0) throw new Error(`quantity_kg must be greater than 0, got ${q}`);
  if (q > MAX_QUANTITY_KG) throw new Error(`quantity_kg ${q} is above the ${MAX_QUANTITY_KG.toLocaleString("en-US")} kg (200,000 t) limit for one farm lot`);
  return q;
}

/** Plain notes when the lot does not match how this cargo class really ships. */
export function quantityNotes(q: number, shipping: ShippingClass): string[] {
  const t = q / 1000;
  const notes: string[] = [];
  if (shipping === "air_fresh") {
    if (t > 100) notes.push(`${fmt(t, 0)} t is more than a full freighter load (~100 t); air freight at this volume needs several flights and charter rates, which the per-kg estimate does not reflect.`);
    if (q < 100) notes.push(`${q} kg is a courier-size consignment: minimum charges make air freight per kg far higher than the estimate.`);
  } else {
    if (q < 1000) notes.push(`${q} kg is far below one container load (~20 t): it would ship as part of a consolidated (LCL) container or not be exported at all; minimum charges make the real per-kg freight much higher than the estimate.`);
    else if (q < 10_000 && shipping !== "bulk_dry") notes.push(`${fmt(t, 1)} t is under half a container (~20 t); a part-container (LCL) shipment costs more per kg than the estimate.`);
    if (shipping === "bulk_dry" && q < 5_000_000)
      notes.push(`${fmt(t, 0)} t is far below a bulk-vessel cargo (25,000 t or more): it would move in containers or be pooled by a trader; the bulk freight rate assumes that pooling.`);
    if (shipping === "bulk_dry" && q > 80_000_000) notes.push(`${fmt(t, 0)} t is more than one Panamax cargo (~60,000-80,000 t): several sailings would be needed.`);
    if ((shipping === "reefer" || shipping === "bagged_dry") && q > 20_000_000) notes.push(`${fmt(t, 0)} t is about ${Math.round(t / 22)} containers: a volume this size would normally be contracted ahead with a line, not shipped at spot rates.`);
  }
  return notes;
}

// =====================================================================
// 3. Verdict rules
// =====================================================================
//
//   avoid    shelf life fails, OR netback < domestic price, OR congestion is
//            high/severe and the product is perishable
//   sell     netback >= domestic x (1 + SELL_MARGIN) and no blocker: shelf life
//            known to be OK for a perishable, delay risk not high/severe
//   consider everything else (including unknown price or unknown domestic price)

export interface VerdictInput {
  netback_farm: number | null;
  domestic_farm: number | null;
  shelf_life_ok: boolean | null;
  congestion: string | null;
  delay_level: string | null;
  perishable: boolean;
}

export function verdictFor(v: VerdictInput): { verdict: MarketOption["verdict"]; reasons: string[] } {
  const reasons: string[] = [];
  const congested = v.congestion != null && /^(high|severe)$/i.test(v.congestion);
  if (v.shelf_life_ok === false) reasons.push("avoid: transit plus port wait does not fit within the shelf life");
  if (v.netback_farm != null && v.domestic_farm != null && v.netback_farm < v.domestic_farm) reasons.push("avoid: netback is below the domestic price");
  if (congested && v.perishable) reasons.push(`avoid: ${v.congestion} port congestion with a perishable product`);
  if (reasons.length) return { verdict: "avoid", reasons };

  if (v.netback_farm == null) return { verdict: "consider", reasons: ["consider: price data unavailable, so the netback is unknown"] };
  if (v.domestic_farm == null) return { verdict: "consider", reasons: ["consider: no domestic price to compare with"] };
  const gain = v.netback_farm / v.domestic_farm - 1;
  if (gain < SELL_MARGIN) return { verdict: "consider", reasons: [`consider: netback beats domestic by ${(gain * 100).toFixed(1)}%, under the ${SELL_MARGIN * 100}% margin`] };
  if (v.perishable && v.shelf_life_ok == null) return { verdict: "consider", reasons: ["consider: transit time unknown for a perishable product"] };
  if (v.delay_level != null && /^(high|severe)$/i.test(v.delay_level)) return { verdict: "consider", reasons: [`consider: ${v.delay_level} shipment delay risk`] };
  return { verdict: "sell", reasons: [`sell: netback beats domestic by ${(gain * 100).toFixed(1)}% (margin ${SELL_MARGIN * 100}%)`] };
}

// =====================================================================
// 4. One market option
// =====================================================================

/** MarketOption plus the sell stage's extra (optional in the shared type) fields. */
export type SellOption = MarketOption & {
  /** Farm -> export port haul, USD per kg (null when it cannot be estimated). */
  inland_per_kg_usd?: number | null;
  /** destination = CIF-like destination price; benchmark_fob = world export-side price. Null when no price. */
  price_basis?: PriceBasis | null;
  /** Whether ocean freight was subtracted in the netback. */
  ocean_freight_in_netback?: boolean;
  /** Why this market was priced at all (import share or distance). */
  selected_because?: string;
  /** The market country's share of world imports of the crop, % (UN Comtrade), when known. */
  import_share_pct?: number | null;
};

export interface OptionInput {
  market: MarketRule;
  crop: Pick<CropRule, "shipping" | "shelf_life_days">;
  quantity_kg: number;
  farm_currency: string;
  /** Price per kg in the market currency (null when unknown). */
  price_local_per_kg: number | null;
  /** Price per kg in USD (null when unknown). */
  price_usd_per_kg: number | null;
  /** What kind of price it is; required to compute a netback. */
  price_basis?: PriceBasis | null;
  /** USD per 1 unit of the market currency. */
  fx_rate_to_usd: number | null;
  /** Units of farm currency per 1 USD. */
  usd_to_farm: number | null;
  freight_usd_per_kg: number | null;
  /** Farm -> port haul, USD/kg. Default 0 (tests); the stage always passes it. */
  inland_usd_per_kg?: number | null;
  transit_days: number | null;
  port_wait_hours: number | null;
  congestion: string | null;
  delay_probability: number | null;
  delay_level: string | null;
  domestic_per_kg_farm: number | null;
  selected_because?: string;
  import_share_pct?: number | null;
  /** Source sentences from the stage (where each value came from), shown first in why[]. */
  notes: string[];
}

export function buildOption(i: OptionInput): SellOption {
  const why = i.selected_because ? [`chosen: ${i.selected_because}`, ...i.notes] : [...i.notes];
  const basis: PriceBasis | null = i.price_usd_per_kg == null ? null : (i.price_basis ?? "destination");
  const inland = i.inland_usd_per_kg === undefined ? 0 : i.inland_usd_per_kg;
  const nbUsd = basis ? netbackUsdPerKg(i.price_usd_per_kg, i.freight_usd_per_kg, i.crop.shipping, inland, basis) : null;
  const nbFarm = nbUsd != null && i.usd_to_farm != null ? nbUsd * i.usd_to_farm : null;
  const shelf = shelfLifeOk(i.transit_days, i.port_wait_hours, i.crop.shelf_life_days);
  const h = HANDLING[i.crop.shipping] ?? HANDLING.bagged_dry;

  if (nbUsd != null && i.price_usd_per_kg != null) {
    const handling = handlingUsdPerKg(i.price_usd_per_kg, i.crop.shipping);
    const parts =
      basis === "destination"
        ? `destination price ${fmt(i.price_usd_per_kg, 3)} - ocean freight ${fmt(i.freight_usd_per_kg!, 3)}`
        : `world FOB-type benchmark ${fmt(i.price_usd_per_kg, 3)} (ocean freight ${i.freight_usd_per_kg != null ? fmt(i.freight_usd_per_kg, 3) : "unknown"} not subtracted: the buyer pays it on an FOB basis)`;
    why.push(
      `netback (${basis === "destination" ? "destination-price basis" : "FOB-parity basis"}): ${parts} - handling ${fmt(handling, 3)} (${h.pct * 100}% + ${h.usd_per_kg} USD/kg, estimate) - inland haul ${fmt(inland ?? 0, 3)} = ${fmt(nbUsd, 3)} USD/kg` +
        (nbFarm != null ? ` = ${fmt(nbFarm, 2)} ${i.farm_currency}/kg` : ""),
    );
  } else if (i.price_usd_per_kg != null && basis === "destination" && i.freight_usd_per_kg == null) {
    why.push("ocean freight unknown, so a netback from the destination price cannot be computed");
  } else if (i.price_usd_per_kg != null && inland == null) {
    why.push("inland haul unknown (no farm or port coordinates), so the netback cannot be computed");
  }
  if (nbUsd != null && i.usd_to_farm == null) why.push(`no USD to ${i.farm_currency} rate, so the netback is shown in USD only`);
  if (nbFarm != null && i.domestic_per_kg_farm != null) {
    const d = nbFarm - i.domestic_per_kg_farm;
    why.push(`vs domestic ${fmt(i.domestic_per_kg_farm, 2)} ${i.farm_currency}/kg: ${d >= 0 ? "+" : ""}${fmt(d, 2)} ${i.farm_currency}/kg (${fmt((d / i.domestic_per_kg_farm) * 100, 1)}%)`);
  }
  if (shelf != null) {
    why.push(
      `shelf life: ${i.transit_days} transit days + ${fmt((i.port_wait_hours ?? 0) / 24, 1)} days port wait${i.port_wait_hours == null ? " (unknown, taken as 0)" : ""} + ${SHELF_BUFFER_DAYS} days buffer vs ${i.crop.shelf_life_days} days: ${shelf ? "fits" : "does not fit"}`,
    );
  } else why.push("shelf life not checked: transit time unknown");

  const v = verdictFor({
    netback_farm: nbFarm,
    domestic_farm: i.domestic_per_kg_farm,
    shelf_life_ok: shelf,
    congestion: i.congestion,
    delay_level: i.delay_level,
    perishable: isPerishable(i.crop),
  });
  why.push(...v.reasons);

  return {
    country: i.market.country,
    name: i.market.name,
    port: i.market.port,
    currency: i.market.currency,
    price_per_kg_local: r(i.price_local_per_kg, 4),
    price_per_kg_usd: r(i.price_usd_per_kg, 4),
    fx_rate_to_usd: r(i.fx_rate_to_usd, 6),
    freight_per_kg_usd: r(i.freight_usd_per_kg, 4),
    transit_days: i.transit_days,
    port_wait_hours: r(i.port_wait_hours, 1),
    congestion: i.congestion,
    delay_risk: r(i.delay_probability, 3),
    netback_per_kg_usd: r(nbUsd, 4),
    netback_per_kg_farm_ccy: r(nbFarm, 3),
    total_netback_farm_ccy: nbFarm != null ? Math.round(nbFarm * i.quantity_kg) : null,
    shelf_life_ok: shelf,
    requirements: i.market.requirements ?? [],
    verdict: v.verdict,
    why,
    inland_per_kg_usd: r(inland, 4),
    price_basis: basis,
    ocean_freight_in_netback: basis === "destination",
    selected_because: i.selected_because,
    import_share_pct: i.import_share_pct ?? null,
  };
}

// =====================================================================
// 5. Choosing which markets to price
// =====================================================================
//
// Markets that import the crop are ranked by how much the country actually
// imports of it (UN Comtrade), not by nearness:
//   1. up to `max - DISTANCE_SLOTS` markets in descending import value (one
//      port per country; the port nearest the farm's export port);
//   2. the remaining slots go to the nearest other eligible ports, so a close,
//      cheap-to-reach market is still compared.
// If fewer import-ranked markets exist, distance fills the rest. Without trade
// data every slot is filled by distance.

export const DISTANCE_SLOTS = 2;

export interface Candidate {
  market: MarketRule;
  /** Great-circle km from the export port; Infinity when unknown. */
  km: number;
  /** Import value (USD) and share (%) of the market's country, when known. */
  import_usd?: number;
  import_share?: number;
}

export function chooseMarkets(cands: Candidate[], max: number, trade?: { year: number; label: string }): { market: MarketRule; because: string }[] {
  if (max <= 0) return [];
  const out: { market: MarketRule; because: string }[] = [];
  const taken = new Set<Candidate>();
  if (trade) {
    const seen = new Set<string>();
    const ranked = cands
      .filter((c) => (c.import_usd ?? 0) > 0)
      .sort((a, b) => b.import_usd! - a.import_usd! || a.km - b.km);
    const tradeSlots = cands.length > max ? Math.max(1, max - DISTANCE_SLOTS) : max;
    let rank = 0;
    for (const c of ranked) {
      if (out.length >= tradeSlots) break;
      if (seen.has(c.market.country)) continue;
      seen.add(c.market.country);
      rank++;
      taken.add(c);
      out.push({
        market: c.market,
        because: `import rank ${rank} among the eligible markets: ${c.market.country} imported USD ${fmtMoney(c.import_usd!)} of this crop in ${trade.year} (${fmt(c.import_share ?? 0, 1)}% of world imports, ${trade.label})`,
      });
    }
  }
  const rest = cands.filter((c) => !taken.has(c)).sort((a, b) => a.km - b.km);
  for (const c of rest) {
    if (out.length >= max) break;
    const tradeBit = trade ? (c.import_usd ? ` (imports USD ${fmtMoney(c.import_usd)}, ${fmt(c.import_share ?? 0, 1)}% of world)` : " (no import figure reported for this country in the trade data)") : " (no trade data for this crop)";
    out.push({ market: c.market, because: `nearest remaining port: ${Number.isFinite(c.km) ? `${fmtInt(c.km)} km great-circle from the export port` : "distance unknown"}${tradeBit}` });
  }
  return out;
}

// =====================================================================
// 6. Ranking and recommendation
// =====================================================================

/**
 * Sell first; then the rest with a known netback, "consider" before "avoid",
 * each by netback (farm currency, else USD) descending; ties (every market on
 * the same FOB-type world benchmark nets the same) broken by the size of the
 * market's import demand (an FOB buyer pays the ocean freight, so demand is
 * what matters to the seller), then cheaper ocean freight, then shorter
 * transit; unknown netbacks last.
 */
export function rankOptions<T extends MarketOption & { import_share_pct?: number | null }>(options: T[]): T[] {
  const nb = (o: MarketOption) => o.netback_per_kg_farm_ccy ?? o.netback_per_kg_usd;
  const tier = (o: MarketOption) => (nb(o) == null ? 3 : o.verdict === "sell" ? 0 : o.verdict === "consider" ? 1 : 2);
  const big = Number.MAX_SAFE_INTEGER;
  return [...options].sort(
    (a, b) =>
      tier(a) - tier(b) ||
      round6(nb(b) ?? 0) - round6(nb(a) ?? 0) ||
      (b.import_share_pct ?? -1) - (a.import_share_pct ?? -1) ||
      (a.freight_per_kg_usd ?? big) - (b.freight_per_kg_usd ?? big) ||
      (a.transit_days ?? big) - (b.transit_days ?? big) ||
      a.name.localeCompare(b.name),
  );
}

export function recommend(ranked: SellOption[], domesticFarm: number | null, farmCcy: string, quantityKg: number): string {
  const known = ranked.filter((o) => o.netback_per_kg_farm_ccy != null);
  const best = ranked[0];
  if (!best || !known.length) {
    return ranked.length
      ? "Not enough price data to decide: no destination price could be read for any candidate market, so selling at home stays the default."
      : "No candidate export market imports this crop in the rule database; sell at home.";
  }
  const allBenchmark = known.every((o) => o.price_basis === "benchmark_fob");
  const top = known[0];
  const lead = allBenchmark
    ? `On the world benchmark price every destination nets the same before ocean freight (FOB-parity netback about ${fmt(top.netback_per_kg_farm_ccy!, 2)} ${farmCcy}/kg after handling and the inland haul), so markets are ranked by how much of the crop each imports, then by ocean freight and transit (the FOB buyer pays the freight); first: ${where(top)}. `
    : "";
  if (best.verdict === "sell" && best.netback_per_kg_farm_ccy != null && domesticFarm != null) {
    const gainKg = best.netback_per_kg_farm_ccy - domesticFarm;
    return (
      lead +
      `Export to ${where(best)}: netback about ${fmt(best.netback_per_kg_farm_ccy, 2)} ${farmCcy}/kg against ${fmt(domesticFarm, 2)} ${farmCcy}/kg at home, ` +
      `a gain of about ${fmt((gainKg / domesticFarm) * 100, 0)}% (roughly ${fmtInt(gainKg * quantityKg)} ${farmCcy} on ${fmtInt(quantityKg)} kg; freight and handling are estimates, so treat this as +/-20% or so, before tariffs and quality discounts).`
    );
  }
  if (domesticFarm == null) {
    return (
      lead +
      `Best export netback: ${top.name} at about ${fmt(top.netback_per_kg_farm_ccy!, 2)} ${farmCcy}/kg, but no domestic price was found, so it is not possible to say whether exporting beats selling at home.`
    );
  }
  const beats = known.filter((o) => o.netback_per_kg_farm_ccy! >= domesticFarm && o.verdict !== "avoid");
  if (!beats.length) {
    return (
      lead +
      `Exporting does not beat the domestic price: the best export netback (${top.name}, ${fmt(top.netback_per_kg_farm_ccy!, 2)} ${farmCcy}/kg) is not a better deal than ${fmt(domesticFarm, 2)} ${farmCcy}/kg at home once handling, the inland haul and logistics risk are counted. Sell at home.`
    );
  }
  const b = beats[0];
  return (
    lead +
    `No market clears the ${SELL_MARGIN * 100}% margin over the domestic price; the closest is ${b.name} at about ${fmt(b.netback_per_kg_farm_ccy!, 2)} ${farmCcy}/kg vs ${fmt(domesticFarm, 2)} at home (${fmt((b.netback_per_kg_farm_ccy! / domesticFarm - 1) * 100, 1)}%). Selling at home is the lower-risk choice.`
  );
}

// ---------- helpers ----------

export function fmt(n: number, d: number): string {
  return Number.isFinite(n) ? n.toFixed(d) : String(n);
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function where(o: MarketOption): string {
  return o.name.includes(o.port) ? o.name : `${o.name} via ${o.port}`;
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function fmtMoney(usd: number): string {
  return usd >= 1e9 ? `${fmt(usd / 1e9, 2)} bn` : usd >= 1e6 ? `${fmt(usd / 1e6, 1)} m` : fmtInt(usd);
}

function r(n: number | null | undefined, d: number): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
