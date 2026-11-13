// Loads the photo to analyse from a local path or an https URL. The photo is the
// farmer's own input, not bought data, so it is fetched directly (not through
// buy()); only its hash goes into any ledger row.
//
// A URL comes from whoever uses the dashboard, so it is fetched defensively: the
// host must resolve only to public addresses (no loopback, private, link-local
// or cloud-metadata ranges), each redirect is checked the same way, and the body
// is read up to the size limit and no further.

import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { extname } from "node:path";
import type { LoadedImage } from "./types.js";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export async function loadImage(source: string): Promise<LoadedImage> {
  const isUrl = /^https?:\/\//i.test(source);
  let bytes: Buffer;
  let mime: string | undefined;
  if (isUrl) {
    ({ bytes, mime } = await fetchPublicImage(source));
  } else {
    bytes = await readFile(source);
  }
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(`image is ${bytes.length} bytes, over the ${MAX_IMAGE_BYTES} limit`);
  mime = sniffMime(bytes) ?? mime ?? mimeFromExt(source);
  if (!mime?.startsWith("image/")) throw new Error(`not an image (${mime ?? "unknown type"})`);
  return { source, isUrl, bytes, mime, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/** Sniffs the first bytes: the only image types the app accepts. */
export function sniffMime(b: Buffer): string | undefined {
  if (b[0] === 0xff && b[1] === 0xd8) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (b.subarray(0, 3).toString() === "GIF") return "image/gif";
  return undefined;
}

function mimeFromExt(p: string): string | undefined {
  const e = extname(p.split("?")[0]!).toLowerCase();
  return ({ ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif" } as Record<string, string>)[e];
}

async function fetchPublicImage(start: string): Promise<{ bytes: Buffer; mime?: string }> {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(url);
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(30_000) });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) throw new Error(`image URL redirected (${res.status}) without a location`);
      url = new URL(next, url).href;
      continue;
    }
    if (!res.ok) throw new Error(`image download failed: ${res.status} ${res.statusText}`);
    const len = Number(res.headers.get("content-length") || 0);
    if (len > MAX_IMAGE_BYTES) throw new Error(`image is ${len} bytes, over the ${MAX_IMAGE_BYTES} limit`);
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += c.length;
      if (size > MAX_IMAGE_BYTES) throw new Error(`image is over the ${MAX_IMAGE_BYTES} byte limit`);
      chunks.push(Buffer.from(c));
    }
    return { bytes: Buffer.concat(chunks), mime: res.headers.get("content-type")?.split(";")[0]!.trim() };
  }
  throw new Error(`image URL redirected more than ${MAX_REDIRECTS} times`);
}

/** Throws unless the URL is https, has no credentials, and its host resolves only to public addresses. */
export async function assertPublicUrl(raw: string): Promise<void> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("not a valid image URL");
  }
  if (u.protocol !== "https:") throw new Error("only https image URLs are accepted");
  if (u.username || u.password) throw new Error("image URLs with credentials are not accepted");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i.test(host)) throw new Error("image URL points at a local or internal host");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => {
    throw new Error(`image host ${host} could not be resolved`);
  });
  if (!addrs.length) throw new Error(`image host ${host} could not be resolved`);
  for (const a of addrs) if (!isPublicIp(a.address)) throw new Error("image URL points at a private or local address");
}

/** False for loopback, private, link-local, CGNAT, multicast, reserved and IPv4-mapped forms of those. */
export function isPublicIp(ip: string): boolean {
  const s6 = ip.toLowerCase().replace(/^\[|\]$/g, "");
  // IPv4 embedded in IPv6, in either notation (the URL parser rewrites
  // ::ffff:127.0.0.1 as ::ffff:7f00:1): IPv4-mapped (::ffff:0:0/96),
  // IPv4-translated (::ffff:0:0:0/96) and NAT64 (64:ff9b::/96).
  const embedded = s6.match(/^(?:::ffff:(?:0:)?|64:ff9b::)(.+)$/);
  if (embedded) {
    const tail = embedded[1]!;
    if (isIP(tail) === 4) return isPublicIp(tail);
    const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const hi = parseInt(hex[1]!, 16), lo = parseInt(hex[2]!, 16);
      return isPublicIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return false;
  }
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a === 169 && b === 254) return false; // link-local, cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (isIP(ip) === 6) {
    const s = ip.toLowerCase();
    if (s === "::" || s === "::1") return false;
    if (/^f[cd]/.test(s)) return false; // unique local
    if (/^fe[89ab]/.test(s)) return false; // link-local
    if (/^ff/.test(s)) return false; // multicast
    return true;
  }
  return false;
}
