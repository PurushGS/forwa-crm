import { withApi } from "@/server/http/handler";
import { listDeliveries } from "@/server/modules/webhooks/outbound";

export const GET = withApi<{ id: string }>(async ({ actor, params }) => listDeliveries(actor, params.id));
