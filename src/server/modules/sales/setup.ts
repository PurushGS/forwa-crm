import { sql } from "drizzle-orm";
import { registerSystemFields, registerUpgradeStep } from "../setup/default-schema";
import { F, LEAD_FIELDS } from "./fields";

registerSystemFields("sales_flow", "lead", LEAD_FIELDS);

/**
 * F9: `follow_up_date` (date) is superseded by `next_follow_up_at` (datetime). Existing values are
 * copied as 10:00 IST that day (a date-only follow-up means "sometime that working day"), unless the
 * record already has a next_follow_up_at. The old field is kept with its data, marked deprecated and
 * hidden from tables and forms; nothing is deleted. The copy is a data migration, so it writes no
 * audit entries and leaves updated_at alone. Idempotent: it only runs while the old field isn't yet
 * deprecated, so later upgrades cost one metadata query.
 */
registerUpgradeStep({
  name: "sales_flow.migrate_follow_up_date",
  async run(tx, workspaceId) {
    const legacy = await tx.execute<{ field_id: string; object_id: string }>(sql`
      select f.id as field_id, f.object_id from fields f join objects o on o.id = f.object_id
      where f.workspace_id = ${workspaceId} and o.key = 'lead' and f.key = ${F.legacyFollowUp} and f.type = 'date'
        and coalesce((f.config->>'deprecated')::boolean, false) = false
        and exists (select 1 from fields n where n.object_id = f.object_id and n.key = ${F.nextFollowUpAt})`);
    const target = legacy[0];
    if (!target) return;
    await tx.execute(sql`
      update records set data = data || jsonb_build_object(${F.nextFollowUpAt}::text,
        to_char(((data->>${F.legacyFollowUp})::date + time '10:00') at time zone 'Asia/Kolkata' at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
      where object_id = ${target.object_id} and data->>${F.legacyFollowUp} ~ ${"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"}
        and coalesce(data->>${F.nextFollowUpAt}, '') = ''`);
    await tx.execute(sql`
      update fields set config = config || '{"deprecated": true}'::jsonb, show_in_table = false,
        label = case when label like '%(old)' then label else label || ' (old)' end
      where id = ${target.field_id}`);
  },
});
