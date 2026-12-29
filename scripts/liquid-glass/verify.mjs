import assert from "node:assert/strict";
import { worker, hostname, bucket } from "./cloudflare.mjs";
import { setTimeout as delay } from "node:timers/promises";

export class CloudflareChallenge extends Error {}

// Check the version serving traffic, not just the most recently uploaded version.
export async function verifyDeployment(api, { tag, dbId, kvId, retained = [] }) {
  const path = "/workers/scripts/" + worker;
  const { deployments } = await api(path + "/deployments");
  const active = deployments[0]?.versions.find(v => v.percentage === 100);
  assert(active, "Expected one active preview version");
  const version = await api(path + "/versions/" + active.version_id);
  assert.equal(version.annotations?.["workers/tag"], tag, "Active Worker does not match this commit");
  const bindings = version.resources.bindings;
  const has = (name, type, field, value) => bindings.some(
    b => b.name === name && b.type === type && b[field] === value
  );
  assert(has("DB", "d1", "id", dbId), "Wrong preview D1 binding");
  assert(has("MEDIA_BUCKET", "r2_bucket", "bucket_name", bucket), "Wrong preview R2 binding");
  assert(has("SESSION", "kv_namespace", "namespace_id", kvId), "Wrong preview KV binding");
  assert(has("LIQUID_GLASS_PREVIEW", "plain_text", "text", "true"), "Preview restrictions missing");
  assert(has("ADMIN_USERNAME", "plain_text", "text", "dev-admin"), "Preview username missing");
  assert(has("CLOUDFLARE_ACCESS_ENABLED", "plain_text", "text", "true"), "Access disabled");
  assert(bindings.some(b => b.type === "ratelimit" && b.name === "ADMIN_LOGIN_RATE_LIMITER"), "Login limit missing");
  for (const name of ["SESSION_SECRET", ...retained]) {
    assert(bindings.some(b => b.type === "secret_text" && b.name === name), "Missing preview secret " + name);
  }
  const domains = await api("/workers/domains");
  assert(domains.some(d => d.hostname === hostname && d.service === worker), "Missing custom domain");
}

export async function waitForHealth(get, attempts, pause = delay) {
  let reason;
  for (let i = 1; i <= attempts; i++) {
    try {
      const response = await get("/api/health");
      const type = response.headers.get("content-type")?.split(";")[0];
      if (response.ok && type === "application/json") {
        const { status } = await response.json();
        if (status === "ok") return response.headers.get("x-portfolio-preview-ready");
        reason = "D1 health is degraded";
      } else {
        reason = `HTTP ${response.status} (${type ?? "unknown"})`;
        await response.body?.cancel();
      }
    } catch (error) {
      if (error instanceof CloudflareChallenge) throw error;
      reason = error.cause?.code ?? error.name;
    }
    if (i === 1 || i % 6 === 0) console.log(`Preview health ${i}/${attempts}: ${reason}`);
    if (i < attempts) await pause(5000);
  }
  throw new Error("Preview health check failed: " + reason);
}

export function isProtectedAdminResponse(response, configured) {
  if (response.status === 403 || (response.status === 404 && !configured)) return true;
  if (![302, 303, 307].includes(response.status)) return false;
  const destination = new URL(response.headers.get("location"), "https://" + hostname);
  return destination.protocol === "https:" &&
    [hostname, "dolbakggom.cloudflareaccess.com"].includes(destination.host) &&
    destination.pathname.startsWith("/cdn-cgi/access/login/");
}

export async function verifyPublicRoutes(get, works, attempts, configured = false) {
  const ready = await waitForHealth(get, attempts);
  if (configured && ready !== "1") console.warn("::warning::Preview admin configuration is not ready. Check the authenticated admin page.");
  for (const path of ["/", ...works.map(w => "/work/" + encodeURIComponent(w.slug))]) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert(response.headers.get("x-robots-tag")?.includes("noindex"));
    if (path === "/") {
      const html = await response.text();
      for (const { slug } of works) assert(html.includes(`href="/work/${slug}"`), "Missing work on preview home");
    } else {
      assert.equal(response.headers.get("x-portfolio-content-source"), "database");
      await response.body.cancel();
    }
  }
  assert.equal((await get("/api/analytics")).status, 404);
  for (const path of ["/admin", "/api/admin/works"]) {
    const response = await get(path);
    assert(isProtectedAdminResponse(response, configured), "Unexpected anonymous response on " + path);
    await response.body?.cancel();
  }
}
