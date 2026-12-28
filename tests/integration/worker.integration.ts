import { existsSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";
import { createTestHarness, type TestHarness, type WorkerHandle } from "wrangler";
import { issueAnalyticsView } from '../../src/lib/analytics-security.ts';

const chromePath = process.env.CHROME_PATH || [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome"
].find((path) => existsSync(path));

const APP_ORIGIN = "http://portfolio.test";
const ADMIN_USERNAME = "integration-admin";
const ADMIN_PASSWORD = "integration-pass";
const SESSION_SECRET = "integration-session-secret-with-at-least-32-bytes";
const APP_WORKER = "2026-design-portfolio";
const SETUP_WORKER = "portfolio-test-d1-setup";
const THUMBNAIL_TEST_WORK_TITLE = "Admin Thumbnail Integration";

let server: TestHarness;
let app: WorkerHandle;
let setup: WorkerHandle;
let adminCookie = "";
let harnessOrigin = "";

const splitSqlStatements = (source: string) => {
  const statements: string[] = [];
  let statement = "";
  let quote: "'" | '"' | null = null;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (quote && character === quote && next === quote) {
      statement += character + next;
      index += 1;
      continue;
    }

    if (character === "'" || character === '"') {
      quote = quote === character ? null : quote ?? character;
      statement += character;
      continue;
    }

    if (character === ";" && quote === null) {
      if (statement.trim()) statements.push(statement.trim());
      statement = "";
      continue;
    }

    statement += character;
  }

  if (statement.trim()) statements.push(statement.trim());
  return statements;
};

const applyMigrations = async () => {
  const migrationNames = (await readdir("migrations")).filter((name) => name.endsWith(".sql")).sort();

  for (const name of migrationNames) {
    const source = await readFile(`migrations/${name}`, "utf8");
    for (const statement of splitSqlStatements(source)) {
      const response = await setup.fetch("http://setup.test/", { method: "POST", body: statement });
      assert.equal(response.status, 200, `${name}: ${await response.text()}`);
    }
  }
};

const adminHeaders = (contentType?: string) => ({
  origin: APP_ORIGIN,
  cookie: adminCookie,
  ...(contentType ? { "content-type": contentType } : {})
});

before(async () => {
  server = createTestHarness({
    root: process.cwd(),
    workers: [
      {
        configPath: "dist/server/wrangler.json",
        vars: { ADMIN_USERNAME, CLOUDFLARE_ACCESS_ENABLED: "false" },
        secrets: {
          ADMIN_PASSWORD_HASH: `sha256:${createHash("sha256").update(ADMIN_PASSWORD).digest("hex")}`,
          SESSION_SECRET
        }
      },
      { configPath: "tests/fixtures/wrangler.d1-setup.toml" }
    ]
  });

  const { url } = await server.listen();
  harnessOrigin = url.origin;
  app = server.getWorker(APP_WORKER);
  setup = server.getWorker(SETUP_WORKER);
  await applyMigrations();
});

after(async () => {
  await server?.close();
});

test("health endpoint verifies the required D1 content schema without caching", async () => {
  const response = await app.fetch(`${APP_ORIGIN}/api/health`);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("admin login rejects invalid credentials and issues a signed session cookie for valid credentials", async () => {
  const invalidResponse = await app.fetch(`${APP_ORIGIN}/api/admin/login`, {
    method: "POST",
    headers: { origin: APP_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ username: ADMIN_USERNAME, password: "wrong-password" })
  });
  assert.equal(invalidResponse.status, 401);

  const response = await app.fetch(`${APP_ORIGIN}/api/admin/login`, {
    method: "POST",
    headers: { origin: APP_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ username: ADMIN_USERNAME, password: ADMIN_PASSWORD })
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  const setCookie = response.headers.get("set-cookie");
  assert.match(setCookie ?? "", /^portfolio_admin=/);
  assert.match(setCookie ?? "", /HttpOnly/);
  assert.match(setCookie ?? "", /SameSite=Strict/);
  adminCookie = setCookie?.split(";", 1)[0] ?? "";
});

test('all administrator data operations reject anonymous and malformed sessions before side effects', async () => {
  const operations = [
    ['GET', '/api/admin/profile'], ['PUT', '/api/admin/profile'],
    ['GET', '/api/admin/timeline'], ['POST', '/api/admin/timeline'],
    ['PUT', '/api/admin/timeline/test-id'], ['DELETE', '/api/admin/timeline/test-id'],
    ['GET', '/api/admin/works'], ['POST', '/api/admin/works'],
    ['PUT', '/api/admin/works/test-id'], ['DELETE', '/api/admin/works/test-id'],
    ['POST', '/api/admin/assets'], ['PATCH', '/api/admin/reorder'],
    ['POST', '/api/admin/website-metadata'], ['GET', '/api/admin/analytics'],
    ['POST', '/api/admin/logout']
  ];
  for (const [method, path] of operations) {
    for (const cookie of ['', 'portfolio_admin=%E0%A4%A', 'portfolio_admin=forged', `${adminCookie}.extra`, `portfolio_admin=${'a'.repeat(2200)}`]) {
      const response = await app.fetch(`${APP_ORIGIN}${path}`, {
        method, headers: { origin: APP_ORIGIN, cookie, 'content-type': 'application/json' },
        ...(method === 'GET' ? {} : { body: '{}' })
      });
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('set-cookie'), null);
    }
  }
  for (const origin of ['', 'https://other.test']) {
    const response = await app.fetch(`${APP_ORIGIN}/api/admin/logout`, {
      method: 'POST', headers: { cookie: adminCookie, ...(origin ? { origin } : {}) }
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('set-cookie'), null);
  }
  const logout = await app.fetch(`${APP_ORIGIN}/api/admin/logout`, { method: 'POST', headers: adminHeaders() });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie')!, /portfolio_admin=;/);
  assert.match(logout.headers.get('set-cookie')!, /Max-Age=0/);
  const afterLogout = await app.fetch(`${APP_ORIGIN}/api/admin/profile`, { headers: { cookie: logout.headers.get('set-cookie')!.split(';')[0] } });
  assert.equal(afterLogout.status, 401);
  const ignoredAnalytics = await app.fetch(`${APP_ORIGIN}/api/analytics`, {
    method: 'POST', headers: { origin: APP_ORIGIN, cookie: 'portfolio_admin=%E0%A4%A', dnt: '1' }, body: '{}'
  });
  assert.equal(ignoredAnalytics.status, 204);
  const invalidAnalytics = await app.fetch(`${APP_ORIGIN}/api/analytics`, {
    method: 'POST', headers: { origin: APP_ORIGIN, cookie: 'portfolio_admin=%E0%A4%A', 'content-type': 'application/json' }, body: '{}'
  });
  assert.equal(invalidAnalytics.status, 400, 'malformed admin cookie must not crash public telemetry');
});

test('unused image optimizer returns identical not-found responses without file-existence hints', async () => {
  let baseline = '';
  for (const path of ['/_image', '/_image/', '/%5fimage']) {
    for (const href of ['/favicon.svg', '/not-a-real-file.svg', '/.env', 'https://external.test/image.png']) {
      const response = await app.fetch(`${APP_ORIGIN}${path}?href=${encodeURIComponent(href)}&w=100`);
      assert.equal(response.status, 404, `${path}: ${href}`);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.text();
      if (!baseline) baseline = body;
      assert.equal(body, baseline);
    }
  }
  assert.equal((await app.fetch(`${APP_ORIGIN}/favicon.svg`)).status, 200);
});

test("saved work blocks are read from D1 and rendered on the public detail page", async () => {
  const initialPayload = {
    slug: "integration-work",
    title: "Integration Work Draft",
    category: "UI/UX",
    summary: "Integration save flow",
    client: "Test Client",
    year: "2026",
    role: "Figma, Illustrator",
    featured: false,
    published: true,
    blocks: [
      { id: "integration-heading", type: "heading", content: { text: "Draft Heading", level: 2 }, sortOrder: 1 },
      {
        id: "integration-paragraph",
        type: "paragraph",
        content: { html: "<p>Draft block content</p>", textAlign: "left", lineHeight: "1.7" },
        sortOrder: 2
      }
    ]
  };

  const createResponse = await app.fetch(`${APP_ORIGIN}/api/admin/works`, {
    method: "POST",
    headers: adminHeaders("application/json"),
    body: JSON.stringify(initialPayload)
  });
  assert.equal(createResponse.status, 201, await createResponse.clone().text());

  const createdBody = (await createResponse.json()) as { works: Array<{ id: string; slug: string }> };
  const created = createdBody.works.find((work) => work.slug === initialPayload.slug);
  assert.ok(created);

  const firstPublicResponse = await app.fetch(`${APP_ORIGIN}/work/${initialPayload.slug}`);
  assert.equal(firstPublicResponse.status, 200);
  assert.equal(firstPublicResponse.headers.get("x-portfolio-content-source"), "database");
  assert.match(await firstPublicResponse.text(), /Integration Work Draft/);

  const updatedPayload = {
    ...initialPayload,
    title: "Integration Work Published",
    blocks: [
      { id: "integration-heading", type: "heading", content: { text: "Published Heading", level: 2 }, sortOrder: 1 },
      {
        id: "integration-paragraph",
        type: "paragraph",
        content: { html: "<p>Saved D1 block is publicly rendered with <code>--tile-image</code>.</p>", textAlign: "left", lineHeight: "1.7" },
        sortOrder: 2
      },
      {
        id: "integration-code",
        type: "code",
        content: {
          code: "import { createCubicBezierEasing, remapProgressWithDwell } from '../src/lib/scroll-dwell';",
          language: "typescript",
          blockWidth: "100%",
          caption: "Scroll dwell implementation"
        },
        sortOrder: 3
      },
      { id: "integration-divider", type: "divider", content: {}, sortOrder: 4 }
    ]
  };

  const updateResponse = await app.fetch(`${APP_ORIGIN}/api/admin/works/${created.id}`, {
    method: "PUT",
    headers: adminHeaders("application/json"),
    body: JSON.stringify(updatedPayload)
  });
  assert.equal(updateResponse.status, 200, await updateResponse.clone().text());

  const publicResponse = await app.fetch(`${APP_ORIGIN}/work/${initialPayload.slug}`);
  const html = await publicResponse.text();
  assert.equal(publicResponse.status, 200);
  assert.match(html, /Integration Work Published/);
  assert.match(html, /Published Heading/);
  assert.match(html, /Saved D1 block is publicly rendered with/);
  assert.match(html, /<code>--tile-image<\/code>/);
  assert.match(html, /class="work-block-code"/);
  assert.match(html, /createCubicBezierEasing/);
  assert.match(html, /class="work-code-caption">Scroll dwell implementation/);
  assert.match(html, /data-code-copy/);
  assert.match(html, /class="work-block-divider"/);
  assert.match(html, /<dt>Tools<\/dt>/);
  assert.match(html, /Figma, Illustrator/);
  assert.doesNotMatch(html, /Draft block content/);
});

test("analytics excludes admins and private data, deduplicates visits, and restricts reports", async () => {
  const metadata = { path: '/work/integration-work', referrer: 'google.com', device: 'desktop' as const };
  const bootstrap = await app.fetch(`${APP_ORIGIN}/api/analytics/session`, {
    method: 'POST', headers: { origin: APP_ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify(metadata)
  });
  assert.equal(bootstrap.status, 200);
  assert.match(bootstrap.headers.get('set-cookie')!, /HttpOnly/);
  const freshTicket = await bootstrap.json() as { id: string; sessionId: string; viewToken: string };
  const immediate = await app.fetch(`${APP_ORIGIN}/api/analytics`, {
    method: 'POST', headers: { origin: APP_ORIGIN, 'content-type': 'application/json', cookie: bootstrap.headers.get('set-cookie')!.split(';')[0] },
    body: JSON.stringify({ ...freshTicket, ...metadata, activeSeconds: 86400 })
  });
  assert.equal(immediate.status, 204);
  const invalidBootstrap = await app.fetch(`${APP_ORIGIN}/api/analytics/session`, {
    method: 'POST', headers: { origin: APP_ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ ...metadata, sessionId: crypto.randomUUID() })
  });
  assert.equal(invalidBootstrap.status, 400);
  const issued = await issueAnalyticsView(new Request(`${APP_ORIGIN}/api/analytics`), metadata, SESSION_SECRET, false, Date.now() - 10000);
  const cookie = issued.cookie.split(';')[0];
  const payload = { id: issued.view.id, sessionId: issued.view.sessionId, viewToken: issued.viewToken, ...metadata, activeSeconds: 5 };
  const send = (body: object, headers: Record<string, string> = {}) => app.fetch(`${APP_ORIGIN}/api/analytics`, {
    method: 'POST', headers: { origin: APP_ORIGIN, cookie, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body)
  });
  assert.equal((await app.fetch(`${APP_ORIGIN}/api/admin/analytics`)).status, 401);
  assert.equal((await send(payload, { origin: 'https://other.test' })).status, 403);
  assert.equal((await send({ ...payload, referrer: 'google.com/?q=secret' })).status, 400);
  assert.equal((await send({ ...payload, path: '/work/not-a-public-project' })).status, 403);
  assert.equal((await send({ ...payload, id: crypto.randomUUID() })).status, 403);
  assert.equal((await send({ ...payload, sessionId: crypto.randomUUID() })).status, 403);
  assert.equal((await send({ ...payload, referrer: 'other.test' })).status, 403);
  assert.equal((await send({ ...payload, device: 'mobile' })).status, 403);
  assert.equal((await send(payload, { cookie: '' })).status, 403);
  assert.equal((await send({ ...payload, viewToken: 'forged' })).status, 403);
  assert.equal((await send(payload, { cookie: adminCookie })).status, 204);
  assert.equal((await send(payload, { dnt: '1' })).status, 204);
  assert.equal((await send(payload, { 'user-agent': 'PreviewBot' })).status, 204);
  const report = async () => {
    const response = await app.fetch(`${APP_ORIGIN}/api/admin/analytics?days=7`, { headers: adminHeaders() });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return await response.json() as { summary: { sessions: number; views: number; seconds: number }; daily: unknown[]; recent: { paths: string; lastSeen: number }[] };
  };
  assert.equal((await report()).summary.views, 0);
  assert.equal((await send(payload)).status, 204);
  const lastSeen = (await report()).recent[0].lastSeen;
  assert.equal((await send(payload)).status, 204);
  assert.equal((await report()).recent[0].lastSeen, lastSeen);
  assert.deepEqual((await report()).summary, { sessions: 1, views: 1, seconds: 5 });
  await send({ ...payload, activeSeconds: 6 });
  await send({ ...payload, activeSeconds: 5 });
  assert.equal((await report()).summary.seconds, 6);
  const about = await issueAnalyticsView(new Request(`${APP_ORIGIN}/api/analytics`, { headers: { cookie } }), { ...metadata, path: '/about' }, SESSION_SECRET, false, Date.now() - 10000);
  await send({ ...payload, id: about.view.id, viewToken: about.viewToken, path: '/about' });
  const twoPages = await report();
  assert.equal(twoPages.summary.sessions, 1);
  assert.equal(twoPages.summary.views, 2);
  assert.equal(twoPages.daily.length, 7);
  assert.match(twoPages.recent[0].paths, /\/about/);
  await setup.fetch('http://setup.test/', { method: 'POST', body: `UPDATE analytics_views SET last_seen = 0` });
  assert.equal((await report()).summary.views, 0);
});

test('browser analytics waits for engagement, keeps a session across pages, and honors opt-out', async () => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true });
  try {
    const page = await browser.newPage();
    const events: Array<{ sessionId: string; id: string; path: string; activeSeconds: number; referrer: string }> = [];
    // Route the production hostname entirely to the isolated local test worker.
    await page.route('https://dolbakggom.com/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/analytics') {
        events.push(route.request().postDataJSON());
        await route.fulfill({ status: 204 });
      } else if (url.pathname === '/api/analytics/session') {
        const response = await app.fetch(url.href, { method: 'POST', headers: {
          origin: url.origin, 'content-type': 'application/json', cookie: route.request().headers()['cookie'] ?? ''
        }, body: route.request().postData() });
        await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
      } else {
        const response = await route.fetch({ url: `${harnessOrigin}${url.pathname}${url.search}` });
        await route.fulfill({ response });
      }
    });
    const firstRequest = page.waitForResponse(response => response.url().endsWith('/api/analytics'));
    await page.goto('https://dolbakggom.com/work/integration-work', { waitUntil: 'domcontentloaded' });
    await firstRequest;
    assert.ok(events[0].activeSeconds >= 5);
    assert.equal(events[0].path, '/work/integration-work');
    // Direct aliases retain their own paths after section alignment.
    const nextRequest = page.waitForResponse(response => response.url().endsWith('/api/analytics') && response.request().postDataJSON().path === '/about');
    await page.goto('https://dolbakggom.com/about', { waitUntil: 'domcontentloaded' });
    await nextRequest;
    const home = events.find(event => event.path === '/about');
    assert.ok(home);
    assert.equal(home.path, new URL(page.url()).pathname);
    assert.equal(home.sessionId, events[0].sessionId);
    assert.notEqual(home.id, events[0].id);
    await page.context().clearCookies();
    const renewed = page.waitForResponse(response => response.url().endsWith('/api/analytics') && response.request().postDataJSON().sessionId !== home.sessionId);
    await page.goto('https://dolbakggom.com/work/integration-work', { waitUntil: 'domcontentloaded' });
    await renewed;
    assert.notEqual(events.at(-1)?.sessionId, home.sessionId);
    await page.evaluate(() => localStorage.setItem('portfolio-analytics-off', '1'));
    const count = events.length;
    await page.goto('https://dolbakggom.com/work/integration-work', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(6500);
    assert.equal(events.length, count);
  } finally { await browser.close(); }
});

test("mobile public code blocks contain long lines without widening the document", async () => {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();
    await page.goto(`${harnessOrigin}/work/integration-work`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".work-block-code code");

    const state = await page.evaluate(() => {
      const figure = document.querySelector<HTMLElement>(".work-block-code");
      const shell = document.querySelector<HTMLElement>(".work-code-shell");
      const pre = document.querySelector<HTMLElement>(".work-block-code pre");
      const code = document.querySelector<HTMLElement>(".work-block-code code");
      return {
        documentOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        documentWidth: document.documentElement.clientWidth,
        figureWidth: figure?.getBoundingClientRect().width ?? 0,
        shellWidth: shell?.getBoundingClientRect().width ?? 0,
        preWidth: pre?.getBoundingClientRect().width ?? 0,
        preScrollWidth: pre?.scrollWidth ?? 0,
        fontSize: code ? getComputedStyle(code).fontSize : "",
        textSizeAdjust: code ? getComputedStyle(code).webkitTextSizeAdjust : ""
      };
    });

    assert.ok(state.documentOverflow <= 1, `document overflow: ${state.documentOverflow}`);
    assert.ok(state.figureWidth <= state.documentWidth, `figure width: ${state.figureWidth}, document width: ${state.documentWidth}`);
    assert.ok(Math.abs(state.shellWidth - state.figureWidth) <= 1);
    assert.ok(
      Math.abs(state.preWidth - state.shellWidth) <= 2.1,
      `public pre width: ${state.preWidth}, shell width: ${state.shellWidth}`
    );
    assert.ok(state.preScrollWidth > state.preWidth, "long code should scroll inside the code block");
    assert.equal(state.fontSize, "13px");
    assert.equal(state.textSizeAdjust, "100%");
  } finally {
    await browser.close();
  }
});

test("image upload stores bytes in R2, metadata in D1, and serves immutable media", async () => {
  const pngBytes = new Uint8Array(await readFile("public/og-image.png"));
  const form = new FormData();
  form.append("file", new Blob([pngBytes], { type: "image/png" }), "integration.png");
  form.append("alt", "Integration upload");
  form.append("width", "1200");
  form.append("height", "630");

  const serializedRequest = new Request(`${APP_ORIGIN}/api/admin/assets`, {
    method: "POST",
    body: form
  });
  const contentType = serializedRequest.headers.get("content-type");
  assert.ok(contentType);

  const uploadResponse = await app.fetch(`${APP_ORIGIN}/api/admin/assets`, {
    method: "POST",
    headers: adminHeaders(contentType),
    body: await serializedRequest.arrayBuffer()
  });
  if (!uploadResponse.ok) server.debug();
  assert.equal(uploadResponse.status, 201, await uploadResponse.clone().text());

  const body = (await uploadResponse.json()) as {
    asset: { id: string; url: string; alt: string; mime: string; width: number; height: number; size: number };
  };
  assert.equal(body.asset.alt, "Integration upload");
  assert.equal(body.asset.mime, "image/png");
  assert.equal(body.asset.size, pngBytes.byteLength);

  const mediaResponse = await app.fetch(`${APP_ORIGIN}${body.asset.url}`);
  assert.equal(mediaResponse.status, 200);
  assert.equal(mediaResponse.headers.get("content-type"), "image/png");
  assert.equal(mediaResponse.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.deepEqual(new Uint8Array(await mediaResponse.arrayBuffer()), pngBytes);

  const workResponse = await app.fetch(`${APP_ORIGIN}/api/admin/works`, {
    method: "POST",
    headers: adminHeaders("application/json"),
    body: JSON.stringify({
      slug: "admin-thumbnail-integration",
      title: THUMBNAIL_TEST_WORK_TITLE,
      category: "UI/UX",
      summary: "Admin thumbnail rendering test",
      client: "Integration",
      year: "2026",
      role: "Figma",
      thumbnailAssetId: body.asset.id,
      featured: false,
      published: true,
      blocks: []
    })
  });
  assert.equal(workResponse.status, 201, await workResponse.clone().text());
});

test("mobile about and career routes initialize visibly and keep wheel scrolling usable", async () => {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
      isMobile: true,
      hasTouch: true,
      reducedMotion: "no-preference"
    });
    const page = await context.newPage();

    await page.goto(`${harnessOrigin}/about`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.scrollY > 100 && Boolean(document.querySelector("[data-identity]")));

    const aboutState = await page.evaluate(() => {
      const identity = document.querySelector<HTMLElement>("[data-identity]");
      const intro = document.querySelector<HTMLElement>('[data-type-copy="about"]');
      return {
        scrollY: window.scrollY,
        workTop: document.querySelector<HTMLElement>("#work")?.offsetTop ?? 0,
        identityTop: identity?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
        identityBottom: identity?.getBoundingClientRect().bottom ?? Number.NEGATIVE_INFINITY,
        introVisible: Boolean(intro && getComputedStyle(intro).display !== "none"),
        career: identity?.classList.contains("is-career") ?? false,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    });

    assert.equal(aboutState.introVisible, true);
    assert.equal(aboutState.career, false);
    assert.ok(aboutState.identityTop < 844 && aboutState.identityBottom > 0);
    assert.ok(aboutState.horizontalOverflow <= 1);

    const beforeWheel = aboutState.scrollY;
    await page.mouse.wheel(0, 900);
    await page.waitForFunction((start) => window.scrollY > Number(start) + 40, beforeWheel);
    const afterWheel = await page.evaluate(() => window.scrollY);
    assert.ok(afterWheel < aboutState.workTop, "one mobile wheel input must not skip the entire identity stage");

    await page.goto(`${harnessOrigin}/career`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => {
      const identity = document.querySelector<HTMLElement>("[data-identity]");
      return window.scrollY > 100 && identity?.classList.contains("is-career");
    });

    const careerState = await page.evaluate(() => {
      const identity = document.querySelector<HTMLElement>("[data-identity]");
      const careerList = document.querySelector<HTMLElement>("[data-career-list]");
      const timelineTrack = document.querySelector<HTMLElement>("[data-timeline-track]");
      const rect = careerList?.getBoundingClientRect();
      const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-timeline-card]"));
      return {
        career: identity?.classList.contains("is-career") ?? false,
        listVisible: Boolean(rect && rect.bottom > 0 && rect.top < window.innerHeight),
        activeTimelineItems: cards.filter((card) => card.classList.contains("is-active")).length,
        fullyFocusedTimelineItems: cards.filter((card) => Number.parseFloat(getComputedStyle(card).opacity) >= 0.99).length,
        timelineGap: timelineTrack ? Number.parseFloat(getComputedStyle(timelineTrack).rowGap) : 0,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    });

    assert.equal(careerState.career, true);
    assert.equal(careerState.listVisible, true);
    assert.equal(careerState.activeTimelineItems, 1);
    assert.equal(careerState.fullyFocusedTimelineItems, 1);
    assert.ok(careerState.timelineGap >= 64, `mobile career gap should stay expanded (${careerState.timelineGap}px)`);
    assert.ok(careerState.horizontalOverflow <= 1);

    await page.evaluate(() => {
      const cards = document.querySelectorAll<HTMLElement>("[data-timeline-card]");
      cards.item(cards.length - 1).click();
    });
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll<HTMLElement>("[data-timeline-card]");
      return cards.length > 0 && cards.item(cards.length - 1).classList.contains("is-active");
    });
    await page.waitForFunction(() => {
      const last = document.querySelector<HTMLElement>("[data-timeline-card]:last-child");
      return last?.classList.contains("is-active") &&
        !document.documentElement.classList.contains("is-travelling") &&
        Number.parseFloat(getComputedStyle(last).opacity) >= 0.99;
    }, undefined, { timeout: 6000 });
    const fullyFocusedEndItems = await page.evaluate(() => (
      Array.from(document.querySelectorAll<HTMLElement>("[data-timeline-card]"))
        .filter((card) => Number.parseFloat(getComputedStyle(card).opacity) >= 0.99)
        .length
    ));
    assert.equal(fullyFocusedEndItems, 1);
    await context.close();
  } finally {
    await browser.close();
  }
});

test("home loading, career endpoints, and gallery height stay visually aligned", async () => {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(harnessOrigin, { waitUntil: "domcontentloaded" });
    assert.equal(await page.locator("[data-home-loader]").count(), 1);
    await page.waitForFunction(() => {
      const loader = document.querySelector<HTMLElement>("[data-home-loader]");
      const logo = document.querySelector<HTMLElement>(".intro-logo");
      return Boolean(loader?.hidden && logo && Number.parseFloat(getComputedStyle(logo).opacity) > 0.5);
    }, { timeout: 8000 });

    await page.goto(`${harnessOrigin}/career`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelectorAll("[data-timeline-card].is-active").length === 1);
    const getTimelineCenterDelta = () => page.evaluate(() => {
      const list = document.querySelector<HTMLElement>("[data-career-list]");
      const active = document.querySelector<HTMLElement>("[data-timeline-card].is-active");
      if (!list || !active) return Number.POSITIVE_INFINITY;
      const listRect = list.getBoundingClientRect();
      const cardRect = active.getBoundingClientRect();
      return Math.abs((listRect.top + listRect.bottom) / 2 - (cardRect.top + cardRect.bottom) / 2);
    });
    assert.ok(await getTimelineCenterDelta() <= 2, "the first career item should start centered");

    await page.evaluate(() => {
      const cards = document.querySelectorAll<HTMLElement>("[data-timeline-card]");
      cards.item(cards.length - 1).click();
    });
    await page.waitForFunction(() => {
      const cards = document.querySelectorAll<HTMLElement>("[data-timeline-card]");
      return cards.length > 0 && cards.item(cards.length - 1).classList.contains("is-active");
    });
    await page.waitForFunction(() => {
      const last = document.querySelector<HTMLElement>("[data-timeline-card]:last-child");
      return last?.classList.contains("is-active") &&
        !document.documentElement.classList.contains("is-travelling") &&
        Number.parseFloat(getComputedStyle(last).opacity) >= 0.99;
    }, undefined, { timeout: 6000 });
    const lastTimelineCenterDelta = await getTimelineCenterDelta();
    assert.ok(lastTimelineCenterDelta <= 2, `the last career item should finish centered (delta: ${lastTimelineCenterDelta}px)`);

    await page.goto(`${harnessOrigin}/work`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => {
      const section = document.querySelector<HTMLElement>(".gallery-section");
      return Boolean(section && Math.abs(section.getBoundingClientRect().top) <= 1);
    }, undefined, { timeout: 8000 }).catch(async error => {
      console.error('gallery position diagnostics', await page.evaluate(() => ({
        scroll: window.scrollY,
        maximum: document.documentElement.scrollHeight - window.innerHeight,
        offset: document.querySelector<HTMLElement>('.gallery-section')?.offsetTop,
        top: document.querySelector('.gallery-section')?.getBoundingClientRect().top,
        height: document.querySelector<HTMLElement>('.gallery-section')?.offsetHeight,
        route: location.pathname
      })));
      throw error;
    });
    assert.equal(new URL(page.url()).pathname, '/work', 'gallery entry must retain its canonical route after pin refresh');
    const galleryHeights = await page.evaluate(() => {
      const section = document.querySelector<HTMLElement>(".gallery-section");
      const canvas = document.querySelector<HTMLElement>(".gallery-canvas");
      return {
        section: section?.offsetHeight ?? 0,
        canvas: canvas?.offsetHeight ?? 0,
        panel: Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--home-panel-height")) || window.innerHeight,
        top: section?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY
      };
    });
    assert.ok(galleryHeights.canvas > 0);
    assert.ok(
      Math.abs(galleryHeights.section - Math.max(galleryHeights.canvas, galleryHeights.panel)) <= 1,
      "gallery section should match its content while keeping one full panel of opaque coverage"
    );
    assert.ok(
      Math.abs(galleryHeights.top) <= 1,
      `the gallery should fully cover the featured stage at its route target (${JSON.stringify(galleryHeights)})`
    );

    await page.evaluate(() => {
      const section = document.querySelector<HTMLElement>(".gallery-section");
      if (!section) return;
      document.documentElement.style.scrollBehavior = "auto";
      window.scrollTo({ top: section.offsetTop - window.innerHeight / 2, behavior: "auto" });
    });
    await page.waitForFunction(() => {
      const section = document.querySelector<HTMLElement>(".gallery-section");
      return Boolean(section && Math.abs(section.getBoundingClientRect().top - window.innerHeight / 2) <= 2);
    });
    const galleryEntryState = await page.evaluate(() => {
      const section = document.querySelector<HTMLElement>(".gallery-section");
      if (!section) return null;
      const stage = document.querySelector<HTMLElement>(".featured-stage");
      return {
        galleryTop: section.getBoundingClientRect().top,
        stageTop: stage?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
        viewportHalf: window.innerHeight / 2
      };
    });
    assert.ok(galleryEntryState);
    assert.ok(
      Math.abs(galleryEntryState.galleryTop - galleryEntryState.viewportHalf) <= 2,
      `the gallery should rise over featured through a full-panel transition (${JSON.stringify(galleryEntryState)})`
    );
    assert.ok(
      Math.abs(galleryEntryState.stageTop) <= 2,
      `the featured stage should remain sticky while the gallery rises over it (${JSON.stringify(galleryEntryState)})`
    );
  } finally {
    await browser.close();
  }
});

test("work gallery filters update tiles and support roving keyboard navigation", async () => {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${harnessOrigin}/work`, { waitUntil: "networkidle" });

    const uiUxTab = page.locator('[data-filter="UI/UX"]');
    await uiUxTab.click();
    await page.waitForFunction(() => document.querySelector('[data-filter="UI/UX"]')?.getAttribute("aria-selected") === "true");

    const uiUxState = await page.evaluate(() => {
      const visibleTiles = Array.from(document.querySelectorAll<HTMLElement>("#work-gallery-grid [data-category]")).filter((tile) => !tile.hidden);
      const tab = document.querySelector<HTMLElement>('[data-filter="UI/UX"]');
      return {
        labelledBy: document.querySelector("#work-gallery-grid")?.getAttribute("aria-labelledby"),
        selectedId: tab?.id,
        status: document.querySelector("[data-gallery-status]")?.textContent,
        visibleCount: visibleTiles.length,
        categories: visibleTiles.map((tile) => tile.dataset.category ?? "")
      };
    });

    assert.equal(uiUxState.labelledBy, uiUxState.selectedId);
    assert.match(uiUxState.status ?? "", /^UI\/UX 작업물 \d+개$/);
    assert.ok(uiUxState.visibleCount > 0);
    assert.ok(uiUxState.categories.every((category) => category.split(",").map((value) => value.trim()).includes("UI/UX")));

    await page.evaluate(() => {
      document.querySelectorAll<HTMLElement>("#work-gallery-grid [data-category]").forEach((tile) => {
        tile.dataset.category = "UI/UX";
      });
    });
    await uiUxTab.focus();
    await uiUxTab.press("ArrowRight");
    await page.waitForFunction(() => document.querySelector('[data-filter="BI/BX"]')?.getAttribute("aria-selected") === "true");
    assert.equal(await page.locator('[data-filter="BI/BX"]').getAttribute("tabindex"), "0");
    await page.waitForFunction(() => document.querySelector<HTMLElement>("[data-gallery-filter-empty]")?.hidden === false);
    assert.equal(await page.locator("[data-gallery-filter-empty] p").textContent(), "이런... 아직 작업물이 없네요.");
    assert.equal(await page.locator("#work-gallery-grid [data-category]:visible").count(), 0);
    assert.equal(
      await page.locator("[data-gallery-status]").textContent(),
      "BI/BX 작업물 0개. 아직 등록된 작업물이 없습니다."
    );

    await page.locator('[data-filter="ALL"]').click();
    await page.waitForFunction(() => document.querySelector<HTMLElement>("[data-gallery-filter-empty]")?.hidden === true);
    await page.locator('#work-gallery-grid [data-category]').first().waitFor({ state: 'visible' });
    assert.ok(await page.locator("#work-gallery-grid [data-category]:visible").count() > 0);
  } finally {
    await browser.close();
  }
});

test("featured work dots activate the matching full-screen panel", async () => {
  for (const suffix of ["a", "b"]) {
    const response = await app.fetch(`${APP_ORIGIN}/api/admin/works`, {
      method: "POST",
      headers: adminHeaders("application/json"),
      body: JSON.stringify({
        slug: `integration-featured-${suffix}`,
        title: `Integration Featured ${suffix.toUpperCase()}`,
        category: "BI/BX",
        summary: "Featured controller integration test",
        client: "Test Client",
        year: "2026",
        role: "Design",
        featured: true,
        published: true,
        blocks: []
      })
    });
    assert.equal(response.status, 201, await response.clone().text());
  }

  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${harnessOrigin}/work?featured-test=1`, { waitUntil: "domcontentloaded" });
    const dots = page.locator("[data-featured-dot]");
    await page.waitForFunction(() => {
      const gallery = document.querySelector(".gallery-section");
      return gallery && Math.abs(gallery.getBoundingClientRect().top) < 2 &&
        document.querySelectorAll("[data-featured-dot]").length >= 2;
    });
    await dots.nth(1).evaluate((dot) => dot.click());
    await page.waitForFunction(() => document.querySelectorAll("[data-featured-panel]")[1]?.classList.contains("is-active"));

    const featuredState = await page.evaluate(() => {
      const panels = Array.from(document.querySelectorAll<HTMLElement>("[data-featured-panel]"));
      const dots = Array.from(document.querySelectorAll<HTMLElement>("[data-featured-dot]"));
      return {
        activePanels: panels.filter((panel) => panel.classList.contains("is-active")).length,
        firstHidden: panels[0]?.getAttribute("aria-hidden"),
        secondHidden: panels[1]?.getAttribute("aria-hidden"),
        firstPressed: dots[0]?.getAttribute("aria-pressed"),
        secondPressed: dots[1]?.getAttribute("aria-pressed")
      };
    });

    assert.equal(featuredState.activePanels, 1);
    assert.equal(featuredState.firstHidden, "true");
    assert.equal(featuredState.secondHidden, "false");
    assert.equal(featuredState.firstPressed, "false");
    assert.equal(featuredState.secondPressed, "true");

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => {
      const start = document.querySelector("#featured-work")!.getBoundingClientRect().top;
      return Math.abs(start + document.querySelector(".intro-section")!.clientHeight) < 2 &&
        document.querySelectorAll("[data-featured-panel]")[1]?.classList.contains("is-active");
    }, undefined, { timeout: 6000 });
  } finally {
    await browser.close();
  }
});

test("admin CSS imports render the shell and work editor layout", async () => {
  const browser = await chromium.launch({
    executablePath: chromePath,
    headless: true
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.goto(`${harnessOrigin}/admin`, { waitUntil: "domcontentloaded" });
    await page.getByLabel("Username").fill(ADMIN_USERNAME);
    await page.getByLabel("Password").fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Login" }).click();
    await page.waitForSelector(".admin-sidebar");

    const shellState = await page.evaluate(() => {
      const shell = document.querySelector<HTMLElement>(".admin-shell");
      const sidebar = document.querySelector<HTMLElement>(".admin-sidebar");
      return {
        shellDisplay: shell ? getComputedStyle(shell).display : "",
        shellColumns: shell ? getComputedStyle(shell).gridTemplateColumns : "",
        sidebarPosition: sidebar ? getComputedStyle(sidebar).position : "",
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    });

    assert.equal(shellState.shellDisplay, "grid");
    assert.notEqual(shellState.shellColumns, "none");
    assert.equal(shellState.sidebarPosition, "sticky");
    assert.ok(shellState.horizontalOverflow <= 1);

    await page.getByRole('heading', { name: '방문 통계', exact: true }).waitFor();
    await page.getByText('아직 기록된 방문이 없습니다.', { exact: true }).waitFor();
    await page.getByRole('button', { name: '최근 30일', exact: true }).click();
    await page.getByText('아직 기록된 방문이 없습니다.', { exact: true }).waitFor();

    const metadata = { path: '/work/integration-work', referrer: 'google.com', device: 'mobile' as const };
    const issued = await issueAnalyticsView(new Request(`${APP_ORIGIN}/api/analytics`), metadata, SESSION_SECRET, false, Date.now() - 15000);
    await app.fetch(`${APP_ORIGIN}/api/analytics`, {
      method: 'POST', headers: { origin: APP_ORIGIN, cookie: issued.cookie.split(';')[0], 'content-type': 'application/json' },
      body: JSON.stringify({ id: issued.view.id, sessionId: issued.view.sessionId, viewToken: issued.viewToken, ...metadata, activeSeconds: 10 })
    });
    await page.getByRole('button', { name: '새로고침', exact: true }).click();
    await page.getByRole('heading', { name: '많이 본 프로젝트', exact: true }).waitFor();
    await page.screenshot({ path: '/tmp/portfolio-analytics-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => (document.querySelector('.admin-sidebar')?.getBoundingClientRect().right ?? Infinity) <= 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
    await page.screenshot({ path: '/tmp/portfolio-analytics-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1000 });

    await page.getByRole("button", { name: "Works" }).click();
    await page.waitForSelector(".admin-work-card");

    const thumbnailCard = page.locator(".admin-work-card", { hasText: THUMBNAIL_TEST_WORK_TITLE });
    const thumbnailImage = thumbnailCard.locator(".work-tile-media img");
    await thumbnailImage.waitFor({ state: "visible" });
    await page.waitForFunction(
      (title) => {
        const cards = Array.from(document.querySelectorAll<HTMLElement>(".admin-work-card"));
        const card = cards.find((candidate) => candidate.textContent?.includes(title));
        const image = card?.querySelector<HTMLImageElement>(".work-tile-media img");
        return Boolean(image?.complete && image.naturalWidth > 0);
      },
      THUMBNAIL_TEST_WORK_TITLE
    );
    assert.ok((await thumbnailImage.evaluate((image) => image.naturalWidth)) > 0);

    await page.locator(".admin-work-card").first().click();
    await page.waitForSelector(".work-preview-panel");
    await page.waitForSelector(".block-toolbar");

    const toolsInput = page.getByLabel("Tools");
    await toolsInput.waitFor();
    assert.equal(await toolsInput.getAttribute("placeholder"), "Figma, Illustrator, Photoshop");
    assert.equal(await page.locator(".preview-hero dt", { hasText: "Tools" }).count(), 1);

    const previewCopyCount = await page.locator(".preview-block-copy").count();
    await page.getByRole("button", { name: "Paragraph", exact: true }).click();
    await page.waitForFunction(
      (previousCount) => document.querySelectorAll(".preview-block-copy").length > previousCount,
      previewCopyCount
    );
    assert.equal(
      await page.locator(".preview-block-copy").last().evaluate((node) => node.style.getPropertyValue("--preview-block-width")),
      "100%"
    );

    const inlineCodeEditor = page.locator(".rich-editor .ProseMirror").last();
    await inlineCodeEditor.fill("");
    await inlineCodeEditor.pressSequentially("Use `--tile-image`");
    await page.waitForFunction(() => Boolean(document.querySelector(".rich-editor .ProseMirror code")));
    assert.equal(await page.locator(".rich-editor .ProseMirror code").last().textContent(), "--tile-image");

    const previewCodeCount = await page.locator(".preview-block-code").count();
    await page.getByRole("button", { name: "Code", exact: true }).click();
    await page.waitForFunction(
      (previousCount) => document.querySelectorAll(".preview-block-code").length > previousCount,
      previewCodeCount
    );
    await page.getByLabel("Code").last().fill("const screenshot = createCubicBezierEasing(0.4, 0, 0.6, 1); // intentionally long preview line");
    await page.getByLabel("Caption").last().fill("Screenshot-ready code");
    assert.match(await page.locator(".preview-block-code code").last().textContent() ?? "", /createCubicBezierEasing/);
    assert.equal(await page.locator(".preview-block-code > figcaption").last().textContent(), "Screenshot-ready code");

    const previewWidthState = await page.locator(".work-preview-panel").evaluate((preview) => {
      const scroll = preview.querySelector<HTMLElement>(".work-preview-scroll");
      const codeBlocks = Array.from(preview.querySelectorAll<HTMLElement>(".preview-block-code"));
      const codeBlock = codeBlocks.at(-1);
      const shell = codeBlock?.querySelector<HTMLElement>(".preview-code-shell");
      const pre = codeBlock?.querySelector<HTMLElement>("pre");
      const copyBlocks = Array.from(preview.querySelectorAll<HTMLElement>(".preview-block-copy"));
      const scrollRight = scroll?.getBoundingClientRect().right ?? 0;
      return {
        panelOverflow: preview.scrollWidth - preview.clientWidth,
        scrollOverflow: (scroll?.scrollWidth ?? 0) - (scroll?.clientWidth ?? 0),
        shellWidth: shell?.getBoundingClientRect().width ?? 0,
        preWidth: pre?.getBoundingClientRect().width ?? 0,
        preScrollWidth: pre?.scrollWidth ?? 0,
        copyEscapesPanel: copyBlocks.some((copy) => copy.getBoundingClientRect().right > scrollRight + 1)
      };
    });

    assert.ok(previewWidthState.panelOverflow <= 1, `preview panel overflow: ${previewWidthState.panelOverflow}`);
    assert.ok(previewWidthState.scrollOverflow <= 1, `preview scroller overflow: ${previewWidthState.scrollOverflow}`);
    assert.ok(
      Math.abs(previewWidthState.preWidth - previewWidthState.shellWidth) <= 2.1,
      `preview pre width: ${previewWidthState.preWidth}, shell width: ${previewWidthState.shellWidth}`
    );
    assert.ok(previewWidthState.preScrollWidth > previewWidthState.preWidth, "long preview code should scroll inside its pre element");
    assert.equal(previewWidthState.copyEscapesPanel, false);

    const previewDividerCount = await page.locator(".preview-block-divider").count();
    await page.getByRole("button", { name: "Divider", exact: true }).click();
    await page.waitForFunction(
      (previousCount) => document.querySelectorAll(".preview-block-divider").length > previousCount,
      previewDividerCount
    );

    const editorState = await page.evaluate(async () => {
      const layout = document.querySelector<HTMLElement>(".works-editor-layout");
      const editor = document.querySelector<HTMLElement>(".work-editor");
      const preview = document.querySelector<HTMLElement>(".work-preview-panel");
      const toolbar = document.querySelector<HTMLElement>(".block-toolbar");
      const blockList = document.querySelector<HTMLElement>(".block-list");

      if (editor && toolbar && blockList) {
        blockList.style.minHeight = "1600px";
        const toolbarOffset = toolbar.getBoundingClientRect().top - editor.getBoundingClientRect().top;
        editor.scrollTop += toolbarOffset + 80;
        await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      }

      return {
        layoutDisplay: layout ? getComputedStyle(layout).display : "",
        layoutColumns: layout ? getComputedStyle(layout).gridTemplateColumns : "",
        editorOverflow: editor ? getComputedStyle(editor).overflowY : "",
        previewOverflow: preview ? getComputedStyle(preview).overflow : "",
        toolbarPosition: toolbar ? getComputedStyle(toolbar).position : "",
        toolbarTop: toolbar ? getComputedStyle(toolbar).top : "",
        stickyOffset: editor && toolbar ? toolbar.getBoundingClientRect().top - editor.getBoundingClientRect().top : Number.NaN
      };
    });

    assert.equal(editorState.layoutDisplay, "grid");
    assert.match(editorState.layoutColumns, /px/);
    assert.equal(editorState.editorOverflow, "auto");
    assert.equal(editorState.previewOverflow, "hidden");
    assert.equal(editorState.toolbarPosition, "sticky");
    assert.equal(editorState.toolbarTop, "0px");
    assert.ok(Math.abs(editorState.stickyOffset) <= 1, `sticky toolbar offset: ${editorState.stickyOffset}`);
    await page.getByRole("button", { name: "divider 블록 위로" }).last().click();
    assert.equal(await page.locator(".editor-block header strong").last().textContent(), "code");
    await page.setViewportSize({ width: 320, height: 568 });
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Back to work list" }).click();
    const menu = page.getByRole("button", { name: "Open menu" });
    await menu.click();
    await page.locator('aside[role="dialog"]').waitFor();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.classList.contains("admin-hamburger"));
    await menu.click();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Logout" }).click();
    await page.locator(".login-panel").waitFor();
  } finally {
    await browser.close();
  }
});

test("home travel keeps one wheel gesture on About and restores aliases without WebGL", async () => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ["--disable-webgl"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(harnessOrigin);
    await page.waitForSelector("html.intro-complete");
    for (let count = 0; count < 4; count++) await page.mouse.wheel(0, 650);
    await page.waitForSelector('.section-nav [href="/about"][aria-current]');
    await page.waitForFunction(() => document.querySelector<HTMLElement>(".profile-contact")?.style.opacity === "1");
    const aboutTop = await page.evaluate(() => scrollY);
    assert.equal(new URL(page.url()).pathname, "/about");
    await page.locator('.section-nav [href="/work"]').click();
    const atGallery = () => page.waitForFunction(() => location.pathname === "/work" &&
      Math.abs(document.querySelector(".gallery-section")!.getBoundingClientRect().top) < 2);
    await atGallery();
    await page.goBack();
    await page.waitForFunction(y => location.pathname === "/about" && Math.abs(scrollY - y) < 2, aboutTop);
    await page.goForward();
    await atGallery();
    assert.equal(await page.locator(".section-nav [aria-current]").textContent(), "Work");
    await page.locator("a.work-tile").first().click();
    await page.locator("[data-history-back]").click();
    await page.waitForFunction(() => location.pathname === "/work" &&
      document.querySelector(".gallery-section")!.getBoundingClientRect().top <= 1);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("reduced motion exposes every featured link and keeps filters usable in forced colors", async () => {
  const browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ["--disable-webgl"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", forcedColors: "active", viewport: { width: 320, height: 568 } });
    await page.goto(`${harnessOrigin}/career`, { waitUntil: "networkidle" });
    assert.equal(await page.locator('[data-featured-panel][aria-hidden="true"], .featured-link[tabindex="-1"]').count(), 0);
    assert.equal(await page.locator(".timeline-items").evaluate(el => getComputedStyle(el).position), "relative");
    await page.locator('[data-filter="UI/UX"]').click();
    await page.waitForSelector('[data-filter="UI/UX"][aria-selected="true"]');
    assert.match(await page.locator("[data-gallery-status]").innerText(), /^UI\/UX 작업물/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    const missing = await page.goto(`${harnessOrigin}/work/not-a-project`);
    assert.equal(missing?.status(), 404);
    await page.locator('a[href="/work"], a[href="/"]').first().waitFor();
  } finally {
    await browser.close();
  }
});

test("login rate limiting returns 429 and leaves other client IPs able to authenticate", async () => {
  const login = (ip: string, password: string) => app.fetch(`${APP_ORIGIN}/api/admin/login`, {
    method: "POST",
    headers: { origin: APP_ORIGIN, "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify({ username: ADMIN_USERNAME, password })
  });
  let limited: Response | undefined;
  for (let attempt = 0; attempt < 25; attempt++) {
    const response = await login("192.0.2.101", "wrong-password");
    if (response.status === 429) {
      limited = response;
      break;
    }
    assert.equal(response.status, 401);
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.ok(limited, "repeated invalid credentials must eventually be rate limited");
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.equal(limited.headers.get("cache-control"), "no-store");
  assert.equal(limited.headers.get("set-cookie"), null);
  const otherClient = await login("192.0.2.102", ADMIN_PASSWORD);
  assert.equal(otherClient.status, 200);
  assert.match(otherClient.headers.get("set-cookie") ?? "", /portfolio_admin=/);
});

test("production Access middleware rejects missing and forged assertions on every admin route", async () => {
  const protectedServer = createTestHarness({
    root: process.cwd(),
    workers: [{ configPath: "dist/server/wrangler.json", vars: { CLOUDFLARE_ACCESS_ENABLED: "true" } }]
  });
  try {
    await protectedServer.listen();
    const protectedWorker = protectedServer.getWorker(APP_WORKER);
    for (const path of ["/admin", "/admin/", "/api/admin", "/api/admin/profile", "/api/admin/login"]) {
      for (const headers of [{}, { "cf-access-jwt-assertion": "forged-token" }]) {
        const response = await protectedWorker.fetch(`${APP_ORIGIN}${path}`, { headers });
        assert.equal(response.status, 403, path);
        assert.equal(response.headers.get("cache-control"), "no-store");
      }
    }
    const publicProbe = await protectedWorker.fetch(`${APP_ORIGIN}/api/health`);
    assert.notEqual(publicProbe.status, 403, "public probes must not require Access");
  } finally {
    await protectedServer.close();
  }
});

test("D1 read failures expose degraded content without caching the fallback response", async () => {
  const disableWorksResponse = await setup.fetch("http://setup.test/", {
    method: "POST",
    body: "ALTER TABLE works RENAME TO works_unavailable"
  });
  assert.equal(disableWorksResponse.status, 200, await disableWorksResponse.text());

  const healthResponse = await app.fetch(`${APP_ORIGIN}/api/health`);
  assert.equal(healthResponse.status, 503);
  assert.equal(healthResponse.headers.get("cache-control"), "no-store");
  assert.deepEqual(await healthResponse.json(), { status: "degraded" });

  for (let requestIndex = 0; requestIndex < 2; requestIndex += 1) {
    const response = await app.fetch(`${APP_ORIGIN}/work/rush-hour-app`);
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-portfolio-content-source"), "fallback");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("cdn-cache-control"), "no-store");
    assert.equal(response.headers.get("cloudflare-cdn-cache-control"), "no-store");
    assert.equal(response.headers.get("x-portfolio-cache"), null);
    assert.match(html, /Rush Hour App UI/);
  }
});
