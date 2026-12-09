import { registerUpgradeStep } from "../setup/default-schema";
import { seedDefaultRoles } from "./service";

// New workspaces (provisionWorkspace) and existing ones (`pnpm db:upgrade`) get the built-in roles.
registerUpgradeStep({ name: "access.default_roles", run: (tx, workspaceId) => seedDefaultRoles(tx, workspaceId) });
