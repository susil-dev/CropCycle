import { news } from "../../core.js";
import { required, serve } from "../../http.js";

export default serve((p) => news(required(p, "query", "q")));

export const config = { path: "/v1/news", method: "GET" };
