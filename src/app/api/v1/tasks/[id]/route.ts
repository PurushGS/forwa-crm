import { readJson, withApi } from "@/server/http/handler";
import { taskPatchSchema, updateTask } from "@/server/modules/tasks/service";

export const PATCH = withApi<{ id: string }>(async ({ actor, req, params }) => updateTask(actor, params.id, taskPatchSchema.parse(await readJson(req))));
