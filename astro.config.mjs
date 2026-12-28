import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";

const optimizerExcludes = [
  "drizzle-orm",
  "drizzle-orm/d1",
  "drizzle-orm/sqlite-core",
  "zod",
  "zod/v4"
];

const optimizerIncludes = [
  "@tiptap/react",
  "@tiptap/starter-kit",
  "@tiptap/extension-image",
  "@tiptap/extension-placeholder",
  "use-sync-external-store/shim/index.js",
  "use-sync-external-store/shim/with-selector.js"
];

const isDevCommand = process.argv.includes("dev");

const isLiquidGlass = process.env.LIQUID_GLASS_PREVIEW === "1";
if (process.env.WORKERS_CI_BRANCH === "dev-liquid-glass" && !isLiquidGlass) {
  throw new Error("dev-liquid-glass requires the dedicated preview build.");
}

export default defineConfig({
  site: isLiquidGlass ? "https://dev-liquid-glass.dolbakggom.com" : "https://dolbakggom.com",
  output: "server",
  adapter: cloudflare({
    ...(isLiquidGlass ? { configPath: "./wrangler.liquid-glass.json" } : {}),
    imageService: "passthrough",
    platformProxy: {
      enabled: true
    }
  }),
  integrations: [react()],
  build: {
    inlineStylesheets: "auto"
  },
  vite: {
    build: {
      assetsInlineLimit: 128 * 1024
    },
    cacheDir: isDevCommand ? "node_modules/.vite-portfolio-dev" : "node_modules/.vite-portfolio-build",
    server: {
      watch: {
        ignored: ["**/node_modules.nosync/**"]
      }
    },
    optimizeDeps: {
      include: optimizerIncludes,
      exclude: optimizerExcludes
    },
    ssr: {
      optimizeDeps: {
        exclude: optimizerExcludes
      }
    }
  }
});
