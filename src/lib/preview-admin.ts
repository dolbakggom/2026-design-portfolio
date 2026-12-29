import { env } from "cloudflare:workers";
import { isStrongSessionSecret } from "./request-security";

export { previewOrigin } from "./preview-login";

// Trim pasted configuration only. Never trim the password entered at login.
export function previewAudience() {
  const audience = env.DEV_ACCESS_AUD?.trim().toLowerCase();
  const blocked = env.BLOCKED_PRODUCTION_AUD?.trim().toLowerCase();
  if (env.CLOUDFLARE_ACCESS_ENABLED !== "true" ||
      env.CLOUDFLARE_ACCESS_TEAM_DOMAIN !== "dolbakggom.cloudflareaccess.com" ||
      !audience || !/^[a-f0-9]{64}$/.test(audience) ||
      !blocked || !/^[a-f0-9]{64}$/.test(blocked) || audience === blocked) return null;
  return audience;
}

export const previewPasswordHash = () => env.ADMIN_PASSWORD_HASH?.trim() ?? "";

// Only show a specific setup problem after verifying the dedicated Access JWT.
export function previewCmsIssue() {
  const hash = previewPasswordHash();
  if (!hash) return "개발 Worker의 프로덕션 런타임 비밀에 ADMIN_PASSWORD_HASH가 없습니다. 등록한 뒤 배포해 주세요.";
  if (!/^pbkdf2:[1-9]\d*:[\w-]{22,}:[\w-]{43}$/.test(hash) || Number(hash.split(":")[1]) > 2_000_000)
    return "ADMIN_PASSWORD_HASH 형식을 확인해 주세요. 비밀번호 도구에서 pbkdf2:로 시작하는 해시 전체를 복사해 등록해 주세요.";
  if (env.ADMIN_USERNAME !== "dev-admin") return "개발 Worker의 ADMIN_USERNAME 설정을 확인해 주세요.";
  if (!env.SESSION_SECRET || !isStrongSessionSecret(env.SESSION_SECRET))
    return "개발 Worker의 SESSION_SECRET 설정을 확인해 주세요.";
  if (typeof env.ADMIN_LOGIN_RATE_LIMITER?.limit !== "function")
    return "개발 Worker에서 ADMIN_LOGIN_RATE_LIMITER 연결이 누락됐습니다. 개발 브랜치를 다시 배포해 주세요.";
  return null;
}
