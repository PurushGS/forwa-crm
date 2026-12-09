"use client";

import { useState } from "react";
import { Lock, Save } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, Field, Input, Select, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { ListMeta, ViewFilter, ViewSort } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { errorMessage } from "@/lib/utils";
import { useApp } from "../app-context";

/**
 * Saved-view picker + "Save view". Managers (views.manage_shared) can share a view, assign it to
 * roles / teams and lock it: a locked view is a mandatory filter the server applies for its assignees.
 */
export function ViewsBar({
  objectKey,
  viewId,
  filters,
  sort,
  onSelect,
}: {
  objectKey: string;
  viewId: string | null;
  filters: ViewFilter[];
  sort: ViewSort | null;
  onSelect: (id: string | null) => void;
}) {
  const { can } = useApp();
  const manager = can("views.manage_shared");
  const views = useApi(`views:${objectKey}`, () => api.views.list(objectKey).then((r) => r.data));
  const roles = useApi(manager ? "roles" : null, () => api.roles.list().then((r) => r.data));
  const teams = useApi(manager ? "teams" : null, () => api.teams.list().then((r) => r.data));
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: "", shared: false, locked: false, assignedRoleKeys: [] as string[], assignedTeamIds: [] as string[] });

  const toggleIn = (list: string[], v: string, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const input = manager ? { ...form, name: form.name.trim(), filters, sort } : { name: form.name.trim(), filters, sort, shared: false };
      const res = await api.views.create(objectKey, input);
      toast.success(form.locked ? "Locked view saved" : "View saved");
      setOpen(false);
      setForm({ name: "", shared: false, locked: false, assignedRoleKeys: [], assignedTeamIds: [] });
      await views.reload();
      onSelect(res.data.id);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const assigned = form.assignedRoleKeys.length + form.assignedTeamIds.length > 0;

  return (
    <>
      <Select className="h-7 w-44" aria-label="Saved view" value={viewId ?? ""} onChange={(e) => onSelect(e.target.value || null)}>
        <option value="">All records</option>
        {(views.data ?? []).map((v) => (
          <option key={v.id} value={v.id}>
            {v.locked ? "🔒 " : ""}
            {v.name}
          </option>
        ))}
      </Select>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} title="Save the current filters as a view">
        <Save className="size-3.5" />
        <span className="hidden sm:inline">Save view</span>
      </Button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Save view"
        description={`${filters.length} filter${filters.length === 1 ? "" : "s"}${sort ? `, sorted by ${sort.field}` : ""}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="view-form" loading={saving} disabled={!form.name.trim() || (form.locked && !assigned)}>
              Save
            </Button>
          </>
        }
      >
        <form id="view-form" onSubmit={save} className="space-y-3">
          <Field label="Name">
            <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Hot leads this week" />
          </Field>
          {manager && (
            <>
              <label className="flex items-center gap-2 text-[13px]">
                <Checkbox checked={form.shared} onChange={(e) => setForm({ ...form, shared: e.target.checked })} /> Shared with everyone
              </label>
              <Field label="Assign to roles" hint="shows in their sidebar">
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {(roles.data ?? []).map((r) => (
                    <label key={r.key} className="flex items-center gap-1.5 text-[13px]">
                      <Checkbox checked={form.assignedRoleKeys.includes(r.key)} onChange={(e) => setForm({ ...form, assignedRoleKeys: toggleIn(form.assignedRoleKeys, r.key, e.target.checked) })} />
                      {r.name}
                    </label>
                  ))}
                </div>
              </Field>
              {!!teams.data?.length && (
                <Field label="Assign to teams">
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    {teams.data.map((t) => (
                      <label key={t.id} className="flex items-center gap-1.5 text-[13px]">
                        <Checkbox checked={form.assignedTeamIds.includes(t.id)} onChange={(e) => setForm({ ...form, assignedTeamIds: toggleIn(form.assignedTeamIds, t.id, e.target.checked) })} />
                        {t.name}
                      </label>
                    ))}
                  </div>
                </Field>
              )}
              <label className="flex items-start gap-2 text-[13px]">
                <Checkbox checked={form.locked} onChange={(e) => setForm({ ...form, locked: e.target.checked })} />
                <span>
                  <span className="font-medium">Lock</span>
                  <span className="block text-[12px] text-fg-muted">Assignees can only ever see records matching this view, on every screen, the API, MCP and exports.</span>
                </span>
              </label>
            </>
          )}
        </form>
      </Dialog>
    </>
  );
}

/** Shown when locked views constrain the list (from `meta.locked`). */
export function LockedBadge({ locked }: { locked: ListMeta["locked"] }) {
  if (!locked?.length) return null;
  return (
    <Badge tone="amber" title="Your manager has limited which records you can see here">
      <Lock className="size-3" /> Limited to {locked.map((v) => v.name).join(" or ")}
    </Badge>
  );
}
