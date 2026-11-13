// Shared types. Every stage (plan, monitor, sell) and the dashboard use these,
// so change them with care.

export type Stage = "plan" | "monitor" | "sell" | "probe" | "explain";

export interface Farm {
  id: number;
  name: string;
  /** Place name sent to Telegraph intents, e.g. "Ludhiana, Punjab, India". */
  location: string;
  lat: number;
  lon: number;
  /** ISO 3166-1 alpha-2, e.g. "IN". */
  country: string;
  /** ISO 4217 currency the farmer sells in, e.g. "INR". */
  currency: string;
  area_ha: number;
  /** Nearest export port, e.g. "Mundra". Used by the sell stage. */
  port?: string;
  /** Crop currently in the ground (a CropRule id), set when a plan is accepted. */
  current_crop?: string;
  /** ISO date the current crop was sown. */
  sown_on?: string;
  /** Crop grown last season (a CropRule id), for rotation rules. */
  previous_crop?: string;
  /** true = irrigated, false = rain-fed, undefined = not known. Decides how a rain shortfall is treated. */
  irrigated?: boolean;
  created_at: string;
}

/** One data point the agent obtained, with where it came from and what it cost. */
export interface Bought {
  /** Row id in the `asks` ledger table. */
  ask_id: number;
  intent: string;
  params: Record<string, unknown>;
  /**
   * paid        = answered by a Telegraph miner and paid for
   * cache       = a recent paid answer for the same intent + params, reused
   * fallback    = Telegraph could not be paid or its answer failed the field
   *               check, so the value came from a free public API instead
   * unavailable = no usable value from anywhere
   */
  mode: "paid" | "cache" | "fallback" | "unavailable";
  /** True when every field in `need` is present and (for Telegraph) marked ok. */
  trusted: boolean;
  /** The answer, in the intent's response shape (or the fallback's mapping of it). */
  value: Record<string, unknown>;
  field_status?: Record<string, string>;
  /** What was actually charged for this data point. 0 for fallback / cache. */
  cost_usd: number;
  /** What the node quoted (free to obtain), even when nothing was paid. */
  quote_usd?: number;
  miner_id?: string;
  miner_name?: string;
  rail?: "escrow" | "x402";
  receipt_hash?: string;
  signal_hash?: string;
  epoch_id?: number;
  tx_hash?: string;
  /** Name and URL of the free API used when mode = fallback. */
  provider?: string;
  provider_url?: string;
  /** Why Telegraph was not used or not trusted, if so. */
  note?: string;
  at: string;
}

// ---------- rule database (src/data/*.json) ----------

export type SoilTexture = "light" | "medium" | "heavy" | "organic";
export type Level = "low" | "medium" | "high";

/** One crop's requirements. Ranges follow FAO ECOCROP: optimal inside absolute. */
export interface CropRule {
  id: string; // "maize"
  name: string; // "Maize (corn)"
  scientific: string;
  category: "cereal" | "pulse" | "oilseed" | "vegetable" | "fruit" | "root_tuber" | "fibre" | "forage" | "spice" | "beverage" | "sugar" | "cover";
  /** Botanical family, used by rotation rules. */
  family: string;
  /** Mean growing-season air temperature, degrees C. */
  temp_opt_min: number;
  temp_opt_max: number;
  temp_abs_min: number;
  temp_abs_max: number;
  /** Rainfall (or irrigation) needed over one crop cycle, mm. */
  rain_opt_min: number;
  rain_opt_max: number;
  rain_abs_min: number;
  rain_abs_max: number;
  ph_opt_min: number;
  ph_opt_max: number;
  ph_abs_min: number;
  ph_abs_max: number;
  soil_textures: SoilTexture[];
  cycle_days_min: number;
  cycle_days_max: number;
  /** Growing degree days: base temperature and total to maturity. */
  gdd_base_c: number;
  gdd_to_maturity: number;
  /** Growth stages in order; `gdd_fraction` is the share of gdd_to_maturity at which the stage STARTS (first is 0). */
  stages: { name: string; gdd_fraction: number; description: string }[];
  nitrogen_fixer: boolean;
  frost_tolerant: boolean;
  drought_tolerance: Level;
  waterlogging_tolerance: Level;
  /** Sensitivity to ground-level ozone and particulates. */
  ozone_sensitivity: Level;
  /** Crop ids that grow well between rows or in the gap before/after this crop. */
  intercrops: string[];
  /** Main pests to search news for, e.g. "fall armyworm". */
  key_pests: string[];
  /** Typical yield, tonnes per hectare (world average order of magnitude). */
  typical_yield_t_ha: number;
  /** Harmonized System code (6 digits) for the traded product. */
  hs_code: string;
  /** How the product ships: affects freight and shelf life. */
  shipping: "bulk_dry" | "bagged_dry" | "reefer" | "air_fresh";
  shelf_life_days: number;
  sources: string[]; // URLs
}

export interface RotationRule {
  id: string;
  /** What the rule matches: previous crop's family or id -> candidate's family or id. */
  previous: { family?: string; id?: string; category?: string; nitrogen_fixer?: boolean };
  next: { family?: string; id?: string; category?: string; nitrogen_fixer?: boolean };
  /** Added to the candidate's 0-100 score (negative = penalty). */
  effect: number;
  reason: string;
  source: string;
}

export interface DiseaseRule {
  id: string; // "tomato_late_blight"
  crop: string; // CropRule id
  name: string;
  pathogen: string;
  kind: "fungal" | "bacterial" | "viral" | "oomycete" | "pest" | "nutrient" | "abiotic";
  symptoms: string[];
  /** Weather that favours it, used to warn before symptoms show. */
  favoured_by: { temp_min_c?: number; temp_max_c?: number; humid?: boolean; wet_leaves?: boolean; dry?: boolean };
  remedies: { cultural: string[]; biological: string[]; chemical: string[] };
  severity: Level;
  /** Class labels from image classifiers that map to this disease (e.g. PlantVillage "Tomato___Late_blight"). */
  classifier_labels: string[];
  sources: string[];
}

export interface MarketRule {
  /** Destination country ISO2. */
  country: string;
  name: string;
  currency: string;
  /** Main import port, as a name Telegraph port intents understand, e.g. "Rotterdam". */
  port: string;
  /** Crop categories or ids this market imports in volume. */
  imports: string[];
  /** Plain-language import requirements worth flagging (phytosanitary, MRLs...). */
  requirements: string[];
  sources: string[];
}

// ---------- stage reports ----------

export interface CropCandidate {
  crop: string; // CropRule id
  name: string;
  score: number; // 0-100
  /** Per-factor sub-scores, 0-1, and the sentence explaining each. */
  factors: { factor: string; score: number; weight: number; why: string }[];
  role: "main" | "intermediary";
  sow_window: string;
  expected_harvest: string;
  risks: string[];
}

export interface PlanReport {
  farm_id: number;
  generated_at: string;
  /** The conditions the engine scored against, each traceable to `evidence`. */
  conditions: Record<string, unknown>;
  main: CropCandidate[]; // ranked, best first
  intermediary: CropCandidate[]; // intercrops / cover crops for the top main crop
  rejected: { crop: string; why: string }[];
  alerts: string[];
  summary: string;
  assumptions: string[];
  evidence: Bought[];
  cost_usd: number;
}

export interface DailyReport {
  farm_id: number;
  date: string;
  weather: Record<string, unknown>;
  storm: Record<string, unknown>;
  air: Record<string, unknown>;
  /** Stage tracker for the crop in the ground, if any. */
  crop_stage?: {
    crop: string;
    days_since_sowing: number;
    gdd_accumulated: number;
    gdd_to_maturity: number;
    stage: string;
    next_stage?: string;
    est_harvest?: string;
    /** How est_harvest was made: climate_normals | recent_14d | season_avg | mature | none. */
    est_harvest_basis?: string;
    gdd_to_next_stage?: number | null;
    gdd_method?: string;
  };
  /** How the numbers were made, and anything that could not be fetched. */
  notes?: string[];
  alerts: { level: "info" | "watch" | "warning" | "severe"; kind: string; message: string; action: string }[];
  evidence: Bought[];
  cost_usd: number;
}

export interface PhotoReport {
  farm_id: number;
  image: string;
  at: string;
  crop?: string;
  growth_stage?: string;
  healthy: boolean | null;
  /** Ranked diagnoses; `rule` is the matched DiseaseRule id, if any. */
  diagnoses: { label: string; confidence: number; rule?: string; name?: string }[];
  remedies?: DiseaseRule["remedies"];
  /** Which provider produced the diagnosis: "telegraph:<intent>", "local:<model>", "claude", "manual". */
  provider: string;
  notes: string[];
  evidence: Bought[];
  cost_usd: number;
}

export interface MarketOption {
  country: string;
  name: string;
  port: string;
  currency: string;
  /** Local wholesale/import price found, per kg, in the destination currency, and where it came from. */
  price_per_kg_local: number | null;
  price_per_kg_usd: number | null;
  fx_rate_to_usd: number | null;
  freight_per_kg_usd: number | null;
  transit_days: number | null;
  port_wait_hours: number | null;
  congestion: string | null;
  delay_risk: number | null;
  /** price - freight - handling, in USD and in the farmer's currency. */
  netback_per_kg_usd: number | null;
  netback_per_kg_farm_ccy: number | null;
  total_netback_farm_ccy: number | null;
  /** True when transit + waiting fits inside the product's shelf life. */
  shelf_life_ok: boolean | null;
  requirements: string[];
  verdict: "sell" | "consider" | "avoid";
  why: string[];
  /** Farm-to-export-port haul, USD per kg (null when it cannot be estimated). */
  inland_per_kg_usd?: number | null;
  /** destination = a destination (CIF-like) price; benchmark_fob = a world export-side price. Null when no price. */
  price_basis?: "destination" | "benchmark_fob" | null;
  /** Whether ocean freight was subtracted in the netback (only for a destination price). */
  ocean_freight_in_netback?: boolean;
  /** Why this market was priced at all (import share or distance). */
  selected_because?: string;
  /** The market's share of world imports of the crop, %, when known (UN Comtrade). */
  import_share_pct?: number | null;
}

export interface SellReport {
  farm_id: number;
  crop: string;
  quantity_kg: number;
  generated_at: string;
  domestic: { price_per_kg_farm_ccy: number | null; note: string };
  options: MarketOption[]; // ranked, best first
  recommendation: string;
  assumptions: string[];
  evidence: Bought[];
  cost_usd: number;
}
