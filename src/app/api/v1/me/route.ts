import { permissionsFor } from "@/server/auth/policy";
import { withApi } from "@/server/http/handler";
import { AppError } from "@/server/lib/errors";
import { loadSessionUser } from "@/server/modules/users/service";

export const GET = withApi(async ({ actor }) => {
  if (!actor.userId) throw new AppError("bad_request", "/me requires a user session; API keys have no user");
  const session = await loadSessionUser(actor.userId);
  if (!session) throw new AppError("unauthorized", "Session expired");
  return { user: { id: session.user.id, name: session.user.name, email: session.user.email, role: session.user.role, available: session.user.available }, workspace: session.workspace, permissions: permissionsFor(actor.role) };
});
