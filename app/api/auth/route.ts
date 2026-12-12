import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateAccount, createSession, registerAccount, requestToken, revokeSession, sessionCookie, sessionLifetime } from "../../../lib/auth";

export const runtime = "nodejs";
const credentials = z.object({ email: z.email().trim().toLowerCase().max(254), password: z.string().min(1).max(128) });
const registration = credentials.extend({ name: z.string().trim().min(2).max(80), password: z.string().min(8).max(128) });
const attempts = new Map<string, { count: number; expires: number }>();

function failure(message: string, status: number) { return NextResponse.json({ error: message }, { status }); }

function setCookie(response: NextResponse, request: Request, token: string, maxAge: number) {
  response.cookies.set(sessionCookie, token, { httpOnly: true, sameSite: "lax", secure: new URL(request.url).protocol === "https:", path: "/", maxAge });
  return response;
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin) {
    const target = new URL(request.url);
    const host = request.headers.get("host") ?? target.host;
    try {
      const source = new URL(origin);
      if (source.host.toLowerCase() !== host.toLowerCase() || source.protocol !== target.protocol) return failure("Origem inválida.", 403);
    } catch { return failure("Origem inválida.", 403); }
  }
  const body = await request.json().catch(() => null);
  const action = body?.action;
  try {
    if (action === "logout") {
      revokeSession(requestToken(request));
      return setCookie(NextResponse.json({ ok: true }), request, "", 0);
    }
    if (action === "register") {
      const parsed = registration.safeParse(body);
      if (!parsed.success) return failure("Informe um nome, e-mail válido e uma senha com pelo menos 8 caracteres.", 400);
      const { name, email, password } = parsed.data;
      const user = await registerAccount(name, email, password);
      if (!user) return failure("Já existe uma conta com este e-mail.", 409);
      revokeSession(requestToken(request));
      return setCookie(NextResponse.json({ user }, { status: 201 }), request, createSession(user), sessionLifetime);
    }
    if (action === "login") {
      const parsed = credentials.safeParse(body);
      if (!parsed.success) return failure("Informe seu e-mail e senha.", 400);
      const { email, password } = parsed.data;
      const now = Date.now();
      for (const [key, attempt] of attempts) if (attempt.expires < now) attempts.delete(key);
      const attempt = attempts.get(email) ?? { count: 0, expires: now + 10 * 60_000 };
      if (attempt.count >= 7) return failure("Muitas tentativas. Aguarde alguns minutos e tente novamente.", 429);
      const user = await authenticateAccount(email, password);
      if (!user) {
        attempts.set(email, { ...attempt, count: attempt.count + 1 });
        return failure("E-mail ou senha incorretos.", 401);
      }
      attempts.delete(email);
      revokeSession(requestToken(request));
      return setCookie(NextResponse.json({ user }), request, createSession(user), sessionLifetime);
    }
    return failure("Ação inválida.", 400);
  } catch { return failure("Não foi possível acessar sua conta. Tente novamente.", 500); }
}
