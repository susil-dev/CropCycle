// Which miner answers which intent. The node's own routing sent CropCycle's
// asks to off-topic miners (a spaceflight-reports search for pest news,
// Crossref for crop prices), so for some intents the app names its miner, and
// for others it stops paying. Evidence: docs/EVIDENCE.md (paid run 2026-11-14)
// and docs/Telegraph Intents and Miners.md (leaderboard 2026-11-30).

/** The app's own miner (miner/ in this repo), asked directly for the intents it serves. */
export const OWN_MINER = "cropcycle-farm-signals";

export const DIRECT_MINERS: Readonly<Record<string, string>> = {
  WEATHER_FORECAST_GENERAL: OWN_MINER,
  STORM_ALERT_GENERAL: OWN_MINER,
  NEWS_SEARCH_GENERAL: OWN_MINER,
};

/**
 * Intents where no paid answer passed the app's checks on 2026-11-14 and the
 * leaderboard is no better: quote, then fall back. The counts are paid rows in
 * evidence/ledger-paid-2026-11-14.json (test/routing.test.ts checks them).
 */
export const QUOTE_ONLY: Readonly<Record<string, string>> = {
  WEB_SEARCH_GENERAL: "0 of 7 paid answers usable on 2026-11-14 (Crossref, risk-intel miners)",
  LIVE_PORT_CONGESTION_GENERAL: "0 of 5 paid answers usable on 2026-11-14; leaderboard top score 0.14",
  RESEARCH_QUERY_GENERAL: "0 of 3 paid answers usable on 2026-11-14 (Federal Register miner)",
  SATELLITE_IMAGERY_ANALYSIS_GENERAL: "0 of 3 paid answers usable on 2026-11-14; no miner reads farm-scale imagery",
  CHAT_COMPLETION_GENERAL: "0 of 2 paid answers usable on 2026-11-14",
};

/** CROPCYCLE_DIRECT=off and CROPCYCLE_QUOTE_ONLY=off restore plain node routing and paying everywhere. */
export function directMiner(intent: string): string | undefined {
  return process.env.CROPCYCLE_DIRECT === "off" ? undefined : DIRECT_MINERS[intent];
}

export function quoteOnlyReason(intent: string): string | undefined {
  return process.env.CROPCYCLE_QUOTE_ONLY === "off" ? undefined : QUOTE_ONLY[intent];
}
