import { readJson, result, withPublic } from "@/server/http/handler";
import { webhookLimiter } from "@/server/http/rate-limit";
import { AppError } from "@/server/lib/errors";
import { receiveWebhook } from "@/server/modules/webhooks/inbound";

/** Public receiver for landing pages, ad platforms, Zapier, Apps Script... The token is the credential. */
export const POST = withPublic<{ token: string }>(async ({ req, params }) => {
  if (!webhookLimiter.take(params.token).ok) throw new AppError("rate_limited", "Rate limit exceeded", { retryAfter: 1 });
  const type = req.headers.get("content-type") ?? "";
  const payload = type.includes("application/x-www-form-urlencoded") ? Object.fromEntries(new URLSearchParams(await req.text())) : await readJson(req);
  return result(await receiveWebhook(params.token, payload), { status: 202 });
});
