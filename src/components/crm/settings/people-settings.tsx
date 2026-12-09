"use client";

import { useState } from "react";
import { Plus, Users } from "lucide-react";
import { Avatar, Badge, Button, Checkbox, Dialog, EmptyState, Field, Input, Select, Skeleton, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { Team } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { errorMessage } from "@/lib/utils";
import { useApp } from "../app-context";

const useRoles = () => useApi("roles", () => api.roles.list().then((r) => r.data));
const useTeams = () => useApi("teams", () => api.teams.list().then((r) => r.data));

/** Users tab: list, create, and set role / team / active. */
export function UsersSettings() {
  const { users, me, reloadUsers } = useApp();
  const roles = useRoles();
  const teams = useTeams();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "agent", teamId: "" });
  const [saving, setSaving] = useState(false);

  const patch = async (id: string, input: Parameters<typeof api.users.update>[1]) => {
    try {
      await api.users.update(id, input);
      await Promise.all([reloadUsers(), teams.reload()]);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.users.create({ ...form, teamId: form.teamId || null });
      toast.success(`Added ${form.name}`);
      setCreating(false);
      setForm({ name: "", email: "", password: "", role: "agent", teamId: "" });
      await Promise.all([reloadUsers(), teams.reload()]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const roleOptions = (roles.data ?? []).map((r) => (
    <option key={r.key} value={r.key}>
      {r.name}
    </option>
  ));
  const teamOptions = [
    <option key="" value="">
      No team
    </option>,
    ...(teams.data ?? []).map((t) => (
      <option key={t.id} value={t.id}>
        {t.name}
      </option>
    )),
  ];

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div>
          <div className="text-[13px] font-semibold">Users</div>
          <div className="text-[12px] text-fg-muted">A user&apos;s role sets what they can do; their team widens what a team-scoped role sees.</div>
        </div>
        <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
          <Plus className="size-3.5" /> New user
        </Button>
      </div>
      <ul className="divide-y divide-border">
        {users.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
            <Avatar name={u.name} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                {u.name} {u.active === false && <Badge tone="red">inactive</Badge>}
              </div>
              <div className="truncate text-[12px] text-fg-muted">{u.email}</div>
            </div>
            <Select className="w-36" aria-label="Role" value={u.role} disabled={u.id === me.user.id} onChange={(e) => patch(u.id, { role: e.target.value })}>
              {roleOptions}
            </Select>
            <Select className="w-36" aria-label="Team" value={u.teamId ?? ""} onChange={(e) => patch(u.id, { teamId: e.target.value || null })}>
              {teamOptions}
            </Select>
          </li>
        ))}
      </ul>

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New user"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="user-form" loading={saving} disabled={!form.name.trim() || !form.email.trim() || form.password.length < 8}>
              Create user
            </Button>
          </>
        }
      >
        <form id="user-form" onSubmit={create} className="space-y-3">
          <Field label="Name">
            <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Email">
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label="Password" hint="at least 8 characters">
            <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
          <Field label="Role">
            <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {roleOptions}
            </Select>
          </Field>
          <Field label="Team">
            <Select value={form.teamId} onChange={(e) => setForm({ ...form, teamId: e.target.value })}>
              {teamOptions}
            </Select>
          </Field>
        </form>
      </Dialog>
    </section>
  );
}

/** Teams tab: create teams, pick members and the team lead (uses /api/v1/teams). */
export function TeamsSettings() {
  const { users, reloadUsers } = useApp();
  const teams = useTeams();
  const [editing, setEditing] = useState<{ id?: string; name: string; leadUserId: string; memberIds: string[] } | null>(null);
  const [saving, setSaving] = useState(false);

  const open = (t?: Team) => setEditing(t ? { id: t.id, name: t.name, leadUserId: t.leadUserId ?? "", memberIds: t.memberIds } : { name: "", leadUserId: "", memberIds: [] });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    const input = { name: editing.name.trim(), leadUserId: editing.leadUserId || null, memberIds: editing.memberIds };
    try {
      if (editing.id) await api.teams.update(editing.id, input);
      else await api.teams.create(input);
      setEditing(null);
      await Promise.all([teams.reload(), reloadUsers()]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing?.id) return;
    try {
      await api.teams.remove(editing.id);
      setEditing(null);
      await Promise.all([teams.reload(), reloadUsers()]);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const name = (id: string | null) => users.find((u) => u.id === id)?.name ?? "—";

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div>
          <div className="text-[13px] font-semibold">Teams</div>
          <div className="text-[12px] text-fg-muted">Team-scoped roles see their team&apos;s records; a team lead sees every member&apos;s.</div>
        </div>
        <Button size="sm" variant="primary" onClick={() => open()}>
          <Plus className="size-3.5" /> New team
        </Button>
      </div>
      {teams.loading && <Skeleton className="m-4 h-10" />}
      {teams.data && teams.data.length === 0 && <EmptyState icon={<Users className="size-5" />} title="No teams yet" description="Group counsellors under a team lead." />}
      <ul className="divide-y divide-border">
        {(teams.data ?? []).map((t) => (
          <li key={t.id}>
            <button className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-hover" onClick={() => open(t)}>
              <Users className="size-4 text-fg-subtle" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{t.name}</div>
                <div className="truncate text-[12px] text-fg-muted">
                  Lead: {name(t.leadUserId)} · {t.memberIds.length} member{t.memberIds.length === 1 ? "" : "s"}
                </div>
              </div>
            </button>
          </li>
        ))}
      </ul>

      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? `Edit “${editing.name}”` : "New team"}
        footer={
          <>
            {editing?.id && (
              <Button variant="ghost" className="mr-auto text-danger" onClick={remove}>
                Delete
              </Button>
            )}
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="team-form" loading={saving} disabled={!editing?.name.trim()}>
              Save
            </Button>
          </>
        }
      >
        {editing && (
          <form id="team-form" onSubmit={save} className="space-y-3">
            <Field label="Name">
              <Input autoFocus value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. North counsellors" />
            </Field>
            <Field label="Team lead">
              <Select value={editing.leadUserId} onChange={(e) => setEditing({ ...editing, leadUserId: e.target.value })}>
                <option value="">No lead</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Members" hint="a user belongs to one team; adding moves them">
              <div className="scrollbar-thin max-h-56 space-y-1.5 overflow-y-auto">
                {users.map((u) => (
                  <label key={u.id} className="flex items-center gap-2 text-[13px]">
                    <Checkbox
                      checked={editing.memberIds.includes(u.id)}
                      onChange={(e) => setEditing({ ...editing, memberIds: e.target.checked ? [...editing.memberIds, u.id] : editing.memberIds.filter((x) => x !== u.id) })}
                    />
                    {u.name} <span className="text-fg-subtle">· {u.role}</span>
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
