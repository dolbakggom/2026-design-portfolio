type LoginRateLimiter = {
  limit(options: { key: string }): Promise<{ success: boolean }>;
};

type LoginSecurityReason = "invalid_credentials" | "rate_limited" | "verification_unavailable";

export type LoginStage = "limit" | "input" | "challenge" | "password" | "session";

// Display fixed troubleshooting text only to Access-authenticated preview users.
// Underlying exceptions can include sensitive binding or input details.
export function previewLoginError(stage: LoginStage, cause: unknown) {
  if (stage === "password" && cause instanceof Error && /iteration counts above \d+ are not supported/i.test(cause.message)) {
    return "이 Worker의 PBKDF2 반복 횟수 한도를 초과했습니다. (DEV-KDF)";
  }
  return {
    limit: "로그인 횟수 제한 서비스를 확인할 수 없습니다. (DEV-LIMIT)",
    input: "로그인 요청을 읽을 수 없습니다. (DEV-INPUT)",
    challenge: "일회용 로그인 요청을 만들 수 없습니다. 잠시 후 다시 시도해 주세요. (DEV-CHALLENGE)",
    password: "개발 Worker가 비밀번호 검증을 완료하지 못했습니다. (DEV-VERIFY)",
    session: "로그인 세션을 만들 수 없습니다. (DEV-SESSION)"
  }[stage];
}

export const adminLoginRateLimitKey = (request: Request) => {
  // Cloudflare supplies this header; do not trust client-controlled forwarding headers.
  const ip = request.headers.get("cf-connecting-ip")?.trim();
  return `portfolio-admin-login:ip:${ip || "unknown"}`;
};

export const isAdminLoginAllowed = async (request: Request, limiter: LoginRateLimiter, challenge = false) =>
  (await limiter.limit({ key: (challenge ? "challenge:" : "") + adminLoginRateLimitKey(request) })).success;

export const reportAdminLoginSecurityEvent = (
  request: Request,
  reason: LoginSecurityReason,
  logger: (...args: unknown[]) => void = console.warn
) => {
  const ray = request.headers.get("cf-ray");
  logger("[portfolio.admin.login_security]", {
    event: "portfolio.admin.login_security",
    reason,
    ...(ray && /^[a-f0-9]{16,32}-[A-Z]{3}$/.test(ray) ? { ray } : {})
  });
};
