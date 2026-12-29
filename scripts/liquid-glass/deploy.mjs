import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { CloudflareChallenge, verifyDeployment, verifyPublicRoutes } from "./verify.mjs";
import { cloudflare, previewConfig, attachDomain, hostname, worker, database, bucket, session, wrangler } from "./cloudflare.mjs";
import { adminSecrets, withSessionKey } from "./secrets.mjs";
import { publicContent, populate } from "./content.mjs";

const build = JSON.parse(readFileSync("dist/server/wrangler.json", "utf8"));
const config = "dist/server/wrangler.preview.json";
const command = (...args) => execFileSync(wrangler, [...args, "--config", config], { stdio: "inherit" });
function configure(id, kv) {
  writeFileSync(config, JSON.stringify(previewConfig(build, id, kv), null, 2));
}
configure(build.d1_databases[0].database_id, build.kv_namespaces[0].id);
if (process.argv.includes("--dry-run")) {
  command("deploy", "--dry-run", "--outdir", "../preview-dry-run");
  process.exit(0);
}

const branch = process.env.WORKERS_CI_BRANCH || process.env.GITHUB_REF_NAME ||
  execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
assert.equal(branch, "dev-liquid-glass");
if (process.env.GITHUB_ACTIONS) {
  assert.equal(process.env.GITHUB_REPOSITORY, "dolbakggom/2026-design-portfolio");
  assert.equal(process.env.GITHUB_REF, "refs/heads/dev-liquid-glass");
  assert.equal(process.env.GITHUB_EVENT_NAME, "push");
}
assert(!process.env.WRANGLER_CI_OVERRIDE_NAME || process.env.WRANGLER_CI_OVERRIDE_NAME === worker);
const { api, account, read, target, copy } = await cloudflare();
process.env.CLOUDFLARE_ACCOUNT_ID = account;
const domains = await api("/workers/domains");
assert(domains.every(d => (d.hostname === hostname) === (d.service === worker)), "Unexpected domain mapping");
const dbs = await api("/d1/database?name=" + database);
let db = dbs.find(d => d.name === database);
const deployed = await api("/workers/scripts/" + worker + "/settings");
if (deployed) {
  assert(db && deployed.bindings.some(b => b.name === "LIQUID_GLASS_PREVIEW" && b.text === "true"),
    "Refusing to replace an unrelated Worker");
}
const existingBucket = await api("/r2/buckets/" + bucket);
const namespaces = await api("/storage/kv/namespaces?per_page=1000");
let kv = namespaces.find(n => n.title === session);
const fresh = !db;
if (fresh) {
  assert(!kv && !existingBucket && !deployed, "Staging resource name collision");
  const source = await read("SELECT id FROM works WHERE published=1 LIMIT 1");
  assert(source.length, "No published works");
  db = await api("/d1/database", "POST", { name: database });
}
assert.equal(db.name, database);
const write = target(db.uuid);
if (fresh) {
  await write("CREATE TABLE liquid_glass_preview (worker TEXT PRIMARY KEY, ready INTEGER NOT NULL, session_id TEXT)");
  await write("INSERT INTO liquid_glass_preview(worker,ready) VALUES (?,0)", [worker]);
}
const [state] = await write("SELECT ready,session_id FROM liquid_glass_preview WHERE worker=?", [worker]);
assert(state, "Unrecognized database");
if (!state.ready) {
  assert(!deployed, "A deployed database cannot be reseeded");
  if (!existingBucket) await api("/r2/buckets", "POST", { name: bucket });
  if (!kv) kv = await api("/storage/kv/namespaces", "POST", { title: session });
} else {
  assert(existingBucket && kv && state.session_id === kv.id, "Missing or changed preview binding");
}
configure(db.uuid, kv.id);
command("d1", "migrations", "apply", database, "--remote");
await write(readFileSync("scripts/liquid-glass/login-challenges.sql", "utf8"));

if (!state.ready) {
  const snapshot = await publicContent(read);
  const queue = Array.from(snapshot.objects.values());
  console.log("Copying", queue.length, "R2 objects");
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length) await copy(queue.pop());
  }));
  await populate(write, snapshot);
  await write("UPDATE liquid_glass_preview SET ready=1,session_id=? WHERE worker=?", [kv.id, worker]);
}
const works = await write("SELECT slug FROM works WHERE published=1 ORDER BY sort_order");
assert(works.length);
console.log("Published preview works:", works.length);
const commit = process.env.GITHUB_SHA || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
assert.match(commit, /^[0-9a-f]{40}$/);
const tag = commit.slice(0, 12);
const bindings = deployed?.bindings ?? [];
const retained = adminSecrets.filter(name => bindings.some(b => b.name === name));
// Report only non-sensitive binding checks, never the Cloudflare settings payload.
if (deployed) {
  const missing = [...adminSecrets, "SESSION_SECRET", "ADMIN_LOGIN_RATE_LIMITER"].filter(
    name => !bindings.some(b => b.name === name && b.type === (name === "ADMIN_LOGIN_RATE_LIMITER" ? "ratelimit" : "secret_text"))
  );
  console.log("Preview admin bindings before deployment:", missing.length ? "missing " + missing.join(", ") : "present");
}
withSessionKey(bindings, (...options) => command("deploy", "--tag", tag, ...options));
await attachDomain(api);
await verifyDeployment(api, { tag, dbId: db.uuid, kvId: kv.id, retained });

console.log("Verified active Worker", tag, "with isolated D1, R2, KV and domain", hostname);
const origin = "https://" + hostname;
const get = async path => {
  const response = await fetch(origin + path, {
    redirect: "manual",
    headers: { "user-agent": "PortfolioDeploymentCheck/1.0 (github.com/dolbakggom/2026-design-portfolio)" },
    signal: AbortSignal.timeout(10000)
  });
  if (response.status === 403 && response.headers.get("cf-mitigated") === "challenge") {
    await response.body?.cancel();
    throw new CloudflareChallenge(path);
  }
  return response;
};
try {
  await verifyPublicRoutes(get, works, domains.some(d => d.hostname === hostname) ? 15 : 72, retained.length === adminSecrets.length);
  console.log("Verified HTTPS and public routes at", origin);
} catch (error) {
  if (!(error instanceof CloudflareChallenge) || !process.env.GITHUB_ACTIONS) throw error;
  console.warn("::warning::Cloudflare challenged this GitHub runner. Deployment verified via API only. Check public routes from a browser.");
}
