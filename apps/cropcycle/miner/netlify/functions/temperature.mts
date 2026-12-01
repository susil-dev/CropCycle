import { required, serve } from "../../http.js";
import { temperature } from "../../records.js";

export default serve((p) => temperature(required(p, "location", "place", "q")));

export const config = { path: "/v1/temperature", method: "GET" };
