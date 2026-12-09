import { readJson, withApi } from "@/server/http/handler";
import { markNotificationsRead, markReadSchema } from "@/server/modules/notifications/service";

export const POST = withApi(async ({ actor, req }) => markNotificationsRead(actor, markReadSchema.parse(await readJson(req))));
