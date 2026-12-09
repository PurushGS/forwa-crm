import { cookies } from "next/headers";
import { z } from "zod";
import { createSessionToken, SESSION_COOKIE, sessionCookieOptions } from "@/server/auth/session";
import { readJson, withPublic } from "@/server/http/handler";
import { clientIp, loginLimiter } from "@/server/http/rate-limit";
import { AppError } from "@/server/lib/errors";
import { authenticate } from "@/server/modules/users/service";

const schema = z.object({ email: z.string().min(1), password: z.string().min(1) });

export const POST = withPublic(async ({ req }) => {
  const { email, password } = schema.parse(await readJson(req));
  if (!loginLimiter.take(`${email.trim().toLowerCase()}|${clientIp(req)}`).ok) throw new AppError("rate_limited", "Too many attempts, try again in a minute");
  const user = await authenticate(email, password);
  if (!user) throw new AppError("unauthorized", "Invalid email or password");
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(user.id), sessionCookieOptions);
  return { user: { id: user.id, name: user.name, email: user.email, role: user.role } };
});
