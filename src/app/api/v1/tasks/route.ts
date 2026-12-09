import { readJson, result, searchParams, withApi } from "@/server/http/handler";
import { createTask, listTasks, taskInputSchema } from "@/server/modules/tasks/service";

export const GET = withApi(async ({ actor, req }) => {
  const sp = searchParams(req);
  const status = sp.get("status");
  return listTasks(actor, { assignee: sp.get("assignee"), status: status === "open" || status === "done" ? status : null, recordId: sp.get("recordId") });
});
export const POST = withApi(async ({ actor, req }) => result(await createTask(actor, taskInputSchema.parse(await readJson(req))), { status: 201 }));
