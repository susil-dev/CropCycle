// A rough, documented freight and transit estimate for the sell stage, used
// when Telegraph's SHIP_RATE_ETA_GENERAL answer is missing or untrusted.
//
// This is a PLANNING ESTIMATE, not a quote:
//   sea_km        = great_circle_km(origin port, destination port) x SEA_FACTOR
//   usd_per_tonne = FIXED_USD_PER_T[class] + RATE_USD_PER_T_KM[class] x sea_km
//   transit_days  = sea_km / KM_PER_DAY[class] + PORT_DAYS[class]
// (air uses the great-circle distance x 1.05 instead of the sea factor).
//
// The per-tonne-km rates are calibrated so that typical lanes land near 2024-26
// published index levels: Supramax/Handysize dry bulk India -> Europe
// ~USD 35-55/t (Baltic Exchange), a 20' dry container India -> North Europe
// ~USD 1,200-2,500 for ~21 t (Drewry World Container Index), a 40' reefer
// ~USD 4,000-6,000 for ~26 t (Xeneta/Drewry reefer reports), air cargo
// Asia -> Europe ~USD 2-3.5/kg (TAC Index). Real rates swing by 2x within a year.

import type { CropRule } from "../types.js";

export type ShippingClass = CropRule["shipping"];

/** Multiplier from great-circle to sea-route distance (land masses, canals, capes). Real lanes range ~1.1 to ~1.9. */
export const SEA_FACTOR = 1.5;
export const AIR_FACTOR = 1.05;

export const FREIGHT_MODEL: Record<ShippingClass, { usd_per_t_km: number; fixed_usd_per_t: number; km_per_day: number; port_days: number; mode: string }> = {
  // Bulk carrier, ~13 knots; loading/discharge ~4 days.
  bulk_dry: { usd_per_t_km: 0.004, fixed_usd_per_t: 8, km_per_day: 578, port_days: 4, mode: "dry bulk vessel" },
  // Bagged in 20' dry containers; liner services with transshipment average ~500 km/day.
  bagged_dry: { usd_per_t_km: 0.0065, fixed_usd_per_t: 20, km_per_day: 500, port_days: 5, mode: "20' dry container" },
  // 40' reefer container; plus power/monitoring surcharges in the fixed part.
  reefer: { usd_per_t_km: 0.016, fixed_usd_per_t: 40, km_per_day: 500, port_days: 5, mode: "40' reefer container" },
  // Air freight; ~1 day flying plus ~2 days handling and customs.
  air_fresh: { usd_per_t_km: 0.3, fixed_usd_per_t: 200, km_per_day: 8000, port_days: 2, mode: "air cargo" },
};

// Port coordinates (approximate, city level: plenty for a +/-40 % estimate).
// Keys are lower-case; lookups also try the first word and common aliases.
export const PORTS: Record<string, [number, number]> = {
  // South Asia
  mundra: [22.74, 69.7], kandla: [23.03, 70.22], "nhava sheva": [18.95, 72.95], jnpt: [18.95, 72.95], mumbai: [18.94, 72.84],
  chennai: [13.1, 80.3], kolkata: [22.55, 88.3], visakhapatnam: [17.69, 83.29], kochi: [9.97, 76.27], karachi: [24.84, 66.98],
  colombo: [6.95, 79.85], chittagong: [22.31, 91.8], chattogram: [22.31, 91.8], mongla: [22.48, 89.6],
  // Middle East
  "jebel ali": [25.01, 55.06], dubai: [25.27, 55.3], "abu dhabi": [24.81, 54.65], "khalifa port": [24.81, 54.65], sohar: [24.5, 56.62],
  salalah: [16.94, 54.0], muscat: [23.63, 58.57], "hamad port": [25.0, 51.6], doha: [25.29, 51.53], shuwaikh: [29.35, 47.93], kuwait: [29.35, 47.93],
  dammam: [26.5, 50.2], jeddah: [21.48, 39.17], "bandar abbas": [27.14, 56.21], "umm qasr": [30.03, 47.95], aqaba: [29.5, 35.0],
  beirut: [33.9, 35.52], haifa: [32.82, 35.0], mersin: [36.8, 34.63], istanbul: [40.97, 28.67], ambarli: [40.97, 28.67],
  // Africa
  mombasa: [-4.06, 39.67], "dar es salaam": [-6.82, 39.29], djibouti: [11.6, 43.14], durban: [-29.87, 31.03], "cape town": [-33.91, 18.43],
  lagos: [6.44, 3.37], apapa: [6.44, 3.37], tema: [5.63, 0.01], abidjan: [5.29, -4.0], dakar: [14.68, -17.43], casablanca: [33.6, -7.61],
  "tanger med": [35.89, -5.5], algiers: [36.77, 3.07], tunis: [36.8, 10.3], rades: [36.8, 10.27], alexandria: [31.18, 29.87],
  "port said": [31.26, 32.3], damietta: [31.47, 31.76], "sokhna": [29.6, 32.35], "ain sokhna": [29.6, 32.35], "port sudan": [19.6, 37.22], berbera: [10.44, 45.01],
  // Europe
  rotterdam: [51.95, 4.14], antwerp: [51.26, 4.4], hamburg: [53.54, 9.97], bremerhaven: [53.56, 8.55], felixstowe: [51.96, 1.31],
  "london gateway": [51.5, 0.47], southampton: [50.9, -1.4], "le havre": [49.48, 0.11], marseille: [43.33, 5.33], valencia: [39.44, -0.32],
  barcelona: [41.35, 2.16], algeciras: [36.13, -5.44], genoa: [44.4, 8.92], "gioia tauro": [38.44, 15.9], trieste: [45.65, 13.77],
  piraeus: [37.94, 23.63], constanta: [44.17, 28.65], gdansk: [54.4, 18.67], gothenburg: [57.69, 11.9], lisbon: [38.7, -9.15], dublin: [53.35, -6.2],
  odesa: [46.49, 30.74], novorossiysk: [44.72, 37.78],
  // East and South-East Asia
  "laem chabang": [13.08, 100.88], bangkok: [13.7, 100.57], "ho chi minh city": [10.76, 106.75], "cat lai": [10.76, 106.79], haiphong: [20.86, 106.68],
  "port klang": [3.0, 101.39], singapore: [1.26, 103.84], "tanjung priok": [-6.1, 106.88], jakarta: [-6.1, 106.88], surabaya: [-7.2, 112.73],
  manila: [14.6, 120.96], yangon: [16.77, 96.17], shanghai: [31.23, 121.5], ningbo: [29.87, 121.88], qingdao: [36.07, 120.32], tianjin: [38.98, 117.75],
  shenzhen: [22.48, 113.88], guangzhou: [22.75, 113.6], "hong kong": [22.3, 114.17], busan: [35.1, 129.04], incheon: [37.46, 126.6],
  tokyo: [35.62, 139.78], yokohama: [35.45, 139.65], kobe: [34.68, 135.2], osaka: [34.65, 135.43], nagoya: [35.08, 136.88], kaohsiung: [22.61, 120.28], keelung: [25.13, 121.74],
  // Oceania
  sydney: [-33.97, 151.21], "port botany": [-33.97, 151.21], melbourne: [-37.84, 144.92], brisbane: [-27.38, 153.17], fremantle: [-32.05, 115.74], auckland: [-36.84, 174.77],
  // Americas
  "new orleans": [29.93, -90.06], houston: [29.73, -95.27], savannah: [32.08, -81.09], "new york": [40.67, -74.04], newark: [40.69, -74.15],
  "los angeles": [33.74, -118.26], "long beach": [33.75, -118.2], oakland: [37.8, -122.32], seattle: [47.6, -122.34], vancouver: [49.29, -123.1],
  montreal: [45.55, -73.53], santos: [-23.96, -46.3], paranagua: [-25.5, -48.52], "buenos aires": [-34.6, -58.37], rosario: [-32.95, -60.63],
  callao: [-12.05, -77.15], "san antonio": [-33.59, -71.62], valparaiso: [-33.03, -71.63], manzanillo: [19.05, -104.31], veracruz: [19.2, -96.13],
  cartagena: [10.4, -75.53], balboa: [8.95, -79.57], colon: [9.36, -79.9], guayaquil: [-2.28, -79.91],
};

/** Coordinates of a port by name ("Jebel Ali", "Port of Rotterdam", "Mundra, India"), or undefined. */
export function portCoords(name: string | undefined): [number, number] | undefined {
  if (!name) return undefined;
  const n = name.toLowerCase().replace(/\bport of\b/g, "").split(/[,(]/)[0].replace(/\s+/g, " ").trim();
  if (PORTS[n]) return PORTS[n];
  const noPort = n.replace(/\bport\b/g, "").trim();
  if (PORTS[noPort]) return PORTS[noPort];
  // "Jebel Ali Port" / "Rotterdam (Europoort)": try leading words.
  const words = noPort.split(" ");
  for (let k = words.length; k >= 1; k--) {
    const key = words.slice(0, k).join(" ");
    if (PORTS[key]) return PORTS[key];
  }
  return undefined;
}

/** The port in the table nearest to a point (for farms whose port is unknown). */
export function nearestPort(lat: number, lon: number): { name: string; coords: [number, number]; km: number } {
  let best = { name: "", coords: [0, 0] as [number, number], km: Infinity };
  for (const [name, c] of Object.entries(PORTS)) {
    const km = greatCircleKm([lat, lon], c);
    if (km < best.km) best = { name, coords: c, km };
  }
  return best;
}

export function greatCircleKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface FreightEstimate {
  usd_per_kg: number;
  usd_total: number;
  transit_days: number;
  route_km: number;
  great_circle_km: number;
  mode: string;
  formula: string;
}

/** Estimate from a great-circle distance (km). Pure; monotonic in distance. */
export function estimateFreight(greatCircle: number, shipping: ShippingClass, quantityKg: number): FreightEstimate {
  const m = FREIGHT_MODEL[shipping] ?? FREIGHT_MODEL.bagged_dry;
  const factor = shipping === "air_fresh" ? AIR_FACTOR : SEA_FACTOR;
  const route = greatCircle * factor;
  const perT = m.fixed_usd_per_t + m.usd_per_t_km * route;
  const perKg = perT / 1000;
  const days = Math.ceil(route / m.km_per_day + m.port_days);
  return {
    usd_per_kg: round(perKg, 4),
    usd_total: round(perKg * quantityKg, 2),
    transit_days: days,
    route_km: Math.round(route),
    great_circle_km: Math.round(greatCircle),
    mode: m.mode,
    formula: `${m.fixed_usd_per_t} USD/t + ${m.usd_per_t_km} USD/t-km x ${Math.round(route)} km (great circle ${Math.round(greatCircle)} km x ${factor}) = ${round(perT, 1)} USD/t; ${Math.round(route)} km / ${m.km_per_day} km/day + ${m.port_days} port days`,
  };
}

/** Estimate between two ports; `originFallback` (farm coordinates) is used when the origin port is unknown. */
export function estimateFreightBetween(
  originPort: string | undefined,
  destPort: string,
  shipping: ShippingClass,
  quantityKg: number,
  originFallback?: [number, number],
): (FreightEstimate & { origin_from: "port" | "farm" }) | undefined {
  const o = portCoords(originPort);
  const from = o ?? originFallback;
  const to = portCoords(destPort);
  if (!from || !to) return undefined;
  return { ...estimateFreight(greatCircleKm(from, to), shipping, quantityKg), origin_from: o ? "port" : "farm" };
}

function round(n: number, d: number) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
