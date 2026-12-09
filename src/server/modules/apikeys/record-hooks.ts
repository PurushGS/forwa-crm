import { registerRecordHook } from "../records/hooks";
import { consumeWriteBudget } from "./budget";

// Runs last, so rows other hooks rejected are not counted against the key.
registerRecordHook({
  name: "apikeys.write_budget",
  order: 1000,
  beforeCreate: (ctx, rows) => consumeWriteBudget(ctx.tx, ctx.actor, rows.length),
  beforeUpdate: (ctx, rows) => consumeWriteBudget(ctx.tx, ctx.actor, rows.length),
});
