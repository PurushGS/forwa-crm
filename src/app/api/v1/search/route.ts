import { searchParams, withApi } from "@/server/http/handler";
import { searchRecords } from "@/server/modules/search/service";

export const GET = withApi(async ({ actor, req }) => searchRecords(actor, searchParams(req).get("q") ?? ""));
