import { NextResponse, type NextRequest } from "next/server";
import { readSessionToken, SESSION_COOKIE } from "@/server/auth/session";
import { allowedMethods } from "@/server/http/routes";

const apiError = (status: number, code: string, message: string, headers?: HeadersInit) =>
  NextResponse.json({ error: { code, message } }, { status, headers });

/** Unknown /api/v1 paths and methods get the JSON error envelope instead of Next's HTML 404 / empty 405. */
function guardApi(req: NextRequest) {
  const allowed = allowedMethods(req.nextUrl.pathname);
  if (!allowed) return apiError(404, "not_found", `No API route ${req.nextUrl.pathname}`);
  if (!allowed.includes(req.method)) return apiError(405, "method_not_allowed", `${req.method} is not allowed on ${req.nextUrl.pathname}`, { allow: allowed.join(", ") });
  return NextResponse.next();
}

/**
 * Optimistic page guard: bounce visitors without a valid session cookie to /login.
 * API routes authenticate every request themselves (session or API key); for /api/v1 the proxy only
 * maps unknown paths and methods to JSON errors.
 */
export async function proxy(req: NextRequest) {
  if (req.nextUrl.pathname.startsWith("/api/v1/")) return guardApi(req);
  const userId = await readSessionToken(req.cookies.get(SESSION_COOKIE)?.value);
  if (userId) return NextResponse.next();
  const url = new URL("/login", req.url);
  if (req.nextUrl.pathname !== "/") url.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/api/v1/:path*", "/((?!api/|login|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|txt|woff2?)$).*)"],
};
