import { cookies } from "next/headers";
import { SESSION_COOKIE } from "@/server/auth/session";
import { withPublic } from "@/server/http/handler";

export const POST = withPublic(async () => {
  (await cookies()).delete(SESSION_COOKIE);
  return { ok: true };
});
