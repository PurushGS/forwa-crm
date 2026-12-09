import { withApi } from "@/server/http/handler";
import { listAssignedViews } from "@/server/modules/views/service";

/** Views assigned to the caller's role or team, across objects (sidebar). */
export const GET = withApi(async ({ actor }) => listAssignedViews(actor));
