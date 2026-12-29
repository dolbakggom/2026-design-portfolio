import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const adminSecrets = ["DEV_ACCESS_AUD", "ADMIN_PASSWORD_HASH"];

// Wrangler retains encrypted secrets across versions. Only bootstrap a new signing key.
export function withSessionKey(bindings, deploy) {
  for (const binding of bindings) {
    if (["SESSION_SECRET", ...adminSecrets].includes(binding.name)) {
      assert.equal(binding.type, "secret_text", "Store " + binding.name + " as a Worker Secret");
    }
  }
  if (bindings.some(b => b.name === "SESSION_SECRET")) return deploy();

  const dir = mkdtempSync(join(tmpdir(), "portfolio-preview-"));
  const file = join(dir, "session.json");
  try {
    writeFileSync(file, JSON.stringify({ SESSION_SECRET: randomBytes(48).toString("base64url") }),
      { mode: 0o600, flag: "wx" });
    return deploy("--secrets-file", file);
  } finally {
    try { unlinkSync(file); } finally { rmdirSync(dir); }
  }
}
