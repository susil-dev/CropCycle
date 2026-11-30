import { storm } from "../../core.js";
import { required, serve } from "../../http.js";

export default serve((p) => storm(required(p, "location", "place", "q"), p.get("window_hours")));

export const config = { path: "/v1/storm", method: "GET" };
