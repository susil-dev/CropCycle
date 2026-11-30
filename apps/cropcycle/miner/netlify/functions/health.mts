
export default async () => Response.json({ ok: true, miner: "cropcycle-farm-signals" });

export const config = { path: "/v1/health", method: "GET" };
