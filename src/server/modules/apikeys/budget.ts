import { sql } from "drizzle-orm";
import type { Actor } from "../../auth/actor";
import type { DbOrTx } from "../../db/client";
import { AppError } from "../../lib/errors";

/**
 * Per-key write budget (records written per clock hour), mainly for ai_agent keys.
 *
 * Counted in Postgres inside the write transaction: the upsert row-locks the key's counter for the
 * hour, so concurrent writes on any instance see each other, and a write that rolls back un-counts
 * itself. Keys without a budget never touch the table. Over budget throws a 429 that aborts the write.
 */
export async function consumeWriteBudget(tx: DbOrTx, actor: Actor, n: number) {
  if (!actor.apiKeyId || n <= 0) return;
  const rows = await tx.execute<{ writes: number; budget: number }>(sql`
    insert into api_key_usage (api_key_id, window_start, writes)
    select k.id, date_trunc('hour', now()), ${n} from api_keys k
    where k.id = ${actor.apiKeyId} and k.write_budget_per_hour is not null
    on conflict (api_key_id, window_start) do update set writes = api_key_usage.writes + excluded.writes
    returning writes, (select write_budget_per_hour from api_keys where id = ${actor.apiKeyId}) as budget`);
  const row = rows[0];
  if (!row || row.writes <= row.budget) return;
  const used = row.writes - n;
  const retryAfter = 3600 - (Math.floor(Date.now() / 1000) % 3600);
  const minutes = Math.ceil(retryAfter / 60);
  throw new AppError(
    "rate_limited",
    `Write budget exceeded: ${actor.label} may write ${row.budget} records per hour and has used ${used}; this request needs ${n} more. ` +
      `Try again in ${minutes} minute${minutes === 1 ? "" : "s"}, or ask an admin to raise the key's budget in Settings → API keys.`,
    { retryAfter, budget: row.budget, used, requested: n },
  );
}
