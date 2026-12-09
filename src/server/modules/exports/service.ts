import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import Papa from "papaparse";
import type { Actor } from "../../auth/actor";
import { assertCan } from "../../auth/policy";
import { pg } from "../../db/client";
import { finishExportLog, startExportLog } from "../audit/service";
import { getObject } from "../metadata/service";
import { buildOrder, buildWhere } from "../records/filters";
import { resolveListQuery, type ListParams } from "../records/service";

const dialect = new PgDialect();
const CURSOR_BATCH = 1000;

const FORMULA_START = /^[=+\-@\t\r]/;
// Plain numbers ("-12.5", "+919876543210") can't run as formulas; leave them intact so they round-trip.
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

/** Spreadsheet formula injection: prefix `'` so Excel/Sheets show the text instead of evaluating it. */
export const neutralizeFormula = (s: string) => (FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s);

const cell = (v: unknown) => neutralizeFormula(v == null ? "" : Array.isArray(v) ? v.join(";") : typeof v === "object" ? JSON.stringify(v) : String(v));

/**
 * Stream a CSV of every matching record through a server-side cursor: constant memory,
 * first bytes immediately, works for millions of rows. Every export is audited in export_logs: the
 * row is written before the first byte and finalized from the stream's close, cancel or error path.
 */
export async function exportCsv(actor: Actor, objectKey: string, params: ListParams): Promise<{ filename: string; stream: ReadableStream<Uint8Array> }> {
  assertCan(actor, "records.export");
  const obj = await getObject(actor.workspaceId, objectKey);
  const query = await resolveListQuery(actor, params);
  const where = buildWhere(actor, obj, query); // validates filters before the stream starts
  const { sql: text, params: values } = dialect.sqlToQuery(sql`
    select r.id, r.data, u.email as owner_email, r.created_at, r.updated_at, r.source
    from records r left join users u on u.id = r.owner_id
    where ${where} order by ${buildOrder(obj, query.sort)}`);

  const fields = obj.fields;
  const header = ["id", ...fields.map((f) => f.key), "owner_email", "created_at", "updated_at", "source"];
  const encoder = new TextEncoder();
  type Row = { id: string; data: Record<string, unknown>; owner_email: string | null; created_at: Date | string; updated_at: Date | string; source: string };
  // Unsafe (untyped) queries return timestamps as text.
  const iso = (d: Date | string) => new Date(d).toISOString();

  const logId = await startExportLog(actor, obj.key, { q: params.q ?? null, filters: params.filters ?? [], viewId: params.viewId ?? null, sort: params.sort ?? null });
  let rowCount = 0;
  let bytes = 0;
  let finished = false;
  let cancelled = false;
  const finish = async (status: "completed" | "cancelled" | "failed") => {
    if (finished) return;
    finished = true;
    await finishExportLog(logId, actor, { status, rowCount, bytes }).catch((e) => console.error("[export] audit log update failed", e));
  };
  const chunk = (text: string) => {
    const bytesOut = encoder.encode(text);
    bytes += bytesOut.byteLength;
    return bytesOut;
  };

  // Pull-based: the next cursor batch is fetched only when the consumer has drained the queue, so a
  // paused or slow client stops the DB reads instead of buffering the whole result in memory.
  let rows: AsyncIterator<Row[]> | undefined;
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controller.enqueue(chunk(Papa.unparse([header]) + "\r\n"));
      },
      async pull(controller) {
        try {
          rows ??= pg.unsafe<Row[]>(text, values as never[]).cursor(CURSOR_BATCH)[Symbol.asyncIterator]();
          const next = await rows.next();
          if (cancelled) return; // a batch that lands after cancel() was never sent
          if (next.done) {
            await finish("completed");
            return controller.close();
          }
          const lines = next.value.map((r) => [cell(r.id), ...fields.map((f) => cell(r.data[f.key])), cell(r.owner_email), iso(r.created_at), iso(r.updated_at), cell(r.source)]);
          controller.enqueue(chunk(Papa.unparse(lines, { header: false }) + "\r\n"));
          rowCount += lines.length;
        } catch (e) {
          if (cancelled) return;
          await finish("failed");
          throw e;
        }
      },
      async cancel() {
        cancelled = true;
        await rows?.return?.(); // closes the cursor and releases the connection
        await finish("cancelled");
      },
    },
    { highWaterMark: 1 },
  );
  const stamp = new Date().toISOString().slice(0, 10);
  return { filename: `${obj.key}-export-${stamp}.csv`, stream };
}
