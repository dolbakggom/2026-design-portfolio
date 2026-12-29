import { base64url } from "jose";

export const previewOrigin = "https://dev-liquid-glass.dolbakggom.com";
export type LoginChallenge = { nonce: string; iterations: number; salt: string };

// Use the same unambiguous, purpose-specific message in Web Crypto on both ends.
export const loginMessage = (username: string, nonce: string) =>
  new TextEncoder().encode(JSON.stringify(["dev-cms-login-v1", previewOrigin, username, nonce]));

// Browser only. The derived key is non-extractable and scoped to this login.
export async function createLoginProof(username: string, password: string, challenge: LoginChallenge) {
  const { nonce, iterations, salt } = challenge;
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 2_000_000 ||
      !/^[\w-]{43}$/.test(nonce) || !/^[\w-]{22,}$/.test(salt)) {
    throw new Error("로그인 요청을 확인할 수 없습니다. 관리자 페이지를 새로고침해 주세요.");
  }
  const input = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]
  );
  const signingKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations, salt: Uint8Array.from(base64url.decode(salt)) },
    input, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", signingKey, loginMessage(username, nonce));
  return { username, nonce, proof: base64url.encode(new Uint8Array(signature)) };
}
