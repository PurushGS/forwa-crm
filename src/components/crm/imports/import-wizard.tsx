"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Papa from "papaparse";
import { ArrowRight, CheckCircle2, FileSpreadsheet, Link2, UploadCloud } from "lucide-react";
import { Badge, Button, Card, Field, Input, Select, Segmented, Spinner, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { ImportJob, ObjectDef } from "@/lib/types";
import { invalidate } from "@/lib/use-api";
import { cn, errorMessage, formatNumber } from "@/lib/utils";
import { useApp } from "../app-context";
import { autoMap, OWNER_TARGET, sheetCsvUrl } from "./mapping";

type Source = { kind: "csv"; file: File } | { kind: "sheet"; url: string };
type Preview = { headers: string[]; rows: Record<string, string>[] } | null;

function parsePreview(input: File | string): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(input as File, {
      header: true,
      preview: 5,
      skipEmptyLines: true,
      complete: (res) => resolve({ headers: res.meta.fields ?? [], rows: res.data }),
      error: (err: Error) => reject(err),
    });
  });
}

function Step({ n, title, active, done }: { n: number; title: string; active: boolean; done: boolean }) {
  return (
    <div className={cn("flex items-center gap-2 text-[13px]", active ? "font-medium text-fg" : "text-fg-subtle")}>
      <span
        className={cn(
          "flex size-5 items-center justify-center rounded-full text-[11px] font-semibold",
          done ? "bg-accent text-accent-fg" : active ? "border border-accent text-accent" : "border border-border",
        )}
      >
        {done ? "✓" : n}
      </span>
      {title}
    </div>
  );
}

export function ImportWizard({ initialObject }: { initialObject?: string }) {
  const { objects, objectByKey } = useApp();
  const [chosen, setChosen] = useState(initialObject ?? "");
  const objectKey = objectByKey(chosen) ? chosen : (objects[0]?.key ?? "");
  const setObjectKey = setChosen;
  const object = objectByKey(objectKey) as ObjectDef | undefined;
  const [tab, setTab] = useState<"csv" | "sheet">("csv");
  const [sheetUrl, setSheetUrl] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<"upsert" | "create">("upsert");
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [running, setRunning] = useState(false);
  const [job, setJob] = useState<ImportJob | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const step = job ? 3 : source ? 2 : 1;

  // Poll while the server reports the job as still running.
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const t = setInterval(async () => {
      const res = await api.imports.get(job.id).catch(() => null);
      if (res) setJob(res.data);
    }, 1000);
    return () => clearInterval(t);
  }, [job]);

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/\.(csv|txt)$/i.test(file.name) && file.type !== "text/csv") {
      toast.error("Please choose a .csv file. In Google Sheets or Excel: File → Download → CSV.");
      return;
    }
    setLoadingPreview(true);
    try {
      const p = await parsePreview(file);
      if (!p.headers.length) throw new Error("The file has no header row");
      setSource({ kind: "csv", file });
      setPreview(p);
      if (object) setMapping(autoMap(object, p.headers));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setLoadingPreview(false);
    }
  };

  const pickSheet = async () => {
    const csvUrl = sheetCsvUrl(sheetUrl);
    if (!csvUrl) {
      toast.error("That doesn't look like a Google Sheets link");
      return;
    }
    setLoadingPreview(true);
    // Preview needs the sheet to allow browser reads; if it doesn't, the server still imports with automatic header matching.
    try {
      const res = await fetch(csvUrl);
      if (!res.ok) throw new Error();
      const p = await parsePreview(await res.text());
      setPreview(p.headers.length ? p : null);
      if (object) setMapping(autoMap(object, p.headers));
    } catch {
      setPreview(null);
    }
    setSource({ kind: "sheet", url: sheetUrl });
    setLoadingPreview(false);
  };

  const run = async () => {
    if (!object || !source) return;
    setRunning(true);
    try {
      const explicit = preview ? mapping : {};
      const res =
        source.kind === "csv"
          ? await api.imports.uploadCsv(object.key, source.file, mode, explicit)
          : await api.imports.fromSheet(object.key, source.url, mode, explicit);
      setJob(res.data);
      invalidate(`records:${object.key}`);
      invalidate("imports");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRunning(false);
    }
  };

  const reset = () => {
    setSource(null);
    setPreview(null);
    setJob(null);
    setSheetUrl("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const mappedCount = Object.values(mapping).filter(Boolean).length;
  const uniqueMapped = object?.fields.filter((f) => f.isUnique && Object.values(mapping).includes(f.key)) ?? [];

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-5 border-b border-border px-5 py-3">
        <Step n={1} title="Choose data" active={step === 1} done={step > 1} />
        <ArrowRight className="size-3.5 text-fg-subtle" />
        <Step n={2} title="Match columns" active={step === 2} done={step > 2} />
        <ArrowRight className="size-3.5 text-fg-subtle" />
        <Step n={3} title="Done" active={step === 3} done={job?.status === "completed"} />
      </div>

      {step === 1 && (
        <div className="space-y-5 p-5">
          <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
            <Field label="Import into">
              <Select value={objectKey} onChange={(e) => setObjectKey(e.target.value)}>
                {objects.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.pluralLabel}
                  </option>
                ))}
              </Select>
            </Field>
            <div>
              <div className="mb-1 text-xs font-medium text-fg-muted">Source</div>
              <Segmented
                value={tab}
                onChange={setTab}
                items={[
                  { value: "csv", label: <><FileSpreadsheet className="size-3.5" /> CSV file</> },
                  { value: "sheet", label: <><Link2 className="size-3.5" /> Google Sheet</> },
                ]}
              />
            </div>
          </div>

          {tab === "csv" ? (
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                pickFile(e.dataTransfer.files[0]);
              }}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors",
                dragOver ? "border-accent bg-accent-soft" : "border-border hover:border-border-strong hover:bg-hover/50",
              )}
            >
              {loadingPreview ? <Spinner className="size-6" /> : <UploadCloud className="size-7 text-fg-subtle" />}
              <div className="mt-3 text-[14px] font-medium">Drop a CSV here, or click to browse</div>
              <div className="mt-1 text-[13px] text-fg-muted">Large files are streamed — hundreds of thousands of rows are fine.</div>
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => pickFile(e.target.files?.[0])} />
            </label>
          ) : (
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input value={sheetUrl} onChange={(e) => setSheetUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=0" />
                <Button variant="primary" onClick={pickSheet} loading={loadingPreview} disabled={!sheetUrl.trim()}>
                  Continue
                </Button>
              </div>
              <p className="text-[12.5px] text-fg-muted">
                Share the sheet as <b className="font-medium">Anyone with the link → Viewer</b>. The tab in the link (gid) is the one imported. To keep it syncing
                continuously, use an inbound webhook from Apps Script instead (Settings → Webhooks).
              </p>
            </div>
          )}
        </div>
      )}

      {step === 2 && object && (
        <div className="p-5">
          <div className="mb-4 flex flex-wrap items-center gap-2 text-[13px]">
            <span className="text-fg-muted">Importing</span>
            <Badge>{source?.kind === "csv" ? source.file.name : "Google Sheet"}</Badge>
            <span className="text-fg-muted">into</span>
            <Badge tone="teal">{object.pluralLabel}</Badge>
            <button onClick={reset} className="ml-auto text-[12.5px] text-fg-muted hover:text-fg">
              Change source
            </button>
          </div>

          {preview ? (
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full text-[13px]">
                <thead className="bg-bg text-left text-[12px] text-fg-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">Column in file</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Sample</th>
                    <th className="px-4 py-2 font-medium">Maps to</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.headers.map((h) => (
                    <tr key={h} className="border-t border-border">
                      <td className="px-4 py-2 font-medium">{h}</td>
                      <td className="hidden max-w-64 truncate px-4 py-2 text-fg-muted md:table-cell">
                        {preview.rows
                          .map((r) => r[h])
                          .filter(Boolean)
                          .slice(0, 2)
                          .join(" · ") || <span className="text-fg-subtle">empty</span>}
                      </td>
                      <td className="w-60 px-4 py-1.5">
                        <Select
                          value={mapping[h] ?? ""}
                          onChange={(e) => setMapping((m) => ({ ...m, [h]: e.target.value }))}
                          className={cn(!mapping[h] && "opacity-60")}
                        >
                          <option value="">Don&apos;t import</option>
                          <option value={OWNER_TARGET}>Owner (email or name)</option>
                          {[...object.fields]
                            .sort((a, b) => a.position - b.position)
                            .map((f) => (
                              <option key={f.key} value={f.key}>
                                {f.label}
                                {f.isUnique ? " · unique" : ""}
                              </option>
                            ))}
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-bg px-4 py-3 text-[13px] text-fg-muted">
              We couldn&apos;t preview this sheet from the browser, so columns will be matched automatically by header name (e.g. “Email”, “Phone”, “Stage”, “Owner”).
            </div>
          )}

          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {(
              [
                {
                  value: "upsert",
                  title: "Create and update",
                  body: uniqueMapped.length
                    ? `Rows matching an existing ${uniqueMapped.map((f) => f.label.toLowerCase()).join(" or ")} update that record — no duplicates.`
                    : "Matches existing records on unique fields (e.g. email, phone) — no duplicates.",
                },
                { value: "create", title: "Create only", body: "Every row becomes a new record. Rows that clash with a unique field fail." },
              ] as const
            ).map((m) => (
              <button
                key={m.value}
                onClick={() => setMode(m.value)}
                className={cn(
                  "rounded-xl border p-3.5 text-left transition-colors",
                  mode === m.value ? "border-accent bg-accent-soft/60 ring-1 ring-accent" : "border-border hover:border-border-strong",
                )}
              >
                <div className="text-[13px] font-medium">{m.title}</div>
                <div className="mt-0.5 text-[12.5px] text-fg-muted">{m.body}</div>
              </button>
            ))}
          </div>

          <div className="mt-5 flex items-center justify-between gap-3">
            <span className="text-[12.5px] text-fg-muted">{preview ? `${mappedCount} of ${preview.headers.length} columns will be imported` : ""}</span>
            <Button variant="primary" onClick={run} loading={running} disabled={!!preview && mappedCount === 0}>
              Start import
            </Button>
          </div>
        </div>
      )}

      {step === 3 && job && (
        <div className="p-5">
          <div className="flex items-center gap-3">
            {job.status === "running" ? <Spinner className="size-5" /> : job.status === "completed" ? <CheckCircle2 className="size-5 text-success" /> : null}
            <div className="text-[15px] font-semibold">
              {job.status === "running" ? "Importing…" : job.status === "completed" ? "Import complete" : "Import failed"}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Rows", job.total],
              ["Created", job.created],
              ["Updated", job.updated],
              ["Failed", job.failed],
            ].map(([label, n]) => (
              <div key={label} className="rounded-xl border border-border px-4 py-3">
                <div className="text-[12px] text-fg-muted">{label}</div>
                <div className={cn("mt-0.5 text-xl font-semibold tabular-nums", label === "Failed" && Number(n) > 0 && "text-danger")}>{formatNumber(Number(n))}</div>
              </div>
            ))}
          </div>
          {job.errors.length > 0 && (
            <div className="mt-4 overflow-hidden rounded-xl border border-border">
              <div className="border-b border-border bg-bg px-4 py-2 text-[12px] font-medium text-fg-muted">
                Row errors {job.errors.length < job.failed ? `(first ${job.errors.length})` : ""}
              </div>
              <div className="scrollbar-thin max-h-64 overflow-y-auto">
                {job.errors.map((e, i) => (
                  <div key={i} className="grid grid-cols-[5rem_1fr] gap-3 border-b border-border px-4 py-1.5 text-[13px] last:border-0">
                    <span className="text-fg-muted tabular-nums">Row {e.row}</span>
                    <span>{e.error}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="mt-5 flex gap-2">
            {object && (
              <Link href={`/o/${object.key}`}>
                <Button variant="primary">View {object.pluralLabel.toLowerCase()}</Button>
              </Link>
            )}
            <Button onClick={reset}>Import another</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
