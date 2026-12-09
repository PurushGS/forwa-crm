import { readJson, withApi } from "@/server/http/handler";
import { availabilitySchema, setAvailability } from "@/server/modules/routing/service";

export const PATCH = withApi(async ({ actor, req }) => setAvailability(actor, availabilitySchema.parse(await readJson(req)).available));
