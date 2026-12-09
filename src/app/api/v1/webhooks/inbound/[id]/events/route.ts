import { withApi } from "@/server/http/handler";
import { listInboundEvents } from "@/server/modules/webhooks/inbound";

export const GET = withApi<{ id: string }>(async ({ actor, params }) => listInboundEvents(actor, params.id));
