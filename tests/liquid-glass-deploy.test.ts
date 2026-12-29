import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { publicContent, populate, objectPath } from "../scripts/liquid-glass/content.mjs";
import { attachDomain, hostname, previewConfig, worker } from "../scripts/liquid-glass/cloudflare.mjs";

function isolatedDatabase() {
  const db = new DatabaseSync(":memory:");
  for (const migration of readdirSync("migrations").sort()) db.exec(readFileSync("migrations/" + migration, "utf8"));
  return db;
}

test("published content copy keeps referenced media and excludes drafts and analytics", async () => {
  const prod = isolatedDatabase();
  const dev = isolatedDatabase();
  prod.exec(`
    UPDATE works SET published=0 WHERE id='work-02';
    INSERT INTO assets(id,r2_key,mime) VALUES ('img','img.webp','image/webp'),('private','draft.webp','image/webp');
    UPDATE works SET thumbnail_asset_id='private' WHERE id='work-02';
    INSERT INTO asset_variants(asset_id,width,height,r2_key,mime) VALUES ('img',120,80,'tiny.webp','image/webp');
    INSERT INTO work_blocks(id,work_id,type,content) VALUES
      ('public','work-01','gallery','{"images":[{"assetId":"img","url":"/media/img.webp"},{"url":"/media/old.jpg"}]}'),
      ('draft','work-02','image','{"assetId":"private","url":"/media/draft.webp"}');
    INSERT INTO analytics_views (id,session_id,path,device,first_seen,last_seen) VALUES ('view','private','/','mobile',1,1);
  `);
  const snapshot = await publicContent((sql: string, args: string[]) => {
    assert.match(sql, /^SELECT /);
    return prod.prepare(sql).all(...args);
  });
  await populate((sql: string, args = []) => dev.prepare(sql).all(...args), snapshot);
  assert.deepEqual([...snapshot.objects.keys()].sort(), ["img.webp", "old.jpg", "tiny.webp"]);
  assert.equal(dev.prepare("SELECT * FROM work_blocks WHERE id='draft'").get(), undefined);
  assert.equal(dev.prepare("SELECT * FROM analytics_views").get(), undefined);
  assert.equal(dev.prepare("SELECT * FROM works WHERE published=0").get(), undefined);
  assert.equal(dev.prepare("SELECT * FROM work_blocks WHERE id='public'").get()?.type, "gallery");
  assert.equal(prod.prepare("SELECT * FROM works WHERE id='work-02'").get()?.published, 0);
  prod.close();
  dev.close();
});

test("preview deployment rejects production bindings, names and object traversal", () => {
  const config = JSON.parse(readFileSync("wrangler.liquid-glass.json", "utf8"));
  const production = readFileSync("wrangler.toml", "utf8");
  const id = config.d1_databases[0].database_id;
  const kv = config.kv_namespaces[0].id;
  const build = { ...config, main: "entry.mjs", no_bundle: true };
  assert.throws(() => previewConfig(build, production.match(/database_id = "(.+)"/)![1], kv));
  assert.throws(() => previewConfig(build, id, production.match(/^id = "(.+)"/m)![1]));
  assert.throws(() => previewConfig({ ...build, name: "2026-design-portfolio" }, id, kv));
  assert.equal(previewConfig(build, id, kv).name, worker);
  assert.throws(() => objectPath("img/../private"));
});

test("custom domain conflicts cannot replace a Worker or DNS record", async () => {
  const plan = { conflicting: [], removed: [], updated: [], added: [{ hostname }] };
  for (const conflict of [{ removed: [{}] }, { conflicting: [{}] }, { updated: [{ modified: true }] }]) {
    const calls: string[] = [];
    await assert.rejects(attachDomain((_: string, method: string) => {
      calls.push(method);
      return { ...plan, ...conflict };
    }));
    assert.deepEqual(calls, ["POST"]);
  }
  let put = false;
  await attachDomain((path: string, method: string, data: Record<string, unknown>) => {
    assert(path.startsWith("/workers/scripts/" + worker + "/"));
    if (method === "POST") return plan;
    assert.equal(data.override_existing_dns_record, false);
    assert.equal(data.override_existing_origin, false);
    put = true;
  });
  assert(put);
});

test("preview checks retry DNS propagation, require a healthy DB and report HTTP errors", async () => {
  const { waitForHealth } = await import("../scripts/liquid-glass/verify.mjs");
  const noWait = async () => {};
  let calls = 0;
  await waitForHealth(async () => {
    if (++calls === 1) throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } });
    if (calls === 2) return Response.json({ status: "degraded" }, { status: 503 });
    return Response.json({ status: "ok" });
  }, 3, noWait);
  assert.equal(calls, 3);
  await assert.rejects(
    waitForHealth(async () => new Response("denied", { status: 403 }), 2, noWait), /HTTP 403/
  );
  await assert.rejects(
    waitForHealth(async () => Response.json({ status: "degraded" }), 1, noWait), /D1 health is degraded/
  );
});

test("deployment verification requires the active commit, isolated bindings and the exact host", async () => {
  const { verifyDeployment, CloudflareChallenge, waitForHealth } = await import("../scripts/liquid-glass/verify.mjs");
  const { bucket } = await import("../scripts/liquid-glass/cloudflare.mjs");
  const expected = { tag: "abcdef123456", dbId: "test-db", kvId: "test-kv" };
  const version = {
    annotations: { "workers/tag": expected.tag },
    resources: { bindings: [
      { name: "DB", type: "d1", id: expected.dbId },
      { name: "SESSION", type: "kv_namespace", namespace_id: expected.kvId },
      { name: "MEDIA_BUCKET", type: "r2_bucket", bucket_name: bucket },
      { name: "ADMIN_USERNAME", type: "plain_text", text: "dev-admin" },
      { name: "ADMIN_LOGIN_RATE_LIMITER", type: "ratelimit" },
      { name: "CLOUDFLARE_ACCESS_ENABLED", type: "plain_text", text: "true" },
      { name: "SESSION_SECRET", type: "secret_text" },
      { name: "LIQUID_GLASS_PREVIEW", type: "plain_text", text: "true" }
    ] }
  };
  const domains = [{ hostname, service: worker }];
  const api = async (path: string) => {
    if (path.endsWith("/deployments")) return { deployments: [{ versions: [{ percentage: 100, version_id: "live" }] }] };
    if (path === "/workers/domains") return domains;
    assert.equal(path, "/workers/scripts/" + worker + "/versions/live");
    return version;
  };
  await verifyDeployment(api, expected);
  await assert.rejects(verifyDeployment(api, { ...expected, tag: "stale" }), /commit/);
  await assert.rejects(verifyDeployment(api, { ...expected, dbId: "wrong" }), /D1 binding/);
  await assert.rejects(verifyDeployment(api, { ...expected, retained: ["DEV_ACCESS_AUD"] }), /Missing preview secret/);
  domains.length = 0;
  await assert.rejects(verifyDeployment(api, expected), /Missing custom domain/);
  await assert.rejects(waitForHealth(async () => { throw new CloudflareChallenge(); }, 2), CloudflareChallenge);
});

test("preview accepts only blocked admin responses or redirects to the expected Access team", async () => {
  const { isProtectedAdminResponse } = await import("../scripts/liquid-glass/verify.mjs");
  const check = (status: number, location = "", configured = true) =>
    isProtectedAdminResponse(new Response(null, { status, headers: { location } }), configured);
  assert(!check(200));
  assert(!check(404));
  assert(check(404, "", false));
  assert(check(403));
  assert(check(302, "https://dolbakggom.cloudflareaccess.com/cdn-cgi/access/login/" + hostname));
  assert(!check(302, "https://example.org/cdn-cgi/access/login/"));
  assert(!check(302, "/admin/"));
});

test("preview session secret is created once and never written to the deploy config", async () => {
  const { existsSync, statSync } = await import("node:fs");
  const { withSessionKey } = await import("../scripts/liquid-glass/secrets.mjs");
  let path = "";
  withSessionKey([], (option: string, file: string) => {
    assert.equal(option, "--secrets-file");
    path = file;
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const secret = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(Object.keys(secret), ["SESSION_SECRET"]);
    assert(Buffer.from(secret.SESSION_SECRET, "base64url").length >= 32);
  });
  assert(path && !existsSync(path));
  withSessionKey([{ name: "SESSION_SECRET", type: "secret_text" }],
    (...args: string[]) => assert.equal(args.length, 0));
  assert.throws(() => withSessionKey([{ name: "ADMIN_PASSWORD_HASH", type: "plain_text" }], () => {}), /Worker Secret/);
});
