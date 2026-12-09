"use client";

import { useState } from "react";
import { Button, Drawer, Field, toast } from "@/components/ui";
import { ApiError, api } from "@/lib/api-client";
import type { CrmRecord, ObjectDef } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import { useApp } from "../app-context";
import { FieldInput, isEmpty, OwnerSelect, sortedFields } from "../fields";

export function CreateRecordDrawer({
  object,
  open,
  onClose,
  onCreated,
  initial,
}: {
  object: ObjectDef;
  open: boolean;
  onClose: () => void;
  onCreated: (r: CrmRecord) => void;
  initial?: Record<string, unknown>;
}) {
  const { me, can } = useApp();
  const [data, setData] = useState<Record<string, unknown>>(initial ?? {});
  const [ownerId, setOwnerId] = useState<string | null>(me.user.id);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fields = sortedFields(object.fields).filter((f) => !f.config.readOnly && !f.config.deprecated);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const missing = fields.filter((f) => f.required && isEmpty(data[f.key]));
    if (missing.length) {
      setErrors(Object.fromEntries(missing.map((f) => [f.key, "Required"])));
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => !isEmpty(v)));
      const res = await api.records.create(object.key, { data: clean, ownerId });
      toast.success(`${object.label} created`);
      setData({});
      onCreated(res.data);
    } catch (err) {
      if (err instanceof ApiError && err.details && typeof err.details === "object") {
        const fieldErrors = (err.details as { fields?: Record<string, string> }).fields;
        if (fieldErrors) setErrors(fieldErrors);
      }
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={`New ${object.label.toLowerCase()}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="create-record" loading={saving}>
            Create {object.label.toLowerCase()}
          </Button>
        </>
      }
    >
      <form id="create-record" onSubmit={submit} className="space-y-3.5">
        {fields.map((f, i) => (
          <Field key={f.key} label={f.label} required={f.required} hint={errors[f.key] ? <span className="text-danger">{errors[f.key]}</span> : f.isUnique ? "unique" : undefined}>
            <FieldInput field={f} value={data[f.key]} onChange={(v) => setData((d) => ({ ...d, [f.key]: v }))} autoFocus={i === 0} />
          </Field>
        ))}
        {can("records.reassign") && (
          <Field label="Owner">
            <OwnerSelect value={ownerId} onChange={setOwnerId} />
          </Field>
        )}
      </form>
    </Drawer>
  );
}
