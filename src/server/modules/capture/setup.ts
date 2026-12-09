/** F12/F13 lead system fields and the F14 search_digits backfill. */
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../../db/client";
import { fields, objects } from "../../db/schema";
import type { FieldInput } from "../metadata/service";
import { registerSystemFields, registerUpgradeStep } from "../setup/default-schema";
import { ATTRIBUTES, first, last, type Attribute } from "./attribution";
import { ENQUIRY_COUNT, LAST_ENQUIRY_AT } from "./record-hooks";

const LABEL: Record<Attribute, string> = {
  utm_source: "UTM source",
  utm_medium: "UTM medium",
  utm_campaign: "UTM campaign",
  utm_content: "UTM content",
  utm_term: "UTM term",
  landing_page: "landing page",
  touch_source: "touch source",
};
const typeOf = (a: Attribute): FieldInput["type"] => (a === "landing_page" ? "url" : "text");

registerSystemFields("capture", "lead", [
  ...ATTRIBUTES.map((a): FieldInput => ({ key: first(a), label: `First ${LABEL[a]}`, type: typeOf(a), showInTable: false })),
  ...ATTRIBUTES.map((a): FieldInput => ({ key: last(a), label: `Last ${LABEL[a]}`, type: typeOf(a), showInTable: false })),
  { key: ENQUIRY_COUNT, label: "Enquiries", type: "number", showInTable: false },
  { key: LAST_ENQUIRY_AT, label: "Last enquiry", type: "datetime", showInTable: false },
]);

export const BACKFILL_BATCH = 5000;

/**
 * Fill records.search_digits for rows written before F14, BACKFILL_BATCH rows per statement, walking
 * the primary key so each run reads every row at most once. Idempotent: only null rows are touched.
 */
export async function backfillSearchDigits(tx: Tx, workspaceId: string): Promise<number> {
  const phoneFields = await tx
    .select({ objectId: fields.objectId, key: fields.key })
    .from(fields)
    .innerJoin(objects, eq(objects.id, fields.objectId))
    .where(and(eq(fields.workspaceId, workspaceId), eq(fields.type, "phone")));
  const byObject = new Map<string, string[]>();
  for (const f of phoneFields) byObject.set(f.objectId, [...(byObject.get(f.objectId) ?? []), f.key]);

  let total = 0;
  for (const [objectId, keys] of byObject) {
    // Same output as buildSearchDigits: "<digits>;" per phone, in field order (keys are validated snake_case).
    const digits = sql.join(
      keys.map((k) => sql`nullif(regexp_replace(coalesce(r.data->>${k}, ''), '\\D', '', 'g'), '') || ';'`),
      sql`, `,
    );
    const any = sql.join(keys.map((k) => sql`${k}`), sql`, `);
    let after = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const rows = await tx.execute<{ id: string }>(sql`
        with batch as (
          select id from records
          where workspace_id = ${workspaceId} and object_id = ${objectId} and id > ${after}::uuid
            and search_digits is null and data ?| array[${any}]::text[]
          order by id limit ${BACKFILL_BATCH}
        )
        update records r set search_digits = nullif(concat_ws('', ${digits}), '')
        from batch where r.id = batch.id
        returning r.id`);
      total += rows.length;
      if (rows.length < BACKFILL_BATCH) break;
      after = [...rows].map((r) => r.id).sort().at(-1)!;
    }
  }
  return total;
}

registerUpgradeStep({ name: "capture.backfill_search_digits", run: async (tx, workspaceId) => void (await backfillSearchDigits(tx, workspaceId)) });
