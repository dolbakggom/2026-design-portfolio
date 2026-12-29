import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { createSessionCookie, verifyPassword } from "../../../lib/auth";
import { badRequest, json, readJson, serverError, tooManyRequests } from "../../../lib/http";
import { loginSchema } from "../../../lib/validation";
import { previewPasswordHash } from "../../../lib/preview-admin";
import { isAdminLoginAllowed, reportAdminLoginSecurityEvent } from "../../../lib/admin-login-security";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    if (!(await isAdminLoginAllowed(request, env.ADMIN_LOGIN_RATE_LIMITER))) {
      reportAdminLoginSecurityEvent(request, "rate_limited");
      return tooManyRequests();
    }

    const parsed = loginSchema.safeParse(await readJson(request, 4096));
    if (!parsed.success) return badRequest("로그인 입력값을 확인해주세요.");

    const validUsername = parsed.data.username === env.ADMIN_USERNAME;
    const validPassword = await verifyPassword(parsed.data.password,
      env.LIQUID_GLASS_PREVIEW === "true" ? previewPasswordHash() : env.ADMIN_PASSWORD_HASH);

    if (!validUsername || !validPassword) {
      reportAdminLoginSecurityEvent(request, "invalid_credentials");
      return json({ error: "아이디 또는 비밀번호가 올바르지 않습니다." }, { status: 401 });
    }

    return json(
      { ok: true },
      {
        headers: {
          "set-cookie": await createSessionCookie(request)
        }
      }
    );
  } catch {
    reportAdminLoginSecurityEvent(request, "verification_unavailable");
    return serverError("Unable to verify login");
  }
};
