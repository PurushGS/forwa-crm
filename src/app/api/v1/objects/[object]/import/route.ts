import { z } from "zod";
import { readJson, result, searchParams, withApi } from "@/server/http/handler";
import { AppError } from "@/server/lib/errors";
import { fetchSheet, importOptionsSchema, runImport, type ImportSource } from "@/server/modules/imports/service";

export const maxDuration = 300;

const sheetSchema = importOptionsSchema.extend({ sheetUrl: z.url() });
const parseMapping = (raw: FormDataEntryValue | string | null) => (raw ? (JSON.parse(String(raw)) as Record<string, string>) : {});

/**
 * Three ways in:
 *  - multipart/form-data: file, mode, mapping (JSON)
 *  - text/csv raw body (true streaming for very large files): ?mode=&mapping=
 *  - application/json: { sheetUrl, mode, mapping } for Google Sheets
 */
export const POST = withApi<{ object: string }>(
  async ({ actor, req, params }) => {
    const type = req.headers.get("content-type") ?? "";
    let source: ImportSource;
    let options: z.input<typeof importOptionsSchema>;

    if (type.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new AppError("bad_request", "Missing 'file' field");
      source = { kind: "csv", fileName: file.name, body: file.stream() };
      options = { mode: (form.get("mode") as "upsert" | "create" | null) ?? undefined, mapping: parseMapping(form.get("mapping")) };
    } else if (type.includes("application/json")) {
      const body = sheetSchema.parse(await readJson(req));
      source = await fetchSheet(body.sheetUrl);
      options = body;
    } else if (type.includes("text/csv") || type.includes("text/plain")) {
      if (!req.body) throw new AppError("bad_request", "Empty body");
      const sp = searchParams(req);
      source = { kind: "csv", fileName: sp.get("fileName"), body: req.body };
      options = { mode: (sp.get("mode") as "upsert" | "create" | null) ?? undefined, mapping: parseMapping(sp.get("mapping")) };
    } else {
      throw new AppError("bad_request", "Send multipart/form-data, text/csv, or JSON with sheetUrl");
    }
    return result(await runImport(actor, params.object, source, options), { status: 201 });
  },
  { permission: "records.import" },
);
