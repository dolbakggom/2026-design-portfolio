import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { objectPath } from "./content.mjs";

export const hostname = "dev-liquid-glass.dolbakggom.com";
export const worker = "portfolio-dev-liquid-glass";
export const database = "portfolio-db-dev-liquid-glass";
export const bucket = "portfolio-media-dev-liquid-glass";
export const session = "portfolio-session-dev-liquid-glass";
export const wrangler = "node_modules/.bin/wrangler";
const production = readFileSync("wrangler.toml", "utf8");
const sourceId = production.match(/database_id\s*=\s*"([a-f0-9-]+)"/)?.[1];
const sourceKV = production.match(/^id\s*=\s*"([a-f0-9]+)"/m)?.[1];
const productionAudience = production.match(/^CLOUDFLARE_ACCESS_AUD = "([a-f0-9]{64})"/m)?.[1];
assert(sourceId && sourceKV && productionAudience);

export function previewConfig(build, id, kv) {
  assert.equal(build.name, worker);
  assert.equal(build.main, "entry.mjs");
  assert.equal(build.no_bundle, true);
  assert.equal(build.vars.LIQUID_GLASS_PREVIEW, "true");
  assert.match(id, /^[0-9a-f-]{36}$/);
  assert.match(kv, /^[0-9a-f]{32}$/);
  assert(id !== sourceId && kv !== sourceKV, "Production binding rejected");
  // Whitelist the generated entry and bindings. Do not pass routes to noninteractive Wrangler.
  return {
    name: worker, main: build.main, no_bundle: true, rules: build.rules,
    compatibility_date: build.compatibility_date, compatibility_flags: build.compatibility_flags,
    assets: { binding: "ASSETS", directory: "../client" },
    workers_dev: false, preview_urls: false,
    vars: {
      LIQUID_GLASS_PREVIEW: "true",
      CLOUDFLARE_ACCESS_ENABLED: "true",
      CLOUDFLARE_ACCESS_TEAM_DOMAIN: "dolbakggom.cloudflareaccess.com",
      BLOCKED_PRODUCTION_AUD: productionAudience,
      ADMIN_USERNAME: "dev-admin"
    },
    ratelimits: [{ name: "ADMIN_LOGIN_RATE_LIMITER", namespace_id: "72014", simple: { limit: 10, period: 60 } }],
    d1_databases: [{ binding: "DB", database_name: database, database_id: id, migrations_dir: "../../migrations" }],
    kv_namespaces: [{ binding: "SESSION", id: kv }],
    r2_buckets: [{ binding: "MEDIA_BUCKET", bucket_name: bucket }]
  };
}

export async function cloudflare() {
  const token = process.env.CLOUDFLARE_API_TOKEN || (!process.env.CI &&
    JSON.parse(execFileSync(wrangler, ["auth", "token", "--json"], { encoding: "utf8" })).token);
  assert(token, "Set LIQUID_GLASS_CF_API_TOKEN in the dev-liquid-glass GitHub environment");
  async function request(path, options = {}) {
    const res = await fetch("https://api.cloudflare.com/client/v4" + path, {
      ...options, redirect: "error", signal: AbortSignal.timeout(60000),
      headers: { ...options.headers, Authorization: "Bearer " + token }
    });
    if (res.status === 404 && options.method === "GET") return null;
    if (!res.ok) {
      const code = (await res.json().catch(() => null))?.errors?.[0]?.code;
      throw new Error(`Cloudflare ${options.method} ${path.split("/").slice(3, 5).join("/")} HTTP ${res.status} (${code ?? "unknown"})`);
    }
    return res;
  }
  async function json(path, method = "GET", data) {
    const res = await request(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
    if (!res) return null;
    const value = await res.json();
    assert(value.success, "Cloudflare request failed");
    return value.result;
  }
  const zones = await json("/zones?name=dolbakggom.com&status=active");
  assert(zones.length === 1 && zones[0].name === "dolbakggom.com", "Expected exactly one active dolbakggom.com zone");
  const account = zones[0].account.id;
  if (process.env.CLOUDFLARE_ACCOUNT_ID) assert.equal(account, process.env.CLOUDFLARE_ACCOUNT_ID);
  const base = "/accounts/" + account;
  const api = (path, ...args) => json(base + path, ...args);
  async function query(id, sql, params = []) {
    const results = await api(`/d1/database/${id}/query`, "POST", { sql, params });
    assert(results.length === 1 && results[0].success, "D1 statement failed");
    return results[0].results;
  }
  function read(sql, params) {
    assert(/^SELECT [\w,]+ FROM (assets|asset_variants|profile|timeline_items|works|work_blocks) /.test(sql) && !sql.includes(";"));
    return query(sourceId, sql, params);
  }
  function target(id) {
    assert.match(id, /^[0-9a-f-]{36}$/);
    assert.notEqual(id, sourceId);
    return (sql, params) => query(id, sql, params);
  }
  async function copy({ r2_key, size, mime }) {
    const path = (name) => base + "/r2/buckets/" + name + "/objects/" + objectPath(r2_key);
    const res = await request(path("portfolio-media"), { method: "GET" });
    assert(res, "Missing R2 source");
    const bytes = Buffer.from(await res.arrayBuffer());
    if (size) assert.equal(bytes.length, size);
    const type = mime || res.headers.get("content-type");
    assert(type?.startsWith("image/"), "Unexpected R2 media type");
    await request(path(bucket), { method: "PUT", headers: { "content-type": type }, body: bytes });
    const check = await request(path(bucket), { method: "GET" });
    assert(check && bytes.equals(Buffer.from(await check.arrayBuffer())), "R2 verification failed");
  }
  return { api, account, target, read, copy };
}

export async function attachDomain(api) {
  const path = "/workers/scripts/" + worker + "/domains";
  const origins = [{ hostname, zone_name: "dolbakggom.com" }];
  const plan = await api(path + "/changeset?replace_state=true", "POST", origins);
  assert(!plan.conflicting.length && !plan.removed.length && !plan.updated.some(d => d.modified),
    "Existing Cloudflare DNS or custom domain conflict");
  if (plan.added.length) {
    assert(plan.added.length === 1 && plan.added[0].hostname === hostname);
    await api(path + "/records", "PUT", {
      origins, override_scope: false, override_existing_origin: false, override_existing_dns_record: false
    });
  }
}
