import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createSessionCookie, verifyPassword } from "../../../lib/auth";
import { badRequest, json, readJson, serverError, tooManyRequests } from "../../../lib/http";
import { loginSchema } from "../../../lib/validation";
import { challengeSchema, issueChallenge, proofSchema, verifyLoginProof } from "../../../lib/preview-login-server";
import { isAdminLoginAllowed, previewLoginError, reportAdminLoginSecurityEvent, type LoginStage } from "../../../lib/admin-login-security";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  let stage: LoginStage = "limit";
  try {
    const preview = env.LIQUID_GLASS_PREVIEW === "true";
    const previewInput = preview ? await readJson(request, 4096) : null;
    const challenge = preview && challengeSchema.safeParse(previewInput).success;
    if (!(await isAdminLoginAllowed(request, env.ADMIN_LOGIN_RATE_LIMITER, challenge))) {
      reportAdminLoginSecurityEvent(request, "rate_limited");
      return tooManyRequests();
    }

    if (challenge) {
      stage = "challenge";
      return json(await issueChallenge(request));
    }
    stage = "input";
    const parsed = preview ? proofSchema.safeParse(previewInput) : loginSchema.safeParse(await readJson(request, 4096));
    if (preview && !parsed.success) return badRequest("관리자 페이지를 새로고침한 뒤 다시 로그인해 주세요.");
    if (!parsed.success) return badRequest("로그인 입력값을 확인해주세요.");

    stage = "password";
    const validUsername = parsed.data.username === env.ADMIN_USERNAME;
    const validPassword = "proof" in parsed.data
      ? await verifyLoginProof(request, parsed.data)
      : await verifyPassword(parsed.data.password);

    if (!validUsername || !validPassword) {
      reportAdminLoginSecurityEvent(request, "invalid_credentials");
      return json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." }, { status: 401 });
    }

    stage = "session";
    return json(
      { ok: true },
      {
        headers: {
          "set-cookie": await createSessionCookie(request)
        }
      }
    );
  } catch (error) {
    reportAdminLoginSecurityEvent(request, "verification_unavailable");
    if (env.LIQUID_GLASS_PREVIEW === "true") return serverError(previewLoginError(stage, error));
    return serverError("Unable to verify login");
  }
};
