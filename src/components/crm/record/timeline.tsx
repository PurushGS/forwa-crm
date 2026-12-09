"use client";

import { useState } from "react";
import {
  ArrowRight,
  Download,
  FilePen,
  Mail,
  MessageCircle,
  NotebookPen,
  Phone,
  Plus,
  Repeat,
  Trash2,
  UserRound,
  Users,
  Webhook,
  Workflow,
} from "lucide-react";
import { Avatar, Button, Skeleton, Textarea, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { Activity, ActivityType, FieldDef, ObjectDef } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { cn, errorMessage, formatDateTime, timeAgo } from "@/lib/utils";
import { useApp } from "../app-context";
import { FieldValue } from "../fields";

const ICON: Record<ActivityType, React.ComponentType<{ className?: string }>> = {
  created: Plus,
  updated: FilePen,
  stage_changed: Workflow,
  owner_changed: UserRound,
  note: NotebookPen,
  call: Phone,
  email: Mail,
  whatsapp: MessageCircle,
  meeting: Users,
  task: NotebookPen,
  webhook: Webhook,
  imported: Download,
  deleted: Trash2,
  re_enquiry: Repeat,
};

function Change({ field, from, to }: { field: FieldDef | undefined; from: unknown; to: unknown }) {
  if (!field) {
    return (
      <span>
        {String(from ?? "—")} <ArrowRight className="inline size-3 text-fg-subtle" /> {String(to ?? "—")}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="opacity-60 line-through decoration-fg-subtle">
        <FieldValue field={field} value={from} compact />
      </span>
      <ArrowRight className="size-3 text-fg-subtle" />
      <FieldValue field={field} value={to} compact />
    </span>
  );
}

const SOURCE_LABEL: Record<string, string> = { session: "the app", ui: "the app", api_key: "the API", webhook: "a webhook", import: "an import", system: "the system", mcp: "MCP" };
const sourceLabel = (s: unknown) => SOURCE_LABEL[String(s)] ?? String(s);

function Summary({ a, object }: { a: Activity; object: ObjectDef }) {
  const { userById } = useApp();
  const fieldBy = (k: unknown) => object.fields.find((f) => f.key === k);
  const p = a.payload ?? {};
  switch (a.type) {
    case "created":
      return <span>created this {object.label.toLowerCase()}{p.source ? <span className="text-fg-subtle"> via {sourceLabel(p.source)}</span> : null}</span>;
    case "imported":
      return <span>imported this {object.label.toLowerCase()}</span>;
    case "webhook":
      return <span>received a webhook update</span>;
    case "stage_changed": {
      const f = fieldBy(p.field);
      return (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          moved {f?.label.toLowerCase() ?? "stage"} <Change field={f} from={p.from} to={p.to} />
        </span>
      );
    }
    case "owner_changed":
      return (
        <span>
          changed owner from <b className="font-medium">{userById(p.from as string)?.name ?? "Unassigned"}</b> to{" "}
          <b className="font-medium">{userById(p.to as string)?.name ?? "Unassigned"}</b>
        </span>
      );
    case "updated": {
      const changes = (p.changes ?? {}) as Record<string, { from: unknown; to: unknown }>;
      const keys = Object.keys(changes);
      return (
        <div>
          <span>
            updated {keys.length} field{keys.length === 1 ? "" : "s"}
          </span>
          <ul className="mt-1.5 space-y-1 rounded-lg border border-border bg-bg px-3 py-2 text-[12.5px]">
            {keys.map((k) => (
              <li key={k} className="grid grid-cols-[7rem_1fr] gap-2">
                <span className="truncate text-fg-muted">{fieldBy(k)?.label ?? k}</span>
                <Change field={fieldBy(k)} from={changes[k]?.from} to={changes[k]?.to} />
              </li>
            ))}
          </ul>
        </div>
      );
    }
    case "deleted":
      return <span>deleted this record</span>;
    case "re_enquiry": {
      const utm = Object.entries((p.utm ?? {}) as Record<string, unknown>).filter(([, v]) => v != null);
      return (
        <div>
          <span>
            enquired again via <b className="font-medium">{String(p.via ?? sourceLabel(p.source))}</b>
            {typeof p.enquiryCount === "number" && <span className="text-fg-subtle"> · enquiry #{p.enquiryCount}</span>}
          </span>
          {utm.length > 0 && (
            <ul className="mt-1.5 space-y-1 rounded-lg border border-border bg-bg px-3 py-2 text-[12.5px]">
              {utm.map(([k, v]) => (
                <li key={k} className="grid grid-cols-[7rem_1fr] gap-2">
                  <span className="truncate text-fg-muted">{k.replace(/_/g, " ").replace(/^utm/, "UTM")}</span>
                  <span className="truncate">{String(v)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      );
    }
    default:
      return <span>logged {a.type === "note" ? "a note" : a.type === "call" ? "a call" : `a${/^[aeiou]/.test(a.type) ? "n" : ""} ${a.type}`}</span>;
  }
}

function Composer({ object, recordId, onAdded }: { object: ObjectDef; recordId: string; onAdded: () => void }) {
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    if (!body.trim()) return;
    setSaving(true);
    try {
      await api.records.addActivity(object.key, recordId, { type: "note", body: body.trim() });
      setBody("");
      onAdded();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="rounded-xl border border-border bg-surface focus-within:border-accent focus-within:ring-3 focus-within:ring-[var(--ring)]">
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Add a note… what happened on the call, next steps, context for the team"
        className="min-h-16 resize-none border-0 bg-transparent focus:ring-0"
      />
      <div className="flex items-center justify-between px-2.5 pb-2">
        <span className="text-[11px] text-fg-subtle">⌘ Enter to save</span>
        <Button size="sm" variant="primary" onClick={submit} loading={saving} disabled={!body.trim()}>
          Add note
        </Button>
      </div>
    </div>
  );
}

const FILTERS = [
  { value: "all", label: "All" },
  { value: "notes", label: "Notes" },
  { value: "audit", label: "Changes" },
] as const;

export function Timeline({ object, recordId, canWrite }: { object: ObjectDef; recordId: string; canWrite: boolean }) {
  const key = `activities:${object.key}:${recordId}`;
  const { data, loading, reload } = useApi(key, () => api.records.activities(object.key, recordId).then((r) => r.data));
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");
  const conversational: ActivityType[] = ["note", "call", "email", "whatsapp", "meeting"];
  const items = (data ?? []).filter((a) => (filter === "all" ? true : filter === "notes" ? conversational.includes(a.type) : !conversational.includes(a.type)));

  return (
    <div className="space-y-4">
      {canWrite && <Composer object={object} recordId={recordId} onAdded={reload} />}
      <div className="flex items-center gap-1">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            onClick={() => setFilter(f.value)}
            className={cn("h-7 rounded-md px-2.5 text-[12.5px] font-medium", filter === f.value ? "bg-surface-2 text-fg" : "text-fg-muted hover:text-fg")}
          >
            {f.label}
          </button>
        ))}
      </div>
      {loading && (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      )}
      {data && items.length === 0 && <div className="py-8 text-center text-[13px] text-fg-subtle">Nothing here yet.</div>}
      <ol className="relative">
        {items.map((a, i) => {
          const Icon = ICON[a.type] ?? FilePen;
          const isNote = conversational.includes(a.type);
          return (
            <li key={a.id} className="relative flex gap-3 pb-5">
              {i < items.length - 1 && <span className="absolute top-7 bottom-0 left-[13px] w-px bg-border" />}
              <span
                className={cn(
                  "relative z-[1] flex size-[27px] shrink-0 items-center justify-center rounded-full border",
                  isNote ? "border-accent/30 bg-accent-soft text-accent" : "border-border bg-surface text-fg-muted",
                )}
              >
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-baseline gap-x-1.5 text-[13px]">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {a.actorLabel && <Avatar name={a.actorLabel} size="xs" />}
                    {a.actorLabel ?? "System"}
                  </span>
                  <span className="text-fg-muted">
                    <Summary a={a} object={object} />
                  </span>
                  <span className="ml-auto text-[12px] text-fg-subtle" title={formatDateTime(a.createdAt)}>
                    {timeAgo(a.createdAt)}
                  </span>
                </div>
                {a.body && <div className="mt-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap">{a.body}</div>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
