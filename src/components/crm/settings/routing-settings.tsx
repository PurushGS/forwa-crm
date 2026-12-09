"use client";

import { useState } from "react";
import { Button, Checkbox, Field, Select, Spinner, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import { ROUTING_SOURCES, type RoutingRule, type RoutingSource } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";
import { useApi } from "@/lib/use-api";
import { useApp } from "../app-context";
import { ObjectIcon } from "../object-icon";

type Draft = Omit<RoutingRule, "objectKey" | "updatedAt">;

const SOURCE_LABEL: Record<RoutingSource, string> = { ui: "Created in the app", api_key: "REST API", webhook: "Webhooks / forms", import: "CSV & Sheets imports", mcp: "AI agents (MCP)" };

/** Per-object round-robin rule: who gets new records created without an owner. */
export function RoutingSettings() {
  const { objects, users } = useApp();
  const [objectKey, setObjectKey] = useState<string | null>(null);
  const object = objects.find((o) => o.key === objectKey) ?? objects.find((o) => o.key === "lead") ?? objects[0];
  const teams = useApi("teams", () => api.teams.list().then((r) => r.data));
  const rule = useApi(object ? `routing:${object.key}` : null, () => api.objects.routing(object!.key).then((r) => r.data));
  // Local edits layered over the loaded rule; cleared on save or when switching objects.
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [saving, setSaving] = useState(false);

  if (!object) return null;
  const loaded = rule.data;
  const draft: Draft | null = loaded
    ? { enabled: loaded.enabled, teamId: loaded.teamId, fallbackOwnerId: loaded.fallbackOwnerId, applyToSources: loaded.applyToSources, onlyAvailable: loaded.onlyAvailable, ...edits }
    : null;
  const set = (patch: Partial<Draft>) => setEdits((e) => ({ ...e, ...patch }));
  const team = teams.data?.find((t) => t.id === draft?.teamId);
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      await api.objects.setRouting(object.key, draft);
      await rule.reload();
      setEdits({});
      toast.success(`Routing for ${object.pluralLabel.toLowerCase()} saved`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-5 md:grid-cols-[12rem_1fr]">
      <div className="space-y-0.5">
        {objects.map((o) => (
          <button
            key={o.key}
            onClick={() => {
              setEdits({});
              setObjectKey(o.key);
            }}
            className={cn("flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-[13px]", o.key === object.key ? "bg-surface font-medium shadow-[0_0_0_1px_var(--border)]" : "text-fg-muted hover:bg-hover")}
          >
            <ObjectIcon icon={o.icon} color={o.color} />
            {o.pluralLabel}
          </button>
        ))}
      </div>
      <div className="rounded-xl border border-border bg-surface">
        <div className="border-b border-border px-4 py-2.5">
          <div className="text-[13px] font-semibold">{object.label} routing</div>
          <div className="text-[12px] text-fg-muted">New {object.pluralLabel.toLowerCase()} created without an owner are assigned round-robin across a team. Agents always own what they create.</div>
        </div>
        {!draft ? (
          <div className="flex justify-center p-8">
            <Spinner />
          </div>
        ) : (
          <div className="space-y-4 p-4">
            <label className="flex items-center gap-2 text-[13px] font-medium">
              <Checkbox checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
              Enable round-robin assignment
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Team" hint={team ? `${team.memberIds.length} members, in a stable order` : "Members of this team take turns"}>
                <Select value={draft.teamId ?? ""} onChange={(e) => set({ teamId: e.target.value || null })}>
                  <option value="">No team (fallback only)</option>
                  {teams.data?.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Fallback owner" hint="Used when no team member is eligible">
                <Select value={draft.fallbackOwnerId ?? ""} onChange={(e) => set({ fallbackOwnerId: e.target.value || null })}>
                  <option value="">None (keep the default owner)</option>
                  {users
                    .filter((u) => u.active !== false)
                    .map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                </Select>
              </Field>
            </div>
            <label className="flex items-center gap-2 text-[13px]">
              <Checkbox checked={draft.onlyAvailable} onChange={(e) => set({ onlyAvailable: e.target.checked })} />
              Only assign to members who are available (checked in)
            </label>
            <Field label="Apply to records from">
              <div className="grid gap-1.5 sm:grid-cols-2">
                {ROUTING_SOURCES.map((s) => (
                  <label key={s} className="flex items-center gap-2 text-[13px]">
                    <Checkbox
                      checked={draft.applyToSources.includes(s)}
                      onChange={(e) => set({ applyToSources: e.target.checked ? [...draft.applyToSources, s] : draft.applyToSources.filter((x) => x !== s) })}
                    />
                    {SOURCE_LABEL[s]}
                  </label>
                ))}
              </div>
            </Field>
            {team && (
              <div className="text-[12px] text-fg-muted">
                Rotation:{" "}
                {users
                  .filter((u) => team.memberIds.includes(u.id))
                  .sort((a, b) => (a.id < b.id ? -1 : 1))
                  .map((u) => `${u.name}${u.available === false ? " (away)" : ""}`)
                  .join(" → ") || "no members yet"}
              </div>
            )}
            <div className="flex justify-end">
              <Button variant="primary" size="sm" onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
