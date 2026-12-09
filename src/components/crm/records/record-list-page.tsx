"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Download, Plus, Search, Upload } from "lucide-react";
import { Button, EmptyState, Input, Kbd, PageHeader, Select } from "@/components/ui";
import { api } from "@/lib/api-client";
import type { ViewFilter, ViewSort } from "@/lib/types";
import { useApi } from "@/lib/use-api";
import { cn, formatNumber, formatTotal } from "@/lib/utils";
import { useApp } from "../app-context";
import { ObjectIcon } from "../object-icon";
import { DataTable } from "./data-table";
import { FilterBar } from "./filter-builder";
import { parseSort } from "./query";
import { browserTimeZone, quickFilters, SF } from "../sales/sales";
import { CreateRecordDrawer } from "./record-form";

const PAGE_SIZES = [25, 50, 100];

function parseFilters(raw: string | null): ViewFilter[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function RecordListPage({ objectKey }: { objectKey: string }) {
  const { objectByKey, objects, can } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const object = objectByKey(objectKey);

  // List state lives in the URL so views are linkable and survive reloads.
  const q = params.get("q") ?? "";
  const filters = useMemo(() => parseFilters(params.get("filters")), [params]);
  const quick = params.get("quick");
  const quickList = useMemo(() => (object ? quickFilters(object) : []), [object]);
  const activeQuick = quickList.find((c) => c.key === quick) ?? null;
  // Follow-up chips read best soonest-first unless the user picked a sort.
  const sort = parseSort(params.get("sort")) ?? (activeQuick && ["due_today", "overdue"].includes(activeQuick.key) ? { field: SF.nextFollowUpAt, dir: "asc" as const } : null);
  const tz = useMemo(() => browserTimeZone(), []);
  const requestFilters = useMemo(() => [...filters, ...(activeQuick?.filters ?? [])], [filters, activeQuick]);
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = PAGE_SIZES.includes(Number(params.get("pageSize"))) ? Number(params.get("pageSize")) : 50;

  const setParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    router.replace(`/o/${objectKey}${next.size ? `?${next}` : ""}`, { scroll: false });
  };

  const [search, setSearch] = useState(q);
  const debounced = useDebounced(search, 250);
  useEffect(() => {
    if (debounced !== q) setParams({ q: debounced || null, page: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const [creating, setCreating] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "c" && can("records.write")) {
        e.preventDefault();
        setCreating(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [can]);

  const sortParam = sort ? `${sort.field}:${sort.dir}` : undefined;
  const listKey = object ? `records:${objectKey}:list:${JSON.stringify({ q, filters: requestFilters, sortParam, page, pageSize, tz })}` : null;
  const list = useApi(listKey, () => api.records.list(objectKey, { q, filters: requestFilters, sort: sortParam, page, pageSize, tz }));

  if (!object) {
    return objects.length ? (
      <EmptyState title="Not found" description={`There is no object called “${objectKey}”.`} className="flex-1" />
    ) : (
      <div className="flex-1" />
    );
  }

  const columns = [...object.fields]
    .sort((a, b) => a.position - b.position)
    .filter((f) => f.showInTable)
    .map((f) => f.key)
    .concat(["ownerId", "createdAt"]);
  const records = list.data?.data ?? [];
  const total = list.data?.meta?.total ?? 0;
  const estimated = !!list.data?.meta?.totalIsEstimate;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const filtered = requestFilters.length > 0 || !!q;

  return (
    <>
      <PageHeader
        title={object.pluralLabel}
        icon={<ObjectIcon icon={object.icon} color={object.color} />}
        actions={
          <>
            {can("records.import") && (
              <Link href={`/imports?object=${object.key}`}>
                <Button size="sm" variant="ghost">
                  <Upload className="size-3.5" />
                  <span className="hidden sm:inline">Import</span>
                </Button>
              </Link>
            )}
            {can("records.export") && (
              <a href={api.objects.exportUrl(object.key, { q, filters: requestFilters, tz })} download>
                <Button size="sm" variant="ghost">
                  <Download className="size-3.5" />
                  <span className="hidden sm:inline">Export</span>
                </Button>
              </a>
            )}
            {can("records.write") && (
              <Button size="sm" variant="primary" onClick={() => setCreating(true)} title="Create (C)">
                <Plus className="size-3.5" />
                New {object.label.toLowerCase()}
              </Button>
            )}
          </>
        }
      >
        <span className="text-[13px] text-fg-subtle tabular-nums">{list.data ? formatTotal(total, estimated) : ""}</span>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-2.5">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <Input ref={searchRef} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${object.pluralLabel.toLowerCase()}`} className="h-7 pr-8 pl-8" />
          {!search && <Kbd className="absolute top-1/2 right-1.5 -translate-y-1/2">/</Kbd>}
        </div>
        {quickList.length > 0 && (
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Quick filters">
            {quickList.map((c) => (
              <button
                key={c.key}
                aria-pressed={activeQuick?.key === c.key}
                onClick={() => setParams({ quick: activeQuick?.key === c.key ? null : c.key, page: null })}
                className={cn(
                  "h-7 rounded-full border px-2.5 text-[12.5px] font-medium transition-colors",
                  activeQuick?.key === c.key
                    ? c.key === "overdue"
                      ? "border-danger bg-danger-soft text-danger"
                      : "border-accent bg-accent-soft text-accent"
                    : "border-border text-fg-muted hover:border-border-strong hover:text-fg",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        <FilterBar object={object} filters={filters} onChange={(f) => setParams({ filters: f.length ? JSON.stringify(f) : null, page: null })} />
      </div>

      <div className="scrollbar-thin relative flex-1 overflow-auto">
        {list.error && <div className="m-5 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">{list.error.message}</div>}
        {!list.error && (
          <DataTable
            object={object}
            records={records}
            columns={columns}
            loading={list.loading}
            sort={sort}
            onSort={(s: ViewSort | null) => setParams({ sort: s ? `${s.field}:${s.dir}` : null, page: null })}
            pageSize={pageSize}
          />
        )}
        {list.data && records.length === 0 && (
          <EmptyState
            icon={<ObjectIcon icon={object.icon} color={object.color} className="size-5" />}
            title={filtered ? "No matches" : `No ${object.pluralLabel.toLowerCase()} yet`}
            description={filtered ? "Try a different search or remove a filter." : "Create one, import a CSV or Google Sheet, or send them in via API or webhook."}
            action={
              filtered ? (
                <Button
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setParams({ q: null, filters: null, quick: null, page: null });
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                can("records.import") && (
                  <Link href={`/imports?object=${object.key}`}>
                    <Button size="sm">
                      <Upload className="size-3.5" /> Import data
                    </Button>
                  </Link>
                )
              )
            }
          />
        )}
      </div>

      <footer className="flex h-11 shrink-0 items-center gap-3 border-t border-border px-5 text-[13px] text-fg-muted">
        <span className="tabular-nums">
          {total > 0 ? `${formatNumber(from)}–${formatNumber(to)} of ${formatTotal(total, estimated)}` : list.validating ? "Loading…" : "0 results"}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Select className="w-24" value={pageSize} onChange={(e) => setParams({ pageSize: e.target.value, page: null })} aria-label="Rows per page">
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n} / page
              </option>
            ))}
          </Select>
          <Button size="icon-sm" variant="ghost" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) })} aria-label="Previous page">
            <ChevronLeft className="size-4" />
          </Button>
          <span className="tabular-nums">
            {page} / {formatNumber(pages)}
          </span>
          <Button size="icon-sm" variant="ghost" disabled={page >= pages} onClick={() => setParams({ page: String(page + 1) })} aria-label="Next page">
            <ChevronRight className="size-4" />
          </Button>
        </div>
      </footer>

      {creating && (
        <CreateRecordDrawer
          object={object}
          open={creating}
          onClose={() => setCreating(false)}
          onCreated={(r) => {
            setCreating(false);
            router.push(`/o/${object.key}/${r.id}`);
          }}
        />
      )}
    </>
  );
}
