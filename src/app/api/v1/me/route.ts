import { permissionsOf } from "@/server/auth/policy";
import { withApi } from "@/server/http/handler";
import { AppError } from "@/server/lib/errors";
import { scopeOf } from "@/server/modules/access/service";
import { loadSessionUser } from "@/server/modules/users/service";

export const GET = withApi(async ({ actor }) => {
  if (!actor.userId) throw new AppError("bad_request", "/me requires a user session; API keys have no user");
  const session = await loadSessionUser(actor.userId);
  if (!session) throw new AppError("unauthorized", "Session expired");
  const u = session.user;
  return { user: { id: u.id, name: u.name, email: u.email, role: u.role, teamId: u.teamId }, workspace: session.workspace, permissions: permissionsOf(actor), scope: await scopeOf(actor) };
});
