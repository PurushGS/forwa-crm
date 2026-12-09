import { readJson, result, withApi } from "@/server/http/handler";
import { createView, listViews, viewInputSchema } from "@/server/modules/views/service";

type P = { object: string };
export const GET = withApi<P>(async ({ actor, params }) => listViews(actor, params.object));
export const POST = withApi<P>(async ({ actor, req, params }) => result(await createView(actor, params.object, viewInputSchema.parse(await readJson(req))), { status: 201 }));
