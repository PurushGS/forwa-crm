"use client";

import { useState } from "react";
import { Bot, KeyRound, Plug, Plus } from "lucide-react";
import { Badge, Button, CopyField, Dialog, EmptyState, Field, Input, Select, Skeleton, toast, type Tone } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { ApiKey, ApiKeyKind, Role } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { errorMessage, formatDateTime, timeAgo } from "@/lib/utils";

export const KIND_META: Record<ApiKeyKind, { label: string; tone: Tone; icon: React.ComponentType<{ className?: string }>; hint: string }> = {
  user: { label: "Personal", tone: "slate", icon: KeyRound, hint: "Scripts and tools you run yourself" },
  integration: { label: "Integration", tone: "blue", icon: Plug, hint: "Zapier, landing pages, other systems" },
  ai_agent: { label: "AI agent", tone: "violet", icon: Bot, hint: "Claude or another agent over MCP; its changes show as “AI · name”" },
};

const AI_DEFAULT_BUDGET = 1000;

export function ApiKeysSettings() {
  const { data, loading, reload } = useApi("api-keys", () => api.apiKeys.list().then((r) => r.data));
  const { data: teams } = useApi("teams", () => api.teams.list().then((r) => r.data));
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState<Role>("admin");
  const [kind, setKind] = useState<ApiKeyKind>("user");
  const [teamId, setTeamId] = useState("");
  const [budget, setBudget] = useState("");
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<ApiKey | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const perHour = budget.trim() ? Number(budget) : null;
      const res = await api.apiKeys.create({ name: name.trim(), role, kind, teamId: teamId || null, writeBudgetPerHour: perHour });
      setCreated(res.data);
      setCreating(false);
      setName("");
      setKind("user");
      setTeamId("");
      setBudget("");
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const revoke = async () => {
    if (!revoking) return;
    try {
      await api.apiKeys.revoke(revoking.id);
      toast.success(`Revoked “${revoking.name}”`);
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRevoking(null);
    }
  };

  const active = (data ?? []).filter((k) => !k.revokedAt);

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div>
          <div className="text-[13px] font-semibold">API keys</div>
          <div className="text-[12px] text-fg-muted">
            For the REST API and MCP. Send as <code className="font-mono">Authorization: Bearer &lt;key&gt;</code>. Give AI agents their own “AI agent” key.
          </div>
        </div>
        <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
          <Plus className="size-3.5" /> New key
        </Button>
      </div>
      {loading && <Skeleton className="m-4 h-10" />}
      {data && active.length === 0 && <EmptyState icon={<KeyRound className="size-5" />} title="No API keys" description="Create one to connect scripts, Zapier, landing pages or an AI agent." />}
      <ul className="divide-y divide-border">
        {active.map((k) => {
          const meta = KIND_META[k.kind] ?? KIND_META.user;
          const team = teams?.find((t) => t.id === k.teamId);
          return (
          <li key={k.id} className="flex items-center gap-3 px-4 py-2.5">
            <meta.icon className="size-4 text-fg-subtle" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px] font-medium">
                {k.name} <Badge tone={meta.tone}>{meta.label}</Badge> <Badge className="capitalize">{k.role}</Badge>
                {team && <Badge>Team: {team.name}</Badge>}
              </div>
              <div className="mt-0.5 text-[12px] text-fg-muted">
                <code className="font-mono">crm_{k.prefix}_…</code> · created {formatDateTime(k.createdAt)} · {k.lastUsedAt ? `last used ${timeAgo(k.lastUsedAt)}` : "never used"}
                {k.writeBudgetPerHour != null && <> · {k.writeBudgetPerHour.toLocaleString("en-US")} writes/hour</>}
              </div>
            </div>
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setRevoking(k)}>
              Revoke
            </Button>
          </li>
          );
        })}
      </ul>

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New API key"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="key-form" loading={saving} disabled={!name.trim()}>
              Create key
            </Button>
          </>
        }
      >
        <form id="key-form" onSubmit={create} className="space-y-3">
          <Field label="Name">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Landing page, Zapier, Claude" />
          </Field>
          <Field label="Kind" hint={KIND_META[kind].hint}>
            <Select value={kind} onChange={(e) => setKind(e.target.value as ApiKeyKind)}>
              {(Object.keys(KIND_META) as ApiKeyKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_META[k].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Acts as role" hint="Limits what the key can do">
            <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="admin">Admin — full access</option>
              <option value="manager">Manager — all records, no settings</option>
              <option value="marketing">Marketing — read, write, import, export</option>
            </Select>
          </Field>
          {!!teams?.length && (
            <Field label="Team scope" hint="Optional: the key sees what a member of this team would">
              <Select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">No team</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Write budget per hour" hint={kind === "ai_agent" ? `Stops a runaway agent. Default ${AI_DEFAULT_BUDGET.toLocaleString("en-US")}.` : "Optional. Leave empty for no limit."}>
            <Input
              type="number"
              min={1}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              placeholder={kind === "ai_agent" ? String(AI_DEFAULT_BUDGET) : "Unlimited"}
            />
          </Field>
        </form>
      </Dialog>

      <Dialog
        open={!!created}
        onClose={() => setCreated(null)}
        title="Copy your API key"
        description="This is the only time it will be shown. Store it in a secret manager."
        footer={
          <Button variant="primary" onClick={() => setCreated(null)}>
            I&apos;ve copied it
          </Button>
        }
      >
        {created?.key && <CopyField value={created.key} />}
      </Dialog>

      <Dialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        title={`Revoke “${revoking?.name}”?`}
        description="Anything using this key stops working immediately."
        footer={
          <>
            <Button variant="ghost" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={revoke}>
              Revoke key
            </Button>
          </>
        }
      >
        <span />
      </Dialog>
    </section>
  );
}
