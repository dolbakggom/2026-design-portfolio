import { setTimeout as delay } from "node:timers/promises";

export async function waitForHealth(get, attempts, pause = delay) {
  let reason;
  for (let i = 1; i <= attempts; i++) {
    try {
      const response = await get("/api/health");
      const type = response.headers.get("content-type")?.split(";")[0];
      if (response.ok && type === "application/json") {
        const { status } = await response.json();
        if (status === "ok") return;
        reason = "D1 health is degraded";
      } else {
        const challenge = response.headers.get("cf-mitigated") === "challenge";
        reason = `HTTP ${response.status} (${type ?? "unknown"}${challenge ? ", Cloudflare challenge" : ""})`;
        await response.body?.cancel();
      }
    } catch (error) {
      reason = error.cause?.code ?? error.name;
    }
    if (i === 1 || i % 6 === 0) console.log(`Preview health ${i}/${attempts}: ${reason}`);
    if (i < attempts) await pause(5000);
  }
  throw new Error("Preview health check failed: " + reason);
}
