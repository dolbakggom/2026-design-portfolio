/// <reference types="astro/client" />
/// <reference types="@cloudflare/workers-types" />

declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    MEDIA_BUCKET: R2Bucket;
    LIQUID_GLASS_PREVIEW?: string;
    DEV_ACCESS_AUD?: string;
    BLOCKED_PRODUCTION_AUD?: string;
    ADMIN_USERNAME: string;
    ADMIN_PASSWORD_HASH: string;
    SESSION_SECRET: string;
    ADMIN_LOGIN_RATE_LIMITER: RateLimit;
    ANALYTICS_RATE_LIMITER: RateLimit;
  }
}

// The generated Worker HTMLRewriter.Element shadows these two inherited DOM
// overloads. Preserve ChildNode compatibility for browser-side DOM traversal.
interface Element {
  after(...nodes: (Node | string)[]): void;
  before(...nodes: (Node | string)[]): void;
}
