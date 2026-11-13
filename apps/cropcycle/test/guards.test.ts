// Input guards shared by the CLI and the API: photo URLs (SSRF), dates, and
// country and currency codes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { assertPublicUrl, isPublicIp, sniffMime } from "../src/vision/image.js";
import { isCountryCode, isCurrencyCode, isRealDate, sowingDateProblem } from "../src/dates.js";

test("isPublicIp refuses loopback, private, link-local, CGNAT and mapped forms", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "64:ff9b::10.0.0.1", "::ffff:0:7f00:1"]) {
    assert.equal(isPublicIp(ip), false, ip);
  }
  for (const ip of ["8.8.8.8", "13.237.89.59", "172.15.0.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:808:808"]) assert.equal(isPublicIp(ip), true, ip);
});

test("assertPublicUrl refuses non-https, credentials, local names and private literals", async () => {
  for (const u of ["https://[::ffff:127.0.0.1]:8814/x", "https://[64:ff9b::7f00:1]/x", "http://example.com/a.jpg", "https://user:pw@example.com/a.jpg", "https://localhost/a.jpg", "https://127.0.0.1:8813/api/status", "https://[::1]/a.jpg", "https://169.254.169.254/latest/meta-data", "https://printer.local/x.jpg", "not a url"]) {
    await assert.rejects(assertPublicUrl(u), Error, u);
  }
  await assert.doesNotReject(assertPublicUrl("https://8.8.8.8/a.jpg"));
});

test("sniffMime recognises the accepted image types and nothing else", () => {
  assert.equal(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(sniffMime(Buffer.from("RIFF0000WEBPVP8 ")), "image/webp");
  assert.equal(sniffMime(Buffer.from("<html>not an image</html>")), undefined);
});

test("dates: only real calendar dates, and no future sowing", () => {
  assert.equal(isRealDate("2026-02-28"), true);
  for (const d of ["2026-02-30", "2026-99-99", "garbage", "2026-2-3", ""]) assert.equal(isRealDate(d), false, d);
  assert.match(sowingDateProblem("2026-02-30")!, /not a real calendar date/);
  assert.match(sowingDateProblem("2999-01-01")!, /future/);
  assert.match(sowingDateProblem("1900-01-01")!, /more than/);
});

test("country and currency codes must be real ISO codes", () => {
  assert.equal(isCountryCode("KE"), true);
  assert.equal(isCountryCode("in"), true);
  for (const c of ["XX", "ZZ", "K", "KEN", "", 12]) assert.equal(isCountryCode(c), false, String(c));
  assert.equal(isCurrencyCode("KES"), true);
  for (const c of ["XYZ", "KE", "", null]) assert.equal(isCurrencyCode(c), false, String(c));
});
