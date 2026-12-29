import { env } from "cloudflare:workers";
import { base64url } from "jose";
import { z } from "zod";
import { loginMessage, type LoginChallenge } from "./preview-login";
import { previewPasswordHash } from "./preview-admin";

const token = z.string().regex(/^[\w-]{43}$/);
export const challengeSchema = z.object({ action: z.literal("challenge") }).strict();
export const proofSchema = z.object({
  username: z.string().min(1).max(120),
  nonce: token,
  proof: token
}).strict();

// Bind the nonce to the verified Access session. D1 never stores tokens, IPs or passwords.
async function challengeId(request: Request, nonce: string) {
  const assertion = request.headers.get("cf-access-jwt-assertion");
  if (!assertion) throw new Error("Missing Access session");
  const data = new TextEncoder().encode(nonce + "." + assertion);
  return base64url.encode(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}

export async function issueChallenge(request: Request): Promise<LoginChallenge> {
  const [, rounds, salt] = previewPasswordHash().split(":");
  const nonce = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  const id = await challengeId(request, nonce);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM preview_login_challenges WHERE expires_at <= unixepoch()"),
    env.DB.prepare("INSERT INTO preview_login_challenges (id, expires_at) VALUES (?, unixepoch() + 90)").bind(id)
  ]);
  return { nonce, iterations: Number(rounds), salt };
}

export async function verifyLoginProof(request: Request, { username, nonce, proof }: z.infer<typeof proofSchema>) {
  // Consume atomically even on an incorrect password. A concurrent replay cannot win twice.
  const id = await challengeId(request, nonce);
  const result = await env.DB.prepare(
    "DELETE FROM preview_login_challenges WHERE id = ? AND expires_at > unixepoch()"
  ).bind(id).run();
  if (result.meta.changes !== 1) return false;
  const key = await crypto.subtle.importKey(
    "raw", Uint8Array.from(base64url.decode(previewPasswordHash().split(":")[3])),
    { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
  );
  return crypto.subtle.verify("HMAC", key, Uint8Array.from(base64url.decode(proof)), loginMessage(username, nonce));
}
