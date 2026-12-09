"use client";

import { Download, KeyRound, ShieldCheck } from "lucide-react";
import { Badge, EmptyState, Skeleton, type Tone } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { AuditEvent, ExportLog } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { formatDateTime, formatNumber, timeAgo } from "@/lib/utils";
import { useApp } from "../app-context";

const STATUS_TONE: Record<ExportLog["status"], Tone> = { started: "amber", completed: "green", cancelled: "slate", failed: "red" };

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function describeQuery(q: ExportLog["query"]) {
  const parts: string[] = [];
  if (q.viewId) parts.push("saved view");
  if (q.q) parts.push(`search “${q.q}”`);
  for (const f of q.filters ?? []) parts.push(`${f.field} ${f.op}${f.value === undefined ? "" : ` ${Array.isArray(f.value) ? f.value.join(", ") : String(f.value)}`}`);
  return parts.length ? parts.join(" · ") : "all records";
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="border-b border-border px-4 py-3">
        <div className="text-[13px] font-semibold">{title}</div>
        <div className="text-[12px] text-fg-muted">{description}</div>
      </div>
      {children}
    </section>
  );
}

const EVENT_ICON: Record<AuditEvent["type"], React.ComponentType<{ className?: string }>> = { export: Download, "api_key.created": KeyRound, "api_key.revoked": KeyRound };

export function AuditSettings() {
  const { objects } = useApp();
  const exportsQ = useApi("audit:exports", () => api.audit.exports({ limit: 100 }).then((r) => r.data));
  const eventsQ = useApi("audit:events", () => api.audit.events({ limit: 50 }).then((r) => r.data));
  const label = (key: string) => objects.find((o) => o.key === key)?.pluralLabel ?? key;

  return (
    <div className="space-y-5">
      <Section title="Exports" description="Every CSV export: who ran it, what they filtered, how many rows left the CRM.">
        {exportsQ.loading && <Skeleton className="m-4 h-10" />}
        {exportsQ.data && exportsQ.data.length === 0 && <EmptyState icon={<Download className="size-5" />} title="No exports yet" />}
        {!!exportsQ.data?.length && (
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead className="text-left text-[11.5px] text-fg-muted">
                <tr className="border-b border-border">
                  <th className="px-4 py-2 font-medium">Who</th>
                  <th className="px-2 py-2 font-medium">What</th>
                  <th className="px-2 py-2 text-right font-medium">Rows</th>
                  <th className="px-2 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 text-right font-medium">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {exportsQ.data.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-2 align-top">
                      <div className="font-medium">{e.actorLabel}</div>
                      <div className="text-[11.5px] text-fg-subtle">{e.via === "api_key" ? "API key" : e.via === "session" ? "App" : e.via}</div>
                    </td>
                    <td className="max-w-72 px-2 py-2 align-top">
                      <div>{label(e.objectKey)}</div>
                      <div className="truncate text-[11.5px] text-fg-subtle" title={describeQuery(e.query)}>
                        {describeQuery(e.query)}
                      </div>
                    </td>
                    <td className="px-2 py-2 text-right align-top tabular-nums">
                      <div>{formatNumber(e.rowCount)}</div>
                      <div className="text-[11.5px] text-fg-subtle">{formatBytes(e.bytes)}</div>
                    </td>
                    <td className="px-2 py-2 align-top">
                      <Badge tone={STATUS_TONE[e.status]} className="capitalize">
                        {e.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2 text-right align-top whitespace-nowrap text-fg-muted" title={formatDateTime(e.startedAt)}>
                      {timeAgo(e.startedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Activity" description="Exports and API key changes, newest first.">
        {eventsQ.loading && <Skeleton className="m-4 h-10" />}
        {eventsQ.data && eventsQ.data.length === 0 && <EmptyState icon={<ShieldCheck className="size-5" />} title="Nothing yet" />}
        <ul className="divide-y divide-border">
          {(eventsQ.data ?? []).map((ev) => {
            const Icon = EVENT_ICON[ev.type] ?? ShieldCheck;
            return (
              <li key={`${ev.type}:${ev.refId}`} className="flex items-center gap-3 px-4 py-2 text-[12.5px]">
                <Icon className="size-3.5 shrink-0 text-fg-subtle" />
                <span className="min-w-0 flex-1 truncate">
                  {ev.actorLabel && <span className="font-medium">{ev.actorLabel} · </span>}
                  {ev.summary}
                </span>
                <span className="text-fg-subtle" title={formatDateTime(ev.at)}>
                  {timeAgo(ev.at)}
                </span>
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}
