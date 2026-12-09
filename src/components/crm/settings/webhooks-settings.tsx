"use client";

import { useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Checkbox, CodeBlock, CopyField, Dialog, EmptyState, Field, Input, Select, Skeleton, Textarea, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import { EVENT_TYPES, type InboundWebhook, type ObjectDef, type OutboundWebhook } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { errorMessage } from "@/lib/utils";
import { useApp } from "../app-context";

function samplePayload(object: ObjectDef | undefined) {
  const out: Record<string, unknown> = {};
  for (const f of object?.fields ?? []) {
    if (out[f.key] !== undefined) continue;
    if (f.type === "email") out[f.key] = "jane@example.com";
    else if (f.type === "phone") out[f.key] = "+919800000000";
    else if (f.key === object?.primaryField) out[f.key] = "Jane Doe";
    if (Object.keys(out).length >= 3) break;
  }
  return out;
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 rounded-full transition-colors ${checked ? "bg-accent" : "bg-border-strong"}`}
    >
      <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-4" : ""}`} />
    </button>
  );
}

function InboundRow({ hook, onChange }: { hook: InboundWebhook; onChange: () => void }) {
  const { objects } = useApp();
  const [open, setOpen] = useState(false);
  const object = objects.find((o) => o.key === hook.objectKey || o.id === hook.objectId);
  const curl = `curl -X POST '${hook.url}' \\\n  -H 'content-type: application/json' \\\n  -d '${JSON.stringify(samplePayload(object))}'`;
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <button onClick={() => setOpen((o) => !o)} className="text-fg-subtle" aria-label="Toggle details">
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            {hook.name} <Badge tone="teal">→ {object?.pluralLabel ?? hook.objectKey}</Badge>
          </div>
        </div>
        <Toggle
          checked={hook.enabled}
          onChange={(enabled) =>
            api.inbound
              .update(hook.id, { enabled })
              .then(onChange)
              .catch((e) => toast.error(errorMessage(e)))
          }
        />
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Delete webhook"
          onClick={() =>
            api.inbound
              .remove(hook.id)
              .then(() => {
                toast.success("Webhook deleted");
                onChange();
              })
              .catch((e) => toast.error(errorMessage(e)))
          }
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      <CopyField value={hook.url} className="mt-2 ml-7" />
      {open && (
        <div className="mt-3 ml-7 space-y-2 text-[12.5px] text-fg-muted">
          <p>
            POST a JSON object (or an array of up to 1,000) to this URL. Records are matched on unique fields, so repeat sends update rather than duplicate.
            {Object.keys(hook.mapping ?? {}).length > 0 && " A custom field mapping is applied."}
          </p>
          <CodeBlock code={curl} />
        </div>
      )}
    </li>
  );
}

function InboundSection() {
  const { objects } = useApp();
  const { data, loading, reload } = useApi("webhooks:inbound", () => api.inbound.list().then((r) => r.data));
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [objectKey, setObjectKey] = useState("");
  const [mapping, setMapping] = useState("");
  const [saving, setSaving] = useState(false);
  const target = objectKey || objects[0]?.key || "";

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    let parsed: Record<string, string> | undefined;
    if (mapping.trim()) {
      try {
        parsed = JSON.parse(mapping);
      } catch {
        toast.error("Mapping must be valid JSON");
        return;
      }
    }
    setSaving(true);
    try {
      await api.inbound.create({ name: name.trim(), objectKey: target, mapping: parsed });
      toast.success("Webhook created");
      setCreating(false);
      setName("");
      setMapping("");
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <ArrowDownToLine className="size-4 text-fg-muted" />
          <div>
            <div className="text-[13px] font-semibold">Inbound</div>
            <div className="text-[12px] text-fg-muted">Receive leads from forms, landing pages, ad platforms, Apps Script, Zapier.</div>
          </div>
        </div>
        <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
          <Plus className="size-3.5" /> New inbound
        </Button>
      </div>
      {loading && <Skeleton className="m-4 h-10" />}
      {data?.length === 0 && <EmptyState title="No inbound webhooks" description="Create one to get a unique URL any system can POST to." />}
      <ul className="divide-y divide-border">
        {data?.map((h) => (
          <InboundRow key={h.id} hook={h} onChange={reload} />
        ))}
      </ul>
      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New inbound webhook"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="inbound-form" loading={saving} disabled={!name.trim() || !target}>
              Create
            </Button>
          </>
        }
      >
        <form id="inbound-form" onSubmit={create} className="space-y-3">
          <Field label="Name">
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Website enquiry form" />
          </Field>
          <Field label="Creates or updates">
            <Select value={target} onChange={(e) => setObjectKey(e.target.value)}>
              {objects.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.pluralLabel}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Field mapping" hint="optional · CRM field → path in payload">
            <Textarea
              value={mapping}
              onChange={(e) => setMapping(e.target.value)}
              className="font-mono text-[12px]"
              placeholder={'{ "name": "contact.full_name", "email": "contact.email" }'}
            />
          </Field>
          <p className="text-[12px] text-fg-muted">Leave mapping empty if the payload already uses field keys like name, email, phone.</p>
        </form>
      </Dialog>
    </section>
  );
}

function OutboundSection() {
  const { objects } = useApp();
  const { data, loading, reload } = useApi("webhooks:outbound", () => api.outbound.list().then((r) => r.data));
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>(["record.created", "record.updated"]);
  const [objectKeys, setObjectKeys] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [secret, setSecret] = useState<OutboundWebhook | null>(null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.outbound.create({ name: name.trim(), url: url.trim(), events, objectKeys });
      setCreating(false);
      setSecret(res.data);
      setName("");
      setUrl("");
      reload();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-3">
        <div className="flex items-center gap-2.5">
          <ArrowUpFromLine className="size-4 text-fg-muted" />
          <div>
            <div className="text-[13px] font-semibold">Outbound</div>
            <div className="text-[12px] text-fg-muted">Push signed events to your systems when records change. Retried with backoff.</div>
          </div>
        </div>
        <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
          <Plus className="size-3.5" /> New outbound
        </Button>
      </div>
      {loading && <Skeleton className="m-4 h-10" />}
      {data?.length === 0 && <EmptyState title="No outbound webhooks" description="Subscribe a URL to record events." />}
      <ul className="divide-y divide-border">
        {data?.map((h) => (
          <li key={h.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">{h.name}</div>
              <div className="mt-0.5 truncate font-mono text-[12px] text-fg-muted">{h.url}</div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {h.events.map((e) => (
                  <Badge key={e}>{e}</Badge>
                ))}
                {h.objectKeys.length > 0 && <Badge tone="teal">{h.objectKeys.join(", ")}</Badge>}
              </div>
            </div>
            <Toggle
              checked={h.enabled}
              onChange={(enabled) =>
                api.outbound
                  .update(h.id, { enabled })
                  .then(reload)
                  .catch((e) => toast.error(errorMessage(e)))
              }
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Delete webhook"
              onClick={() =>
                api.outbound
                  .remove(h.id)
                  .then(() => {
                    toast.success("Webhook deleted");
                    reload();
                  })
                  .catch((e) => toast.error(errorMessage(e)))
              }
            >
              <Trash2 className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>

      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New outbound webhook"
        className="max-w-xl"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="outbound-form" loading={saving} disabled={!name.trim() || !/^https?:\/\//.test(url) || events.length === 0}>
              Create
            </Button>
          </>
        }
      >
        <form id="outbound-form" onSubmit={create} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Data warehouse" />
            </Field>
            <Field label="Endpoint URL">
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" className="font-mono" />
            </Field>
          </div>
          <Field label="Events">
            <div className="grid grid-cols-2 gap-1.5">
              {EVENT_TYPES.map((ev) => (
                <label key={ev} className="flex items-center gap-2 font-mono text-[12px]">
                  <Checkbox checked={events.includes(ev)} onChange={() => setEvents((l) => toggle(l, ev))} /> {ev}
                </label>
              ))}
            </div>
          </Field>
          <Field label="Objects" hint="none selected = all">
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {objects.map((o) => (
                <label key={o.key} className="flex items-center gap-2 text-[13px]">
                  <Checkbox checked={objectKeys.includes(o.key)} onChange={() => setObjectKeys((l) => toggle(l, o.key))} /> {o.pluralLabel}
                </label>
              ))}
            </div>
          </Field>
        </form>
      </Dialog>

      <Dialog
        open={!!secret}
        onClose={() => setSecret(null)}
        title="Signing secret"
        description="Shown once. Verify each request: hex HMAC-SHA256(secret, `${X-CRM-Timestamp}.${body}`) must equal X-CRM-Signature."
        footer={
          <Button variant="primary" onClick={() => setSecret(null)}>
            Done
          </Button>
        }
      >
        {secret?.secret ? <CopyField value={secret.secret} /> : <p className="text-[13px] text-fg-muted">Webhook created.</p>}
      </Dialog>
    </section>
  );
}

export function WebhooksSettings() {
  return (
    <div className="space-y-5">
      <InboundSection />
      <OutboundSection />
    </div>
  );
}
