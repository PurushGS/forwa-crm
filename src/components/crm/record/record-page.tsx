"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Trash2, UserRound } from "lucide-react";
import { Avatar, Button, Dialog, EmptyState, MenuItem, MenuLabel, Popover, Skeleton, toast } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { CrmRecord } from "@/lib/types";
import { invalidate, mutateCache, useApi } from "@/lib/use-api";
import { errorMessage } from "@/lib/utils";
import { useApp } from "../app-context";
import { recordTitle, stageField } from "../fields";
import { ObjectIcon } from "../object-icon";
import { firstOfType, QuickActions } from "../quick-actions";
import { SalesHeaderBadges } from "../sales/badges";
import { LostReasonDialog } from "../sales/lost-reason-dialog";
import { fieldOf, isDnd, SF } from "../sales/sales";
import { DetailsPanel } from "./details-panel";
import { StageBar } from "./stage-bar";
import { Timeline } from "./timeline";

function OwnerPicker({ record, onChange, disabled }: { record: CrmRecord; onChange: (id: string | null) => void; disabled: boolean }) {
  const { users } = useApp();
  return (
    <Popover
      align="end"
      trigger={({ toggle }) => (
        <Button size="sm" variant="secondary" onClick={toggle} disabled={disabled} title="Owner">
          {record.owner ? <Avatar name={record.owner.name} size="xs" /> : <UserRound className="size-3.5" />}
          {record.owner?.name ?? "Unassigned"}
        </Button>
      )}
    >
      {(close) => (
        <div className="scrollbar-thin max-h-72 overflow-y-auto">
          <MenuLabel>Assign owner</MenuLabel>
          {users.map((u) => (
            <MenuItem
              key={u.id}
              active={u.id === record.ownerId}
              icon={<Avatar name={u.name} size="xs" />}
              onClick={() => {
                close();
                onChange(u.id);
              }}
            >
              {u.name} <span className="text-fg-subtle capitalize">· {u.role}</span>
            </MenuItem>
          ))}
          <MenuItem
            icon={<UserRound className="size-3.5" />}
            onClick={() => {
              close();
              onChange(null);
            }}
          >
            Unassigned
          </MenuItem>
        </div>
      )}
    </Popover>
  );
}

export function RecordPage({ objectKey, id }: { objectKey: string; id: string }) {
  const { objectByKey, objects, can } = useApp();
  const router = useRouter();
  const object = objectByKey(objectKey);
  const key = `record:${objectKey}:${id}`;
  const { data: record, error, loading } = useApi(object ? key : null, () => api.records.get(objectKey, id).then((r) => r.data));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [lostStage, setLostStage] = useState<{ value: string; label: string } | null>(null);

  if (!object) return objects.length ? <EmptyState className="flex-1" title="Not found" /> : <div className="flex-1" />;
  if (error) {
    return (
      <EmptyState
        className="flex-1"
        title={error.message}
        action={
          <Link href={`/o/${objectKey}`}>
            <Button size="sm">Back to {object.pluralLabel.toLowerCase()}</Button>
          </Link>
        }
      />
    );
  }

  const canWrite = can("records.write");
  const stage = stageField(object.fields);
  const reasonField = fieldOf(object, SF.lostReason);

  const update = async (patch: { data?: Record<string, unknown>; ownerId?: string | null }) => {
    const res = await api.records.update(objectKey, id, patch);
    mutateCache<CrmRecord>(key, () => res.data);
    invalidate(`activities:${objectKey}:${id}`);
    invalidate(`records:${objectKey}`);
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await api.records.remove(objectKey, id);
      invalidate(`records:${objectKey}`);
      toast.success(`${object.label} deleted`);
      router.push(`/o/${objectKey}`);
    } catch (err) {
      toast.error(errorMessage(err));
      setDeleting(false);
    }
  };

  const title = record ? recordTitle(record, object.primaryField) : "";

  return (
    <div className="scrollbar-thin flex-1 overflow-y-auto">
      <header className="border-b border-border px-5 pt-3 pb-4">
        <nav className="flex items-center gap-1 pl-7 text-[12.5px] text-fg-muted md:pl-0">
          <Link href={`/o/${objectKey}`} className="inline-flex items-center gap-1.5 hover:text-fg">
            <ObjectIcon icon={object.icon} color={object.color} className="size-3.5" />
            {object.pluralLabel}
          </Link>
          <ChevronRight className="size-3 text-fg-subtle" />
          <span className="truncate text-fg">{title}</span>
        </nav>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {loading || !record ? (
            <Skeleton className="h-7 w-64" />
          ) : (
            <h1 className="min-w-0 truncate text-xl font-semibold tracking-tight">{title}</h1>
          )}
          {record && (
            <QuickActions
              size="md"
              phone={firstOfType(record.data, object.fields, "phone")}
              email={firstOfType(record.data, object.fields, "email")}
              dnd={isDnd(record)}
            />
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {record && (
              <OwnerPicker
                record={record}
                disabled={!can("records.reassign")}
                onChange={(ownerId) => update({ ownerId }).then(() => toast.success("Owner updated")).catch((e) => toast.error(errorMessage(e)))}
              />
            )}
            {can("records.delete") && (
              <Button size="icon-sm" variant="ghost" onClick={() => setConfirmDelete(true)} aria-label={`Delete ${object.label}`} title="Delete">
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
        </div>
        {record && <SalesHeaderBadges object={object} record={record} />}
        {stage && record && (
          <div className="mt-4">
            <StageBar
              field={stage}
              value={record.data[stage.key]}
              disabled={!canWrite}
              onChange={(v) => {
                if (v === record.data[stage.key]) return;
                const option = stage.config.options?.find((o) => o.value === v);
                // Lost needs a reason (the server enforces it); ask for it instead of failing the move.
                if (option?.category === "lost" && reasonField) return setLostStage({ value: v, label: option.label });
                update({ data: { [stage.key]: v } }).catch((e) => toast.error(errorMessage(e)));
              }}
            />
          </div>
        )}
      </header>

      <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section className="min-w-0 px-5 py-5 lg:border-r lg:border-border">
          <h2 className="mb-3 text-[13px] font-semibold">Activity</h2>
          <Timeline object={object} recordId={id} canWrite={canWrite} dnd={!!record && isDnd(record)} />
        </section>
        <aside className="order-first border-b border-border px-5 py-5 lg:order-none lg:border-b-0">
          <h2 className="mb-2 text-[13px] font-semibold">Details</h2>
          {record ? (
            <DetailsPanel object={object} record={record} readOnly={!canWrite} onSave={(data) => update({ data })} />
          ) : (
            <div className="space-y-2">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-7 w-full" />
              ))}
            </div>
          )}
        </aside>
      </div>

      {lostStage && reasonField && stage && (
        <LostReasonDialog
          open
          stageLabel={lostStage.label}
          reasonField={reasonField}
          noteField={fieldOf(object, SF.lostReasonNote)}
          initialReason={(record?.data[SF.lostReason] as string | undefined) ?? null}
          onClose={() => setLostStage(null)}
          onConfirm={async (reason, note) => {
            await update({ data: { [stage.key]: lostStage.value, [SF.lostReason]: reason, ...(note ? { [SF.lostReasonNote]: note } : {}) } });
            setLostStage(null);
            toast.success(`Marked as ${lostStage.label.toLowerCase()}`);
          }}
        />
      )}

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete this ${object.label.toLowerCase()}?`}
        description="It will disappear from lists and exports. The deletion is recorded in the audit trail."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={remove} loading={deleting}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-[13px]">{title}</p>
      </Dialog>
    </div>
  );
}
