import { required, serve } from "../../http.js";
import { verify } from "../../records.js";

export default serve((p) => verify(required(p, "location", "place", "q"), required(p, "date", "day")));

export const config = { path: "/v1/verify", method: "GET" };
