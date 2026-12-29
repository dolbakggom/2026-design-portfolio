import assert from "node:assert/strict";
import { randomBytes, pbkdf2Sync } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createTestHarness } from "wrangler";
import { hostname, previewConfig, worker } from "../../scripts/liquid-glass/cloudflare.mjs";
import { createLoginProof, type LoginChallenge } from "../../src/lib/preview-login.ts";

const origin = "https://" + hostname;

test("isolated preview enforces Access, CMS login, origin checks and a separate session", async () => {
  const build = JSON.parse(await readFile("dist/server/wrangler.json", "utf8"));
  const config = previewConfig(build, build.d1_databases[0].database_id, build.kv_namespaces[0].id);
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const issuer = "https://" + config.vars.CLOUDFLARE_ACCESS_TEAM_DOMAIN;
  const audience = randomBytes(32).toString("hex");
  const sign = (aud: string) => new SignJWT({}).setProtectedHeader({ alg: "RS256" })
    .setIssuer(issuer).setAudience(aud).setSubject("test-user").setIssuedAt().setExpirationTime("5m").sign(privateKey);
  const password = randomBytes(24).toString("hex");
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 310000, 32, "sha256");
  const secrets = {
    DEV_ACCESS_AUD: " " + audience + "\n",
    ADMIN_PASSWORD_HASH: ` pbkdf2:310000:${salt.toString("base64url")}:${hash.toString("base64url")}\n`,
    SESSION_SECRET: randomBytes(48).toString("base64url")
  };
  // Only the disposable test copy gets a local JWKS response. No test keys in dist.
  const dir = await mkdtemp(resolve(".wrangler/preview-admin-"));
  const configPath = resolve(dir, "wrangler.json");
  config.assets.directory = resolve("dist/client");
  config.d1_databases[0].migrations_dir = resolve(dir, "migrations");
  const server = createTestHarness();
  try {
    await cp("migrations", resolve(dir, "migrations"), { recursive: true });
    await cp("scripts/liquid-glass/login-challenges.sql", resolve(dir, "migrations/9999_dev_challenges.sql"));
    await cp("dist/server/chunks", resolve(dir, "chunks"), { recursive: true });
    await cp("dist/server/entry.mjs", resolve(dir, "entry.mjs"));
    await cp("dist/server/virtual_astro_middleware.mjs", resolve(dir, "virtual_astro_middleware.mjs"));
    await writeFile(resolve(dir, "test.mjs"), `
      import app from "./entry.mjs";
      globalThis.fetch = async url => {
        if (String(url) !== "${issuer}/cdn-cgi/access/certs") throw new Error("Unexpected outbound request");
        return Response.json({keys:[${JSON.stringify(await exportJWK(publicKey))}]});
      };
      export default app;
    `);
    await writeFile(configPath, JSON.stringify({ ...config, main: "test.mjs" }));
    await server.update({ root: process.cwd(), workers: [{ configPath, secrets: {} }] });
    await server.listen();
    const access = { "cf-access-jwt-assertion": await sign(audience) };
    assert.equal((await server.getWorker(worker).fetch(origin + "/admin", { headers: access })).status, 403);
    const inspect = (headers = {}) => server.getWorker(worker).fetch(origin + "/admin", { headers });
    const foreign = { "cf-access-jwt-assertion": await sign(config.vars.BLOCKED_PRODUCTION_AUD) };
    await server.update({ root: process.cwd(), workers: [{ configPath, secrets: {
      ...secrets, DEV_ACCESS_AUD: " " + config.vars.BLOCKED_PRODUCTION_AUD.toUpperCase() + " "
    } }] });
    assert.equal((await inspect(foreign)).status, 403);
    const incomplete = { DEV_ACCESS_AUD: audience, SESSION_SECRET: secrets.SESSION_SECRET };
    await server.update({ root: process.cwd(), workers: [{ configPath, secrets: incomplete }] });
    const denied = await inspect(foreign);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(await denied.text(), /ADMIN_PASSWORD_HASH/);
    const missing = await inspect(access);
    assert.equal(missing.status, 503);
    assert.equal(missing.headers.get("cache-control"), "no-store");
    assert.match(await missing.text(), /ADMIN_PASSWORD_HASH/);
    await server.update({ root: process.cwd(), workers: [{ configPath, secrets: {
      ...secrets, ADMIN_PASSWORD_HASH: "pbkdf2:310000:incomplete"
    } }] });
    const malformed = await inspect(access);
    assert.equal(malformed.status, 503);
    assert.doesNotMatch(await malformed.text(), /incomplete/);
    await server.update({ root: process.cwd(), workers: [{ configPath, secrets }] });
    const app = server.getWorker(worker);
    await app.applyD1Migrations("DB");
    const get = (path: string, headers = {}) => app.fetch(origin + path, { headers });
    const post = (path: string, data: unknown, headers = {}) => app.fetch(origin + path, {
      method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(data)
    });
    assert.equal((await get("/")).status, 200);
    assert.equal((await get("/api/analytics")).status, 404);
    const health = await get("/api/health");
    assert.equal(health.headers.get("x-portfolio-preview-ready"), "1");
    assert.deepEqual(await health.json(), { status: "ok" });
    for (const route of ["/admin", "/admin/", "/api/admin/works", "/api/admin/login"]) {
      for (const headers of [{}, foreign, { "cf-access-jwt-assertion": "not-a-jwt" }]) {
        assert.equal((await get(route, headers)).status, 403, route);
      }
    }
    const page = await get("/admin", access);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(page.headers.get("x-robots-tag")!, /noindex/);
    assert.equal((await get("/api/admin/works", access)).status, 401);
    const login = "/api/admin/login";
    const username = "dev-admin";
    const start = { action: "challenge" };
    assert.equal((await post(login, start, { ...access, origin: "https://dolbakggom.com" })).status, 403);
    assert.equal((await post(login, start, foreign)).status, 403);
    assert.equal((await post(login, { username, password }, access)).status, 400);
    const challenge = async () => {
      const response = await post(login, start, access);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const result = await response.json() as LoginChallenge;
      assert.deepEqual(Object.keys(result).sort(), ["iterations", "nonce", "salt"]);
      assert.equal(result.iterations, 310000);
      assert.equal(result.salt, salt.toString("base64url"));
      return result;
    };
    const first = await challenge();
    const wrong = await createLoginProof(username, "wrong", first);
    assert.equal((await post(login, wrong, access)).status, 401);
    assert.equal((await post(login, await createLoginProof(username, password, first), access)).status, 401);
    const next = await challenge();
    assert.notEqual(next.nonce, first.nonce);
    const proof = await createLoginProof(username, password, next);
    const other = { "cf-access-jwt-assertion": await new SignJWT({}).setProtectedHeader({ alg: "RS256" })
      .setIssuer(issuer).setAudience(audience).setSubject("other").setIssuedAt().setExpirationTime("5m").sign(privateKey) };
    assert.equal((await post(login, proof, other)).status, 401);
    const responses = await Promise.all([post(login, proof, access), post(login, proof, access)]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 401]);
    const loggedIn = responses.find(r => r.status === 200)!;
    assert.equal(loggedIn.status, 200);
    const session = loggedIn.headers.get("set-cookie")!;
    assert.match(session, /^__Host-portfolio_dev_admin=.*HttpOnly; SameSite=Strict; Path=\/;.*Secure/);
    const cookie = session.split(";")[0];
    assert.equal((await get("/api/admin/works", { cookie })).status, 403);
    const headers = { ...access, cookie };
    assert.equal((await get("/api/admin/works", headers)).status, 200);
    const saved = await post("/api/admin/timeline", { period: "2026", title: "Isolated preview entry" }, headers);
    assert.equal(saved.status, 201);
    assert.match(await (await get("/")).text(), /Isolated preview entry/);
    const logout = await post("/api/admin/logout", {}, headers);
    assert.match(logout.headers.get("set-cookie")!, /^__Host-portfolio_dev_admin=;.*Max-Age=0; Secure/);
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
