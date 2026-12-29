import { defineMiddleware } from "astro:middleware";
import { env } from "cloudflare:workers";
import { isAdminPath, verifyCloudflareAccess } from "./lib/cloudflare-access";
import { isFallbackContentResponse } from "./lib/content-response";
import { forbidden, json, notFound } from "./lib/http";
import { isAllowedAdminMutation } from "./lib/request-security";
import { previewAudience, previewCmsIssue, previewOrigin } from "./lib/preview-admin";

const EDGE_TTL_SECONDS = 600;
const STALE_WHILE_REVALIDATE_SECONDS = 86_400;
const PUBLIC_HOME_ROUTES = new Set(["/", "/about", "/career", "/work"]);

type CloudflareLocals = {
  cfContext?: ExecutionContext;
};

const normalizePathname = (pathname: string) => {
  if (pathname === "/") return pathname;
  return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
};

const isPublicHtmlRoute = (url: URL) => {
  const pathname = normalizePathname(url.pathname);
  if (PUBLIC_HOME_ROUTES.has(pathname)) return true;
  return /^\/work\/[^/]+$/.test(pathname);
};

const isCacheableHtmlResponse = (response: Response) => {
  if (response.status !== 200) return false;
  if (response.headers.has("set-cookie")) return false;
  if (isFallbackContentResponse(response)) return false;
  return response.headers.get("content-type")?.includes("text/html") ?? false;
};

const withPublicCacheHeaders = (response: Response, cacheState: "MISS" | "BYPASS") => {
  const headers = new Headers(response.headers);
  const edgeCacheValue = `public, max-age=${EDGE_TTL_SECONDS}, stale-while-revalidate=${STALE_WHILE_REVALIDATE_SECONDS}`;

  headers.set(
    "cache-control",
    `public, max-age=0, s-maxage=${EDGE_TTL_SECONDS}, stale-while-revalidate=${STALE_WHILE_REVALIDATE_SECONDS}`
  );
  headers.set("cdn-cache-control", edgeCacheValue);
  headers.set("cloudflare-cdn-cache-control", edgeCacheValue);
  headers.set("x-portfolio-cache", cacheState);

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
};

export const onRequest = defineMiddleware(async (context, next) => {
  const requestUrl = new URL(context.request.url);
  // R2 variants serve portfolio images; the unused Astro optimizer must not probe assets.
  let imagePath = requestUrl.pathname;
  try { imagePath = decodeURIComponent(imagePath); } catch { /* Invalid paths are left to the router. */ }
  if (imagePath === "/_image" || imagePath.startsWith("/_image/")) return notFound();
  const preview = env.LIQUID_GLASS_PREVIEW === "true";
  if (preview || requestUrl.hostname === "dev-liquid-glass.dolbakggom.com") {
    if (!preview) return notFound();
    const admin = isAdminPath(requestUrl.pathname);
    if (admin) {
      if (requestUrl.origin !== previewOrigin) return notFound();
      if (!isAllowedAdminMutation(context.request)) return forbidden();
      const audience = previewAudience();
      // Require the dedicated application even if the Access edge policy was removed.
      if (!audience || !(await verifyCloudflareAccess(context.request, {
        teamDomain: env.CLOUDFLARE_ACCESS_TEAM_DOMAIN, audience
      }))) {
        if (!context.request.headers.has("cf-access-jwt-assertion")) return forbidden();
        return json({ error: "개발용 Access 인증을 확인할 수 없습니다. 다시 로그인한 뒤에도 계속되면 개발 앱의 AUD 태그와 DEV_ACCESS_AUD를 확인해 주세요." }, { status: 403 });
      }
      const issue = previewCmsIssue();
      if (issue) return json({ error: issue }, { status: 503 });
    }
    const readable = ["GET", "HEAD"].includes(context.request.method) && (
      isPublicHtmlRoute(requestUrl) || requestUrl.pathname.startsWith("/media/") ||
      requestUrl.pathname === "/api/health"
    );
    const response = admin || readable ? await next() : notFound();
    const headers = new Headers(response.headers);
    // One aggregate readiness bit. Never expose individual bindings or values.
    if (requestUrl.pathname === "/api/health" && response.ok) {
      headers.set("x-portfolio-preview-ready", previewAudience() && !previewCmsIssue() ? "1" : "0");
    }
    headers.set("x-robots-tag", "noindex, nofollow, noarchive");
    if (!requestUrl.pathname.startsWith("/media/")) headers.set("cache-control", "no-store");
    return new Response(response.body, { status: response.status, headers });
  }
  if (import.meta.env.PROD && isAdminPath(requestUrl.pathname) && env.CLOUDFLARE_ACCESS_ENABLED === "true") {
    if (!(await verifyCloudflareAccess(context.request, {
      teamDomain: env.CLOUDFLARE_ACCESS_TEAM_DOMAIN,
      audience: env.CLOUDFLARE_ACCESS_AUD
    }))) return forbidden();
  }
  if (requestUrl.pathname.startsWith("/api/admin/") && !isAllowedAdminMutation(context.request)) {
    return forbidden();
  }

  const isPublicCacheCandidate =
    import.meta.env.PROD &&
    context.request.method === "GET" &&
    !requestUrl.search &&
    isPublicHtmlRoute(requestUrl);

  if (!isPublicCacheCandidate) {
    return next();
  }

  if (typeof caches === "undefined") {
    const response = await next();
    return isCacheableHtmlResponse(response) ? withPublicCacheHeaders(response, "BYPASS") : response;
  }

  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(requestUrl.toString(), {
    method: "GET",
    headers: {
      accept: "text/html"
    }
  });

  const cachedResponse = await cache.match(cacheKey);
  if (cachedResponse) {
    const headers = new Headers(cachedResponse.headers);
    headers.set("x-portfolio-cache", "HIT");
    return new Response(cachedResponse.body, {
      status: cachedResponse.status,
      statusText: cachedResponse.statusText,
      headers
    });
  }

  const response = await next();
  if (!isCacheableHtmlResponse(response)) return response;

  const cacheableResponse = withPublicCacheHeaders(response, "MISS");
  const cfContext = (context.locals as CloudflareLocals).cfContext;
  const cacheWrite = cache.put(cacheKey, cacheableResponse.clone()).catch(() => undefined);

  if (cfContext) {
    cfContext.waitUntil(cacheWrite);
  } else {
    void cacheWrite;
  }

  return cacheableResponse;
});
