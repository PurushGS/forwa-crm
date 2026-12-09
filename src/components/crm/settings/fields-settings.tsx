"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { Badge, Button, Checkbox, Dialog, Field, Input, Select, TONES, toast, type Tone, dotClass } from "@/components/ui";
import { api } from "@/lib/api-client";
import { FIELD_TYPES, type FieldDef, type FieldOption, type FieldType, type ObjectDef } from "@/lib/types";
import { cn, errorMessage } from "@/lib/utils";
import { useApp } from "../app-context";
import { ObjectIcon } from "../object-icon";

const TYPE_LABEL: Record<FieldType, string> = {
  text: "Text",
  textarea: "Long text",
  email: "Email",
  phone: "Phone",
  url: "URL",
  number: "Number",
  currency: "Currency",
  boolean: "Checkbox",
  date: "Date",
  datetime: "Date & time",
  select: "Single select",
  multiselect: "Multi select",
  stage: "Stage (pipeline)",
  user: "User",
  relation: "Link to record",
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);

function OptionsEditor({ options, onChange, stage }: { options: FieldOption[]; onChange: (o: FieldOption[]) => void; stage: boolean }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const label = draft.trim();
    if (!label) return;
    const value = slug(label) || label;
    if (options.some((o) => o.value === value)) return;
    onChange([...options, { value, label, color: TONES[(options.length + 1) % TONES.length], ...(stage ? { category: "open" as const } : {}) }]);
    setDraft("");
  };
  return (
    <div className="space-y-1.5">
      {options.map((o, i) => (
        <div key={o.value} className="flex items-center gap-1.5">
          <Select className="w-24" value={o.color ?? "slate"} onChange={(e) => onChange(options.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))}>
            {TONES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
          <span className={cn("size-2 shrink-0 rounded-full", dotClass[(o.color as Tone) ?? "slate"] ?? dotClass.slate)} />
          <Input value={o.label} onChange={(e) => onChange(options.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
          {stage && (
            <Select
              className="w-24"
              value={o.category ?? "open"}
              onChange={(e) => onChange(options.map((x, j) => (j === i ? { ...x, category: e.target.value as FieldOption["category"] } : x)))}
            >
              <option value="open">Open</option>
              <option value="won">Won</option>
              <option value="lost">Lost</option>
            </Select>
          )}
          <Button size="icon-sm" variant="ghost" onClick={() => onChange(options.filter((_, j) => j !== i))} aria-label="Remove option">
            <X className="size-3.5" />
          </Button>
        </div>
      ))}
      <div className="flex gap-1.5">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add an option and press Enter"
        />
        <Button onClick={add} disabled={!draft.trim()}>
          Add
        </Button>
      </div>
    </div>
  );
}

function FieldDialog({ object, field, open, onClose, onSaved }: { object: ObjectDef; field?: FieldDef; open: boolean; onClose: () => void; onSaved: () => void }) {
  const { objects } = useApp();
  const editing = !!field;
  const [label, setLabel] = useState(field?.label ?? "");
  const [key, setKey] = useState(field?.key ?? "");
  const [keyTouched, setKeyTouched] = useState(editing);
  const [type, setType] = useState<FieldType>(field?.type ?? "text");
  const [options, setOptions] = useState<FieldOption[]>(field?.config.options ?? []);
  const [targetObject, setTargetObject] = useState(field?.config.targetObject ?? objects.find((o) => o.key !== object.key)?.key ?? "");
  const [currency, setCurrency] = useState(field?.config.currency ?? "INR");
  const [required, setRequired] = useState(field?.required ?? false);
  const [isUnique, setIsUnique] = useState(field?.isUnique ?? false);
  const [showInTable, setShowInTable] = useState(field?.showInTable ?? true);
  const [saving, setSaving] = useState(false);
  const hasOptions = type === "select" || type === "multiselect" || type === "stage";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const config = {
      // Server-managed flags survive a label/options edit.
      ...(field?.config.readOnly ? { readOnly: true } : {}),
      ...(field?.config.deprecated ? { deprecated: true } : {}),
      ...(hasOptions ? { options } : {}),
      ...(type === "relation" ? { targetObject } : {}),
      ...(type === "currency" ? { currency } : {}),
    };
    try {
      if (editing) await api.objects.updateField(object.key, field.key, { label, config, required, isUnique, showInTable });
      else await api.objects.addField(object.key, { key, label, type, config, required, isUnique, showInTable });
      toast.success(editing ? "Field updated" : `Added “${label}”`);
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? `Edit “${field.label}”` : `New field on ${object.pluralLabel}`}
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="field-form" loading={saving} disabled={!label.trim() || !key || (hasOptions && options.length === 0)}>
            {editing ? "Save" : "Add field"}
          </Button>
        </>
      }
    >
      <form id="field-form" onSubmit={save} className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Label">
            <Input
              autoFocus
              value={label}
              onChange={(e) => {
                setLabel(e.target.value);
                if (!keyTouched) setKey(slug(e.target.value));
              }}
              placeholder="e.g. Annual income"
            />
          </Field>
          <Field label="API key" hint={editing ? "can't change" : "used in API & imports"}>
            <Input
              value={key}
              disabled={editing}
              className="font-mono"
              onChange={(e) => {
                setKeyTouched(true);
                setKey(slug(e.target.value));
              }}
            />
          </Field>
        </div>
        <Field label="Type">
          <Select value={type} disabled={editing} onChange={(e) => setType(e.target.value as FieldType)}>
            {FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </Field>
        {hasOptions && (
          <Field label="Options">
            <OptionsEditor options={options} onChange={setOptions} stage={type === "stage"} />
          </Field>
        )}
        {type === "relation" && (
          <Field label="Links to">
            <Select value={targetObject} disabled={editing} onChange={(e) => setTargetObject(e.target.value)}>
              {objects.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {type === "currency" && (
          <Field label="Currency">
            <Input value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} className="w-24 font-mono" />
          </Field>
        )}
        <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-[13px]">
          <label className="flex items-center gap-2">
            <Checkbox checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required
          </label>
          <label className="flex items-center gap-2" title="Used to match existing records on import, upsert and webhooks">
            <Checkbox checked={isUnique} onChange={(e) => setIsUnique(e.target.checked)} /> Unique (dedupe key)
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={showInTable} onChange={(e) => setShowInTable(e.target.checked)} /> Show in table
          </label>
        </div>
      </form>
    </Dialog>
  );
}

export function FieldsSettings() {
  const { objects, reloadObjects, can } = useApp();
  const [objectKey, setObjectKey] = useState<string | null>(null);
  const object = objects.find((o) => o.key === objectKey) ?? objects[0];
  const [dialog, setDialog] = useState<{ field?: FieldDef } | null>(null);
  const [deleting, setDeleting] = useState<FieldDef | null>(null);
  const manage = can("schema.manage");

  if (!object) return null;
  const fields = [...object.fields].sort((a, b) => a.position - b.position);

  const remove = async () => {
    if (!deleting) return;
    try {
      await api.objects.deleteField(object.key, deleting.key);
      toast.success(`Removed “${deleting.label}”`);
      await reloadObjects();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="grid gap-5 md:grid-cols-[12rem_1fr]">
      <div className="space-y-0.5">
        {objects.map((o) => (
          <button
            key={o.key}
            onClick={() => setObjectKey(o.key)}
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-[13px]",
              o.key === object.key ? "bg-surface font-medium shadow-[0_0_0_1px_var(--border)]" : "text-fg-muted hover:bg-hover",
            )}
          >
            <ObjectIcon icon={o.icon} color={o.color} />
            {o.pluralLabel}
            <span className="ml-auto text-[11px] text-fg-subtle">{o.fields.length}</span>
          </button>
        ))}
      </div>
      <div className="overflow-hidden rounded-xl border border-border bg-surface">
        <div className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <div>
            <div className="text-[13px] font-semibold">{object.label} fields</div>
            <div className="text-[12px] text-fg-muted">
              API key <code className="font-mono">{object.key}</code>
            </div>
          </div>
          {manage && (
            <Button size="sm" variant="primary" onClick={() => setDialog({})}>
              <Plus className="size-3.5" /> Add field
            </Button>
          )}
        </div>
        <ul className="divide-y divide-border">
          {fields.map((f) => (
            <li key={f.key} className="group flex items-center gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[13px] font-medium">
                  {f.label}
                  {f.required && <Badge tone="amber">required</Badge>}
                  {f.isUnique && <Badge tone="teal">unique</Badge>}
                  {f.key === object.primaryField && <Badge tone="indigo">primary</Badge>}
                  {f.config.readOnly && <Badge tone="slate">read-only</Badge>}
                  {f.config.deprecated && <Badge tone="slate">deprecated</Badge>}
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-[12px] text-fg-muted">
                  <code className="font-mono">{f.key}</code>
                  <span>·</span>
                  <span>{TYPE_LABEL[f.type]}</span>
                  {f.config.options && <span>· {f.config.options.length} options</span>}
                </div>
              </div>
              {manage && (
                <div className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <Button size="icon-sm" variant="ghost" onClick={() => setDialog({ field: f })} aria-label={`Edit ${f.label}`}>
                    <Pencil className="size-3.5" />
                  </Button>
                  {!f.isSystem && f.key !== object.primaryField && (
                    <Button size="icon-sm" variant="ghost" onClick={() => setDeleting(f)} aria-label={`Delete ${f.label}`}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>

      {dialog && (
        <FieldDialog
          key={dialog.field?.key ?? "new"}
          object={object}
          field={dialog.field}
          open
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null);
            await reloadObjects();
          }}
        />
      )}
      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete “${deleting?.label}”?`}
        description="The column disappears from tables, forms and the API. Existing values stay in the database."
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={remove}>
              Delete field
            </Button>
          </>
        }
      >
        <span />
      </Dialog>
    </div>
  );
}
