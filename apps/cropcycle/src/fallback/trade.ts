// Who imports a crop, and how much: used by the sell stage to choose which
// destination markets to price (a market that buys a lot of the crop first).
//
// Source: UN Comtrade public preview API (key-less, at most 500 rows per call):
//   https://comtradeapi.un.org/public/v1/preview/C/A/HS?period=<year>&partnerCode=0&cmdCode=<HS6>&flowCode=M&includeDesc=true
// = every reporting country's total imports of that HS code from the world, by
// value (USD, mostly CIF). Telegraph has no trade-flow intent, so the stage asks
// for it through buy("TRADE_FLOW_IMPORTS", ..., {quoteOnly: true}) with this
// module as the fallback. If the live API fails, a 2024 snapshot taken from the
// same API on 2026-11-12 (top 10 importers per crop) is used instead.

import type { CropRule } from "../types.js";

export interface ImportRow {
  iso2: string;
  usd: number;
  /** Share of world imports, %. */
  share: number;
}

export interface ImportData {
  hs: string;
  year: number;
  world_usd: number;
  rows: ImportRow[]; // largest first
  source: "live" | "snapshot";
  url: string;
}

export const COMTRADE = "https://comtradeapi.un.org/public/v1/preview/C/A/HS";

export function comtradeUrl(hs: string, year: number): string {
  return `${COMTRADE}?period=${year}&partnerCode=0&cmdCode=${hs}&flowCode=M&includeDesc=true`;
}

// ISO3 -> ISO2 for Comtrade reporters (S19 "Other Asia, nes" is Taiwan).
const ISO3: Record<string, string> = {
  ARE: "AE", ARG: "AR", AUS: "AU", AUT: "AT", BEL: "BE", BGD: "BD", BGR: "BG", BRA: "BR", BWA: "BW", CAN: "CA", CHE: "CH", CHL: "CL", CHN: "CN",
  COL: "CO", CZE: "CZ", DEU: "DE", DNK: "DK", DZA: "DZ", ECU: "EC", EGY: "EG", ESP: "ES", ETH: "ET", FIN: "FI", FRA: "FR", GBR: "GB", GHA: "GH",
  GRC: "GR", HKG: "HK", HUN: "HU", IDN: "ID", IND: "IN", IRL: "IE", IRN: "IR", IRQ: "IQ", ISR: "IL", ITA: "IT", JOR: "JO", JPN: "JP", KEN: "KE",
  KOR: "KR", KWT: "KW", LKA: "LK", MAR: "MA", MEX: "MX", MYS: "MY", NGA: "NG", NLD: "NL", NOR: "NO", NPL: "NP", NZL: "NZ", OMN: "OM", PAK: "PK",
  PER: "PE", PHL: "PH", POL: "PL", PRT: "PT", QAT: "QA", ROU: "RO", RUS: "RU", SAU: "SA", SEN: "SN", SGP: "SG", SWE: "SE", THA: "TH", TUN: "TN",
  TUR: "TR", TZA: "TZ", UGA: "UG", UKR: "UA", URY: "UY", USA: "US", VNM: "VN", YEM: "YE", ZAF: "ZA", S19: "TW",
};

type Snap = { hs: string; year: number; world_usd: number; top: [string, number, number][] };

// Top 10 importers by value, UN Comtrade 2024 (retrieved 2026-11-12 from the URL above).
const SNAPSHOT: Record<string, Snap> = {
  soybean: { hs: "120190", year: 2024, world_usd: 80801116686, top: [["CHN", 52726084059, 65.3], ["ARG", 3224941399, 4.0], ["EGY", 1986097660, 2.5], ["THA", 1929177711, 2.4], ["JPN", 1899973692, 2.4], ["DEU", 1769524137, 2.2], ["TUR", 1765968592, 2.2], ["ESP", 1659536074, 2.1], ["MEX", 1439776389, 1.8], ["IDN", 1402568690, 1.7]] },
  wheat: { hs: "100199", year: 2024, world_usd: 39544492643, top: [["IDN", 3634610376, 9.2], ["DZA", 2084148264, 5.3], ["PHL", 2034577284, 5.1], ["CHN", 2017534329, 5.1], ["BRA", 1797598009, 4.5], ["ESP", 1728689978, 4.4], ["JPN", 1608943438, 4.1], ["ITA", 1503955708, 3.8], ["KOR", 1387035754, 3.5], ["DEU", 1360894085, 3.4]] },
  maize: { hs: "100590", year: 2024, world_usd: 39377715227, top: [["JPN", 3921743319, 10.0], ["CHN", 3719360674, 9.4], ["KOR", 2892292833, 7.3], ["EGY", 2256770120, 5.7], ["ESP", 2041592324, 5.2], ["MEX", 1782518388, 4.5], ["ITA", 1570722893, 4.0], ["COL", 1547523747, 3.9], ["SAU", 1213162212, 3.1], ["NLD", 1195805652, 3.0]] },
  rice: { hs: "100630", year: 2024, world_usd: 23926769397, top: [["IDN", 2437593525, 10.2], ["PHL", 2261346681, 9.5], ["SAU", 1980554817, 8.3], ["USA", 1514756783, 6.3], ["MYS", 1090875970, 4.6], ["CIV", 776450754, 3.2], ["BEN", 671506121, 2.8], ["ZAF", 640533430, 2.7], ["CHN", 630236072, 2.6], ["JPN", 613443350, 2.6]] },
  cotton: { hs: "520100", year: 2024, world_usd: 11364500002, top: [["CHN", 5314161292, 46.8], ["TUR", 1524913244, 13.4], ["IND", 989059295, 8.7], ["IDN", 811283270, 7.1], ["PAK", 743924860, 6.5], ["MYS", 301335308, 2.7], ["EGY", 271226742, 2.4], ["THA", 186615100, 1.6], ["MEX", 176767482, 1.6], ["KOR", 136524101, 1.2]] },
  coffee_arabica: { hs: "090111", year: 2024, world_usd: 31523572815, top: [["USA", 6319859239, 20.0], ["DEU", 4706705408, 14.9], ["ITA", 2753529337, 8.7], ["JPN", 1593132265, 5.1], ["ESP", 1164723009, 3.7], ["CHE", 1147475976, 3.6], ["FRA", 1039163844, 3.3], ["CAN", 1037269634, 3.3], ["CHN", 836769090, 2.7], ["KOR", 818097423, 2.6]] },
  tea: { hs: "090240", year: 2024, world_usd: 2837009989, top: [["PAK", 618534771, 21.8], ["GBR", 262643440, 9.3], ["EGY", 255892844, 9.0], ["USA", 183304501, 6.5], ["SAU", 162139503, 5.7], ["CHN", 114917110, 4.1], ["DEU", 104924717, 3.7], ["IRQ", 94544785, 3.3], ["JPN", 88935591, 3.1], ["POL", 76052721, 2.7]] },
  banana: { hs: "080390", year: 2024, world_usd: 14096222807, top: [["USA", 2828668153, 20.1], ["DEU", 1090429379, 7.7], ["JPN", 973086409, 6.9], ["CHN", 907476489, 6.4], ["NLD", 895712634, 6.4], ["FRA", 831082157, 5.9], ["GBR", 652968065, 4.6], ["ITA", 562471865, 4.0], ["CAN", 482890449, 3.4], ["POL", 386120554, 2.7]] },
  sugarcane: { hs: "170114", year: 2024, world_usd: 19332223214, top: [["IDN", 2911728312, 15.1], ["CHN", 2157880446, 11.2], ["USA", 1928288378, 10.0], ["IND", 1652986661, 8.6], ["MAR", 1385746069, 7.2], ["MYS", 1201420675, 6.2], ["DZA", 1195660688, 6.2], ["EGY", 889460869, 4.6], ["KOR", 878941526, 4.5], ["CAN", 847747848, 4.4]] },
  barley: { hs: "100390", year: 2024, world_usd: 9599751254, top: [["CHN", 3793729099, 39.5], ["SAU", 911251684, 9.5], ["NLD", 592122208, 6.2], ["BEL", 466136787, 4.9], ["ESP", 355266269, 3.7], ["JPN", 343452970, 3.6], ["DEU", 329853093, 3.4], ["BRA", 291196735, 3.0], ["MAR", 260630585, 2.7], ["DZA", 210675540, 2.2]] },
  sorghum: { hs: "100790", year: 2024, world_usd: 2807171478, top: [["CHN", 2592604295, 92.4], ["JPN", 39700744, 1.4], ["ZAF", 31980177, 1.1], ["BWA", 22562862, 0.8], ["ITA", 20046857, 0.7], ["S19", 18803460, 0.7], ["ESP", 13695076, 0.5], ["UGA", 8376959, 0.3], ["PHL", 6692204, 0.2], ["BRA", 5468491, 0.2]] },
  groundnut: { hs: "120242", year: 2024, world_usd: 4043597585, top: [["CHN", 640835809, 15.8], ["NLD", 616874330, 15.3], ["IDN", 416730150, 10.3], ["MEX", 251197208, 6.2], ["DEU", 233666080, 5.8], ["GBR", 190095065, 4.7], ["CAN", 167166510, 4.1], ["POL", 151737109, 3.8], ["DZA", 103513318, 2.6], ["FRA", 87556065, 2.2]] },
  chickpea: { hs: "071320", year: 2024, world_usd: 2057818419, top: [["IND", 414257001, 20.1], ["PAK", 297468004, 14.5], ["TUR", 267879652, 13.0], ["DZA", 201617632, 9.8], ["SAU", 81344132, 4.0], ["USA", 65157123, 3.2], ["ITA", 60118139, 2.9], ["ESP", 60050854, 2.9], ["GBR", 54523719, 2.6], ["EGY", 48273282, 2.3]] },
  lentil: { hs: "071340", year: 2024, world_usd: 3175143404, top: [["IND", 811004406, 25.5], ["TUR", 459818126, 14.5], ["DZA", 199724060, 6.3], ["EGY", 165770961, 5.2], ["PAK", 129885595, 4.1], ["LKA", 122769835, 3.9], ["CAN", 110995874, 3.5], ["COL", 107214184, 3.4], ["USA", 85628818, 2.7], ["MAR", 77344362, 2.4]] },
  onion: { hs: "070310", year: 2024, world_usd: 4358529779, top: [["USA", 521058124, 12.0], ["GBR", 328922507, 7.5], ["MYS", 324139965, 7.4], ["CAN", 291208693, 6.7], ["DEU", 247160195, 5.7], ["NLD", 193696871, 4.4], ["LKA", 143363931, 3.3], ["JPN", 132302897, 3.0], ["FRA", 128818256, 3.0], ["BRA", 101442859, 2.3]] },
  potato: { hs: "070190", year: 2024, world_usd: 5799237958, top: [["BEL", 1014649351, 17.5], ["NLD", 648338845, 11.2], ["ESP", 518939081, 8.9], ["USA", 350429872, 6.0], ["ITA", 323623248, 5.6], ["DEU", 302789862, 5.2], ["FRA", 220109141, 3.8], ["PRT", 187236134, 3.2], ["MEX", 119172664, 2.1], ["GRC", 111599916, 1.9]] },
  orange: { hs: "080510", year: 2024, world_usd: 5218393589, top: [["DEU", 514833584, 9.9], ["FRA", 467796589, 9.0], ["NLD", 343090338, 6.6], ["USA", 304394479, 5.8], ["CAN", 224995867, 4.3], ["GBR", 206613804, 4.0], ["KOR", 201743680, 3.9], ["SAU", 200038579, 3.8], ["CHN", 184544263, 3.5], ["HKG", 180782614, 3.5]] },
  apple: { hs: "080810", year: 2024, world_usd: 7220605972, top: [["DEU", 651031737, 9.0], ["GBR", 449193424, 6.2], ["IND", 417558082, 5.8], ["IDN", 317921589, 4.4], ["MEX", 316500603, 4.4], ["BRA", 290262410, 4.0], ["S19", 281417391, 3.9], ["THA", 249604986, 3.5], ["NLD", 245757032, 3.4], ["HKG", 224028979, 3.1]] },
  grape: { hs: "080610", year: 2024, world_usd: 10703917801, top: [["USA", 2544130574, 23.8], ["DEU", 984400991, 9.2], ["GBR", 763706180, 7.1], ["NLD", 621459107, 5.8], ["CAN", 598416765, 5.6], ["IDN", 436050011, 4.1], ["MEX", 327973496, 3.1], ["CHN", 325502472, 3.0], ["FRA", 309462019, 2.9], ["POL", 275149200, 2.6]] },
  mango: { hs: "080450", year: 2024, world_usd: 4114182617, top: [["USA", 1004764321, 24.4], ["CHN", 675637576, 16.4], ["NLD", 308593371, 7.5], ["GBR", 284731611, 6.9], ["DEU", 245720700, 6.0], ["CAN", 180905040, 4.4], ["KOR", 171161075, 4.2], ["ESP", 170347693, 4.1], ["FRA", 146172179, 3.6], ["PRT", 91951373, 2.2]] },
  sesame: { hs: "120740", year: 2024, world_usd: 4526831231, top: [["CHN", 1866439157, 41.2], ["TUR", 449690930, 9.9], ["JPN", 368880788, 8.1], ["IND", 216313972, 4.8], ["KOR", 176110113, 3.9], ["ISR", 133890000, 3.0], ["SAU", 102510710, 2.3], ["DEU", 101952971, 2.3], ["EGY", 98814050, 2.2], ["USA", 89090301, 2.0]] },
  tomato: { hs: "070200", year: 2024, world_usd: 11609948814, top: [["USA", 3759524755, 32.4], ["DEU", 1736380431, 15.0], ["FRA", 1142424660, 9.8], ["GBR", 794784495, 6.8], ["POL", 450860331, 3.9], ["CAN", 432181022, 3.7], ["NLD", 417326011, 3.6], ["ESP", 233453578, 2.0], ["ITA", 209019473, 1.8], ["ROU", 180293478, 1.6]] },
  garlic: { hs: "070320", year: 2024, world_usd: 3424908498, top: [["IDN", 747813397, 21.8], ["USA", 313731855, 9.2], ["MYS", 313248886, 9.1], ["BRA", 205688158, 6.0], ["DEU", 134894030, 3.9], ["NLD", 102627330, 3.0], ["GBR", 99594087, 2.9], ["ITA", 91391001, 2.7], ["FRA", 91268457, 2.7], ["CAN", 72958052, 2.1]] },
  mustard_rapeseed: { hs: "120510", year: 2024, world_usd: 12046637719, top: [["CHN", 3294156850, 27.3], ["DEU", 2739887825, 22.7], ["JPN", 1113557213, 9.2], ["BEL", 1044657669, 8.7], ["FRA", 588423435, 4.9], ["NLD", 549561027, 4.6], ["PAK", 420640970, 3.5], ["GBR", 400127816, 3.3], ["CZE", 202474767, 1.7], ["POL", 202316626, 1.7]] },
  sunflower: { hs: "120600", year: 2024, world_usd: 4193451414, top: [["BGR", 449330973, 10.7], ["NLD", 322671367, 7.7], ["ROU", 316545366, 7.5], ["ESP", 274359643, 6.5], ["DEU", 262210724, 6.3], ["FRA", 236951192, 5.7], ["UKR", 215815170, 5.1], ["TUR", 207991546, 5.0], ["HUN", 155332649, 3.7], ["AUT", 128551774, 3.1]] },
  chili_pepper: { hs: "090421", year: 2024, world_usd: 1772508872, top: [["CHN", 496949321, 28.0], ["USA", 271844247, 15.3], ["THA", 200407067, 11.3], ["ESP", 147073024, 8.3], ["MEX", 129822808, 7.3], ["MYS", 120013857, 6.8], ["LKA", 83439224, 4.7], ["IDN", 75787406, 4.3], ["DEU", 37332995, 2.1], ["JPN", 20269775, 1.1]] },
};

/** Snapshot data for a crop id, or undefined. */
export function snapshotImports(cropId: string): ImportData | undefined {
  const s = SNAPSHOT[cropId];
  if (!s) return undefined;
  return {
    hs: s.hs,
    year: s.year,
    world_usd: s.world_usd,
    rows: s.top.map(([iso3, usd, share]) => ({ iso2: ISO3[iso3] ?? iso3, usd, share })),
    source: "snapshot",
    url: comtradeUrl(s.hs, s.year),
  };
}

const memo = new Map<string, Promise<ImportData>>();
export function resetTradeCache() {
  memo.clear();
}

/** Live Comtrade world imports by reporter for an HS6 code (latest of year-1, year-2 with data). */
export function fetchImports(hs: string, now = new Date()): Promise<ImportData> {
  let p = memo.get(hs);
  if (!p) {
    p = (async () => {
      const errors: string[] = [];
      for (const year of [now.getUTCFullYear() - 2, now.getUTCFullYear() - 3]) {
        const url = comtradeUrl(hs, year);
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = (await res.json()) as { data?: { reporterISO?: string; primaryValue?: number }[] };
          const rows = (body.data ?? []).filter((r) => r.reporterISO && (r.primaryValue ?? 0) > 0);
          // A year with few reporters is still being filled in; prefer an older complete one.
          if (rows.length < 60) throw new Error(`only ${rows.length} reporters for ${year}`);
          const world = rows.reduce((s, r) => s + r.primaryValue!, 0);
          rows.sort((a, b) => b.primaryValue! - a.primaryValue!);
          return {
            hs,
            year,
            world_usd: Math.round(world),
            rows: rows.map((r) => ({ iso2: ISO3[r.reporterISO!] ?? r.reporterISO!, usd: Math.round(r.primaryValue!), share: Math.round((r.primaryValue! / world) * 1000) / 10 })),
            source: "live" as const,
            url,
          };
        } catch (e) {
          errors.push(`${year}: ${(e as Error).message}`);
        }
      }
      throw new Error(`UN Comtrade: ${errors.join("; ")}`);
    })();
    p.catch(() => memo.delete(hs));
    memo.set(hs, p);
  }
  return p;
}

/** Live data, else the snapshot; undefined when neither has the crop. */
export async function importsFor(crop: Pick<CropRule, "id" | "hs_code">, now = new Date()): Promise<{ data?: ImportData; error?: string }> {
  try {
    if (!/^\d{6}$/.test(crop.hs_code ?? "")) throw new Error(`no HS6 code for ${crop.id}`);
    return { data: await fetchImports(crop.hs_code, now) };
  } catch (e) {
    const snap = snapshotImports(crop.id);
    return { data: snap, error: (e as Error).message };
  }
}
