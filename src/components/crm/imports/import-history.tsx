"use client";

import { Badge, Card, EmptyState, Skeleton } from "@/components/ui";
import { api } from "@/lib/api-client";
import { useApi } from "@/lib/use-api";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { useApp } from "../app-context";

export function ImportHistory() {
  const { data, loading } = useApi("imports", () => api.imports.list().then((r) => r.data));
  const { objects } = useApp();
  const label = (j: { objectKey?: string; objectId: string }) =>
    objects.find((o) => o.key === j.objectKey || o.id === j.objectId)?.pluralLabel ?? j.objectKey ?? "—";

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border px-5 py-3 text-[13px] font-semibold">Recent imports</div>
      {loading && (
        <div className="space-y-2 p-5">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
      )}
      {data?.length === 0 && <EmptyState title="No imports yet" />}
      {data && data.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-left text-[12px] text-fg-muted">
              <tr>
                <th className="px-5 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium">Into</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 text-right font-medium">Created</th>
                <th className="px-3 py-2 text-right font-medium">Updated</th>
                <th className="px-3 py-2 text-right font-medium">Failed</th>
                <th className="px-5 py-2 text-right font-medium">When</th>
              </tr>
            </thead>
            <tbody>
              {data.map((j) => (
                <tr key={j.id} className="border-t border-border">
                  <td className="max-w-64 truncate px-5 py-2" title={j.fileName ?? ""}>
                    {j.source === "sheet" ? "Google Sheet" : (j.fileName ?? j.source)}
                  </td>
                  <td className="px-3 py-2">{label(j)}</td>
                  <td className="px-3 py-2">
                    <Badge tone={j.status === "completed" ? "green" : j.status === "failed" ? "red" : "amber"} dot>
                      {j.status}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(j.created)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(j.updated)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{j.failed ? <span className="text-danger">{formatNumber(j.failed)}</span> : 0}</td>
                  <td className="px-5 py-2 text-right whitespace-nowrap text-fg-muted">{formatDateTime(j.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
