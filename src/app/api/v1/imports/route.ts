import { withApi } from "@/server/http/handler";
import { listImports } from "@/server/modules/imports/service";

export const GET = withApi(async ({ actor }) => listImports(actor));
