import { withApi } from "@/server/http/handler";
import { getImport } from "@/server/modules/imports/service";

export const GET = withApi<{ id: string }>(async ({ actor, params }) => getImport(actor, params.id));
