import assert from "node:assert/strict";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const config = JSON.parse(readFileSync("dist/server/wrangler.json", "utf8"));
assert.equal(config.name, "portfolio-dev-liquid-glass");
assert.equal(config.vars.LIQUID_GLASS_PREVIEW, "true");
writeFileSync("dist/client/robots.txt", "User-agent: *\nDisallow: /\n");
appendFileSync("dist/client/_headers", "\n/*\n  X-Robots-Tag: noindex, nofollow, noarchive\n");
