import { MinerError } from "./core.js";

type Handler = (p: URLSearchParams) => Promise<Record<string, unknown>>;

/** GET handler: query params in, the intent's fields as JSON out; failures are real HTTP errors so callers are not charged. */
export function serve(handler: Handler) {
  return async (req: Request): Promise<Response> => {
    const params = new URL(req.url).searchParams;
    try {
      const body = await handler(params);
      return Response.json({ ...body, answered_at: new Date().toISOString() }, { headers: { "cache-control": "public, max-age=300" } });
    } catch (e) {
      const status = e instanceof MinerError ? e.status : 502;
      const error = e instanceof Error ? e.message : String(e);
      return Response.json({ error }, { status });
    }
  };
}

export function required(p: URLSearchParams, ...names: string[]): string {
  for (const n of names) {
    const v = p.get(n)?.trim();
    if (v) return v;
  }
  throw new MinerError(`${names[0]} is required`, 400);
}
