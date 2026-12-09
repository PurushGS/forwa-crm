"use client";

import { useState } from "react";
import { Plus, ShieldCheck } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, Field, Input, Select, Skeleton, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import { PERMISSIONS, type Permission, type RecordScope, type RoleDef } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { errorMessage } from "@/lib/utils";

const PERMISSION_LABELS: Record<Permission, string> = {
  "records.write": "Create and edit records",
  "records.delete": "Delete records",
  "records.import": "Import CSV / Google Sheets",
  "records.export": "Export records",
  "records.reassign": "Reassign owners (within scope)",
  "schema.manage": "Manage objects and fields",
  "users.manage": "Manage users, teams and roles",
  "integrations.manage": "API keys and webhooks",
  "views.manage_shared": "Shared, assigned and locked views",
  "audit.read": "Read the audit log",
};

export const SCOPE_LABELS: Record<RecordScope, string> = {
  own: "Own records only",
  team: "Own + team's records",
  all: "All records",
};

type Draft = { key: string; name: string; permissions: Permission[]; recordScope: RecordScope };

export function RolesSettings() {
  const { data, loading, reload } = useApi("roles", () => api.roles.list().then((r) => r.data));
  const [editing, setEditing] = useState<{ draft: Draft; isNew: boolean; isSystem: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const open = (r?: RoleDef) =>
    setEditing(
      r
        ? { draft: { key: r.key, name: r.name, permissions: r.permissions, recordScope: r.recordScope }, isNew: false, isSystem: r.isSystem }
        : { draft: { key: "", name: "", permissions: ["records.write"], recordScope: "own" }, isNew: true, isSystem: false },
    );

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const { draft, isNew } = editing;
    setSaving(true);
    try {
      if (isNew) await api.roles.create(draft);
      else await api.roles.update(draft.key, draft.key === "admin" ? { name: draft.name } : { name: draft.name, permissions: draft.permissions, recordScope: draft.recordScope });
      toast.success(`Saved “${draft.name}”`);
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    try {
      await api.roles.remove(editing.draft.key);
      toast.success("Role deleted");
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const set = (patch: Partial<Draft>) => setEditing((s) => (s ? { ...s, draft: { ...s.draft, ...patch } } : s));
  const toggle = (p: Permission, on: boolean) => editing && set({ permissions: on ? [...editing.draft.permissions, p] : editing.draft.permissions.filter((x) => x !== p) });
  const locked = editing?.draft.key === "admin";

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div>
          <div className="text-[13px] font-semibold">Roles</div>
          <div className="text-[12px] text-fg-muted">What each role can do, and which records it sees. Changes apply on the next request.</div>
        </div>
        <Button size="sm" variant="primary" onClick={() => open()}>
          <Plus className="size-3.5" /> New role
        </Button>
      </div>
      {loading && <Skeleton className="m-4 h-10" />}
      <ul className="divide-y divide-border">
        {(data ?? []).map((r) => (
          <li key={r.key}>
            <button className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-hover" onClick={() => open(r)}>
              <ShieldCheck className="size-4 text-fg-subtle" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  {r.name} <code className="font-mono text-[11px] text-fg-subtle">{r.key}</code>
                  {r.isSystem && <Badge>built-in</Badge>}
                </div>
                <div className="mt-0.5 truncate text-[12px] text-fg-muted">
                  {SCOPE_LABELS[r.recordScope]} · {r.permissions.length ? r.permissions.join(", ") : "read-only"}
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>

      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.isNew ? "New role" : `Edit “${editing?.draft.name}”`}
        footer={
          <>
            {editing && !editing.isNew && !editing.isSystem && (
              <Button variant="ghost" className="mr-auto text-danger" onClick={remove}>
                Delete
              </Button>
            )}
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="role-form" loading={saving} disabled={!editing?.draft.name.trim() || !editing?.draft.key}>
              Save
            </Button>
          </>
        }
      >
        {editing && (
          <form id="role-form" onSubmit={save} className="space-y-3">
            <Field label="Name">
              <Input autoFocus value={editing.draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Senior counsellor" />
            </Field>
            {editing.isNew && (
              <Field label="Key" hint="lowercase, used by the API">
                <Input value={editing.draft.key} onChange={(e) => set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} placeholder="senior_counsellor" />
              </Field>
            )}
            <Field label="Sees" hint={locked ? "The admin role always sees everything" : undefined}>
              <Select value={editing.draft.recordScope} disabled={locked} onChange={(e) => set({ recordScope: e.target.value as RecordScope })}>
                {(Object.keys(SCOPE_LABELS) as RecordScope[]).map((s) => (
                  <option key={s} value={s}>
                    {SCOPE_LABELS[s]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Can">
              <div className="grid gap-1.5 sm:grid-cols-2">
                {PERMISSIONS.map((p) => (
                  <label key={p} className="flex items-center gap-2 text-[13px]">
                    <Checkbox checked={editing.draft.permissions.includes(p)} disabled={locked} onChange={(e) => toggle(p, e.target.checked)} />
                    {PERMISSION_LABELS[p]}
                  </label>
                ))}
              </div>
            </Field>
          </form>
        )}
      </Dialog>
    </section>
  );
}
