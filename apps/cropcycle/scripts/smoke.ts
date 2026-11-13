// Quick check that the gateway reaches the node: one ask with a stub fallback.
import { buy, payingStatus } from "../src/gateway.js";
console.log(payingStatus());
const b = await buy("WEATHER_FORECAST_GENERAL", { location: "Ludhiana, India", window_hours: 72 }, { stage: "probe", need: ["temp_max_c"], fallback: { provider: "stub", fetch: async () => ({ temp_max_c: 25 }) } });
console.log(JSON.stringify(b, null, 1));
console.log(payingStatus());
